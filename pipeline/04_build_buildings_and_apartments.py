"""
Stage 4: Compile architecturally accurate 3D buildings, retaining walls,
Project 1961 90-apartment provenance-tagged model, Project 1960 & neighborhood
context GLBs, instanced OSM Tirat Carmel buildings, Carmel trees, and complete
scene-metadata.json (including official Section 3-3..6-6 elevation profiles).
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import shutil
import sys
from datetime import datetime, timezone

import numpy as np
from shapely.geometry import LineString, Point, Polygon, shape
import trimesh
from building_truth import permit_fields, read_evidence, reconcile_rendered
from city_sightline_audit import audit_sightline_blockers
from city_glb import export_city
from city_mesh import released_heights
from statutory_towers import prepare_standing_city, statutory_summary, previous_release
from gba_match import apply_gba, summarize_gba
from gba_audit import VALIDATION as GBA_TOTALS
from gba_sources import FOOTPRINTS as GBA_FOOTPRINTS
from roof_evidence import annotate_roofs
from roof_evidence_west import audit_west_corridor
from carmel_crest import merge_crest_metadata
from elevation_audit import build_summary as build_elevation_audit
from section_controls import TRACES, section_line
from terrain_surface import MeshHeights, grid_height
from worldcover import CREDIT, MAP_URL, S2_URL
from infrastructure import export_infrastructure, PROVENANCE as INFRA_PROVENANCE
from wayfinding import export_wayfinding
from approved_nearby import build_approved_nearby
from apartment_views import build_apartment_views, PRIVATE_OUT as PRIVATE_DECK_OUT, refresh_delivered_study
from garage_geometry import fit_garage, outside_box, wall_footprint
from garage_routes import apartment_neighbors, fixture_mask, plan_masks, ShippedGround

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / "pipeline" / "work"
OUT_DATA = ROOT / "public" / "data"
OUT_DATA.mkdir(parents=True, exist_ok=True)


class TerrainSampler:
    def __init__(self, grids_npz: dict):
        self.xs_site = grids_npz["xs_site"]
        self.ns_site = grids_npz["ns_site"]
        self.z_prop = grids_npz["z_site_proposed"]
        self.z_exist = grids_npz["z_site_existing"]
        self.xs_reg = grids_npz["xs_reg"]
        self.ns_reg = grids_npz["ns_reg"]

        self.region = MeshHeights(trimesh.load(OUT_DATA / "terrain-regional.glb", force="mesh", process=False))

    def _in_site(self, x: float, n: float) -> bool:
        return (
            self.xs_site[0] <= x <= self.xs_site[-1]
            and self.ns_site[0] <= n <= self.ns_site[-1]
        )

    def proposed(self, x: float, n: float) -> float:
        if self._in_site(x, n):
            return grid_height(self.xs_site, self.ns_site, self.z_prop, x, n)
        return self._regional_height(x, n)

    def existing(self, x: float, n: float) -> float:
        if self._in_site(x, n):
            return grid_height(self.xs_site, self.ns_site, self.z_exist, x, n)
        return self._regional_height(x, n)

    def _regional_height(self, x, n):
        height = float(self.region.sample(x, n))
        if not math.isfinite(height):
            raise ValueError(f"No rendered regional terrain at {x}, {n}")
        return height


def local_to_world_2d(cx: float, cn: float, angle_rad: float, u: float, v: float) -> tuple[float, float]:
    """
    Convert plot-local coordinates (u = East-ish along slope, v = North-ish along street)
    into local ITM (E-E0, N-N0).
    """
    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    return (cx + u * ca - v * sa, cn + u * sa + v * ca)


def reserve_ground_floor(core, unit_back, floor_height):
    """Keep the continuous eastern stair/lift stack; recess its ground-floor lobby behind the third slot."""
    split = round(core["y0"] + floor_height, 2)
    if not core["u0"] < unit_back < core["u1"]:
        raise ValueError("Ground-floor lobby cannot fit behind center apartment")
    return [{**core, "u0": unit_back, "y1": split}, {**core, "y0": split}]


def fit_substructure(volumes):
    # Form the stepped hillside base *under and behind* occupied floors.
    # The west deck needs open air too; filling it buries the ground-floor eye.
    keep = [v for v in volumes if v["kind"] not in ("foundation", "parking")]
    occupied = [{**v, "u0": v.get("balcony_u0", v["u0"])}
                for v in keep if v["kind"] in ("unit_slab", "core")]
    for kind in ("parking", "foundation"):
        for box in (v for v in volumes if v["kind"] == kind):
            pieces = [box.copy()]
            for other in occupied:
                pieces = [p for piece in pieces for p in outside_box(piece, other)]
            if kind == "parking":
                face = "u0" if box["garage_side"] == "west" else "u1"
                for p in pieces:
                    p.pop("garage_side")
                entries = [p for p in pieces if p[face] == box[face] and p["y1"]-p["y0"] >= 2.8 and p["v1"]-p["v0"] >= 4]
                if entries:
                    max(entries, key=lambda p: p["v1"]-p["v0"])["garage_side"] = box["garage_side"]
            keep.extend(pieces)
            occupied.extend(pieces)
    foundations = [p for p in keep if p["kind"] == "foundation"]
    for axis in "vyu":
        groups = {}
        for p in foundations:
            key = tuple(p[k+s] for k in "uvy" if k != axis for s in "01")
            groups.setdefault(key, []).append(p)
        foundations = []
        for group in groups.values():
            merged = []
            for p in sorted(group, key=lambda p: p[axis+"0"]):
                if merged and merged[-1][axis+"1"] == p[axis+"0"]:
                    merged[-1][axis+"1"] = p[axis+"1"]
                else:
                    merged.append(p)
            foundations.extend(merged)
    return [v for v in keep if v["kind"] != "foundation"] + foundations


def plot_local_extents(poly: Polygon, angle_rad: float) -> tuple[float, float, float, float, float, float]:
    """Return (cx, cn, u_min, u_max, v_min, v_max) of a plot polygon in its principal (East-ish u, North-ish v) frame."""
    c = poly.centroid
    cx, cn = c.x, c.y
    ca, sa = math.cos(-angle_rad), math.sin(-angle_rad)
    us, vs = [], []
    for x, n in poly.exterior.coords:
        dx, dn = x - cx, n - cn
        us.append(dx * ca - dn * sa)
        vs.append(dx * sa + dn * ca)
    return cx, cn, min(us), max(us), min(vs), max(vs)


def cad_uv_extents(cad_plot: dict | None, cx: float, cn: float, angle_rad: float) -> tuple[float, float, float, float] | None:
    """Project georeferenced 4_1.pdf CAD footprint polygons into plot-local (u0, u1, v0, v1)."""
    if not cad_plot or not cad_plot.get("union_polys"):
        return None
    ca, sa = math.cos(-angle_rad), math.sin(-angle_rad)
    us, vs = [], []
    for p in cad_plot["union_polys"]:
        for x, n in p["ring"]:
            dx, dn = x - cx, n - cn
            us.append(dx * ca - dn * sa)
            vs.append(dx * sa + dn * ca)
    if not us:
        return None
    return min(us), max(us), min(vs), max(vs)


def build_project_1961_architecture(
    cells_by_num: dict[str, dict],
    cad_plots: dict[str, dict],
    terrain: TerrainSampler,
    sheves_mode: bool = False,
) -> dict:
    """
    Build CAD-anchored, provenance-tagged architectural geometry & apartment slots
    for Project 1961 (Complex 71087: Plots 1, 3, 4, 5, 6, 7, 8, 16) anchored directly to
    georeferenced 1:500 4_1.pdf CAD footprints + Sections 4-4/6-6 (4_3.pdf) + Takanon 3050783.pdf.

    When sheves_mode=False: binding 2019 base Taba counts (90 units).
    When sheves_mode=True: projected +18.9% Sheves-Kahlon scenario (107 units, staying strictly
    within the 8-floor / 28-31m statutory height envelope, mirroring Space/Lati's verified
    SI 5281 preliminary filing on sister Project 1960: 190 vs 160 units = +18.75%, 9 floors).
    """
    plots_out = []
    total_units_check = 0
    FLOOR_H = 3.20
    id_prefix = "sh-" if sheves_mode else ""

    for num in ["1", "3", "4", "5", "6", "7", "8", "16"]:
        cell = cells_by_num[num]
        rights = cell["rights"]
        poly = shape(cell["geometry_local"])
        angle_rad = math.radians(cell["ew_angle_deg"])
        cx, cn, u_min, u_max, v_min, v_max = plot_local_extents(poly, angle_rad)
        plot_depth = u_max - u_min
        plot_width = v_max - v_min

        # Exact 1:500 CAD building envelope inside this plot from 4_1.pdf!
        cad_ext = cad_uv_extents(cad_plots.get(num), cx, cn, angle_rad)
        if cad_ext is not None:
            cu0, cu1, cv0, cv1 = cad_ext
        else:
            cu0, cu1 = u_min + 4.0, u_max - 4.0
            cv0, cv1 = v_min + 4.0, v_max - 4.0
        cad_depth = max(14.0, cu1 - cu0)
        cad_width = max(16.0, cv1 - cv0)
        cad_vc = 0.5 * (cv0 + cv1)

        wx_w, wn_w = local_to_world_2d(cx, cn, angle_rad, cu0, cad_vc)
        wx_c, wn_c = local_to_world_2d(cx, cn, angle_rad, 0.5 * (cu0 + cu1), cad_vc)
        wx_e, wn_e = local_to_world_2d(cx, cn, angle_rad, cu1, cad_vc)
        z_west = terrain.proposed(wx_w, wn_w)
        z_center = terrain.proposed(wx_c, wn_c)
        z_east = terrain.proposed(wx_e, wn_e)

        proto = rights["prototype"]
        buildings = []
        apartments = []
        avg_primary = rights["primary_sqm"] / rights["units"]

        if num == "1":
            # Plot 1: Twin E6-DW buildings (1A North, 1B South)
            gap_mid = 8.4
            bldg_w = (cad_width - gap_mid) * 0.5
            half_w = bldg_w * 0.5
            v_offsets = [cv1 - half_w, cv0 + half_w]
            bldg_labels = [("1A", "בניין 1א׳ (צפוני)", "Building 1A (North)"), ("1B", "בניין 1ב׳ (דרומי)", "Building 1B (South)")]

            for b_idx, ((b_code, b_he, b_en), v_center) in enumerate(zip(bldg_labels, v_offsets)):
                bx_w, bn_w = local_to_world_2d(cx, cn, angle_rad, cu0, v_center)
                bx_e, bn_e = local_to_world_2d(cx, cn, angle_rad, u_max - 2.0, v_center)
                gz_w = terrain.proposed(bx_w, bn_w)
                gz_e = terrain.proposed(bx_e, bn_e)

                z_datum = round(gz_w + 0.4, 2)
                street_z = round(gz_e, 2)
                podium_floor = round(min(street_z - 0.1, z_datum + 2 * FLOOR_H - 3.0), 2)
                podium_top = round(podium_floor + 3.1, 2)
                deep_base = round(min(gz_w, gz_e) - 5.0, 2)

                volumes = []
                volumes.append({
                    "kind": "foundation",
                    "u0": round(cu0 - 2.4, 2), "u1": round(u_max - 2.0, 2),
                    "v0": round(v_center - half_w, 2), "v1": round(v_center + half_w, 2),
                    "y0": deep_base, "y1": round(max(z_datum, podium_floor), 2),
                })
                volumes.append({
                    "kind": "parking",
                    "u0": round(cu0 + 0.42 * cad_depth, 2), "u1": round(u_max - 2.0, 2),
                    "v0": round(v_center - half_w, 2), "v1": round(v_center + half_w, 2),
                    "y0": round(podium_floor, 2), "y1": podium_top,
                    "garage_side": "east",
                })

                # Base 2019: 6 floors (12u); Sheves +19%: 7 floors (14u, 25.7m <= 28m, 7 <= 8 floors!)
                if sheves_mode:
                    floor_profiles = [
                        (1, 0.00, 0.52, 4.6, True,  False, "4–5", "110–128"),
                        (2, 0.06, 0.56, 3.2, False, False, "3",   "68–80"),
                        (3, 0.12, 1.00, 3.2, False, False, "4–5", "110–130"),
                        (4, 0.18, 1.00, 3.0, False, False, "3–4", "85–105"),
                        (5, 0.25, 0.99, 2.9, False, False, "4–5", "105–125"),
                        (6, 0.32, 0.98, 2.8, False, False, "4–5", "105–125"),
                        (7, 0.39, 0.96, 3.4, False, True,  "5",   "118–138"),
                    ]
                else:
                    floor_profiles = [
                        (1, 0.00, 0.52, 4.6, True,  False, "4–5", "115–135"),
                        (2, 0.08, 0.56, 3.2, False, False, "3",   "68–80"),
                        (3, 0.14, 1.00, 3.2, False, False, "5",   "125–145"),
                        (4, 0.24, 1.00, 3.0, False, False, "4–5", "115–135"),
                        (5, 0.30, 0.98, 2.8, False, False, "4–5", "115–135"),
                        (6, 0.38, 0.96, 3.4, False, True,  "5",   "120–140"),
                    ]
                n_fl_p1 = len(floor_profiles)
                f3_y0 = round(z_datum + 2 * FLOOR_H, 2)
                if f3_y0 > podium_top - 0.1:
                    volumes.append({
                        "kind": "foundation",
                        "u0": round(cu0 + 0.42 * cad_depth, 2), "u1": round(cu1, 2),
                        "v0": round(v_center - half_w, 2), "v1": round(v_center + half_w, 2),
                        "y0": deep_base, "y1": f3_y0,
                    })

                for f_num, f0, f1, t_dep, is_gdn, is_ph, rooms, sqm_est in floor_profiles:
                    fy0 = round(z_datum + (f_num - 1) * FLOOR_H, 2)
                    fy1 = round(fy0 + FLOOR_H, 2)
                    u0 = round(cu0 + f0 * cad_depth, 2)
                    u1 = round(cu0 + f1 * cad_depth, 2)
                    v0 = round(v_center - (half_w * 0.78 if is_ph else half_w), 2)
                    v1 = round(v_center + (half_w * 0.78 if is_ph else half_w), 2)
                    slot_id = f"{id_prefix}p1-{b_code.lower()}-f{f_num:02d}-u1"

                    balc_u = u0 - t_dep * 0.5
                    bx, bn = local_to_world_2d(cx, cn, angle_rad, balc_u, v_center)

                    volumes.append({
                        "kind": "unit_slab",
                        "slot_id": slot_id,
                        "floor": f_num,
                        "u0": u0, "u1": u1, "v0": v0, "v1": v1,
                        "y0": fy0, "y1": fy1,
                        "balcony_u0": round(u0 - t_dep, 2),
                        "balcony_u1": u0,
                        "has_pergola": (f_num >= 3),
                    })
                    apartments.append({
                        "id": slot_id,
                        "plot": num,
                        "building": b_code,
                        "floor": f_num,
                        "rel_street_floors": round((fy0 - street_z) / FLOOR_H, 1),
                        "elevation_asl_m": fy0,
                        "eye_height_asl_m": round(fy0 + 1.6, 2),
                        "wing": "full",
                        "label_he": f"מגרש 1 • בניין {b_code} • קומה {f_num}",
                        "label_en": f"Plot 1 • Bldg {b_code} • Floor {f_num}",
                        "slot_type": "garden" if is_gdn else ("penthouse" if is_ph else ("small_20pct" if rooms == "3" else "terraced")),
                        "primary_aspect": "W",
                        "secondary_aspects": ["N", "S", "E"],
                        "est_rooms": rooms,
                        "est_net_sqm_band": sqm_est,
                        "terrace_depth_m": t_dep,
                        "balcony_world_3js": [round(bx, 2), round(fy0 + 1.6, 2), round(-bn, 2)],
                        "confidence": "scenario_estimate",
                    })
                    total_units_check += 1

                top_y = round(z_datum + n_fl_p1 * FLOOR_H, 2)
                volumes.append({
                    "kind": "vault_roof",
                    "u0": round(cu0 + 0.36 * cad_depth, 2),
                    "u1": round(cu0 + 0.96 * cad_depth, 2),
                    "v0": round(v_center - half_w * 0.78, 2),
                    "v1": round(v_center + half_w * 0.78, 2),
                    "y0": top_y,
                    "arch_h": 3.3,
                })

                buildings.append({
                    "id": f"bldg-{b_code}",
                    "code": b_code,
                    "name_he": b_he,
                    "name_en": b_en,
                    "prototype": f"{proto} (+שבס)" if sheves_mode else proto,
                    "units": n_fl_p1,
                    "floors": n_fl_p1,
                    "datum_00_asl_m": z_datum,
                    "street_asl_m": street_z,
                    "roof_peak_asl_m": round(top_y + 3.3, 2),
                    "height_above_datum_m": round(top_y + 3.3 - z_datum, 2),
                    "center_local": [round(cx, 2), round(cn, 2)],
                    "angle_rad": round(angle_rad, 5),
                    "volumes": fit_substructure(volumes),
                })

        elif num in ("3", "4", "5", "6", "7"):
            # Plots 3-7: Base (4/5/6/6/6 floors = 8/10/12/12/12u) -> Sheves +1 floor (5/6/7/7/7 floors = 10/12/14/14/14u, all <=8 fl & <=28m!)
            n_levels = (rights["units"] // 2) + (1 if sheves_mode else 0)
            z_datum = round(z_west + 0.3, 2)
            sx_e, sn_e = local_to_world_2d(cx, cn, angle_rad, u_max - 0.5, cad_vc)
            street_z = round(max(z_east, terrain.proposed(sx_e, sn_e)), 2)
            podium_y0 = round(street_z - 0.2, 2)
            podium_top = round(podium_y0 + 3.1, 2)
            deep_base = round(min(z_west, z_east) - 5.5, 2)

            v_mid_plot = cad_vc
            half_v = 0.5 * cad_width
            core_half_v = 2.5

            volumes = []
            volumes.append({
                "kind": "foundation",
                "u0": round(cu0 - 2.0, 2), "u1": round(min(u_max - 1.8, cu1 + 2.0), 2),
                "v0": round(cv0, 2), "v1": round(cv1, 2),
                "y0": deep_base, "y1": round(z_datum, 2),
            })
            east_pod_u0 = round(cu0 + 0.45 * cad_depth, 2)
            east_pod_u1 = round(min(u_max - 1.8, cu1 + 2.0), 2)
            volumes.append({
                "kind": "foundation",
                "u0": east_pod_u0, "u1": east_pod_u1,
                "v0": round(cv0, 2), "v1": round(cv1, 2),
                "y0": deep_base, "y1": podium_y0,
            })
            volumes.append({
                "kind": "parking",
                "u0": east_pod_u0, "u1": east_pod_u1,
                "v0": round(cv0, 2), "v1": round(cv1, 2),
                "y0": podium_y0, "y1": podium_top,
                "garage_side": "east",
            })
            volumes.append({
                "kind": "core",
                "u0": round(cu0 + 0.30 * cad_depth, 2), "u1": round(cu1, 2),
                "v0": round(v_mid_plot - core_half_v, 2), "v1": round(v_mid_plot + core_half_v, 2),
                "y0": round(z_datum, 2), "y1": round(z_datum + n_levels * FLOOR_H + 0.8, 2),
            })

            for f_num in range(1, n_levels + 1):
                frac = (f_num - 1) / max(1, n_levels - 1)
                fy0 = round(z_datum + (f_num - 1) * FLOOR_H, 2)
                fy1 = round(fy0 + FLOOR_H, 2)
                u0 = round(cu0 + (0.0 + 0.42 * frac) * cad_depth, 2)
                if fy0 >= podium_top - 0.8:
                    u1 = round(cu1, 2)
                else:
                    u1 = round(max(east_pod_u0 + 2.0, cu0 + (0.58 + 0.42 * frac) * cad_depth), 2)
                is_gdn = (f_num == 1)
                is_ph = (f_num == n_levels)
                wing_scale = 0.82 if is_ph else 1.0
                t_dep = 4.5 if is_gdn else (3.5 if is_ph else 3.0)

                n_v0, n_v1 = v_mid_plot + core_half_v, v_mid_plot + half_v * wing_scale
                s_v0, s_v1 = v_mid_plot - half_v * wing_scale, v_mid_plot - core_half_v

                if f_num >= 2 and u1 > east_pod_u0:
                    volumes.append({
                        "kind": "foundation",
                        "u0": round(max(u0, east_pod_u0), 2), "u1": u1,
                        "v0": round(s_v0, 2), "v1": round(n_v1, 2),
                        "y0": deep_base, "y1": fy0,
                    })

                for w_key, w_he, w_en, v0, v1, sec_aspect in [
                    ("N", "אגף צפוני", "North Wing", n_v0, n_v1, "N"),
                    ("S", "אגף דרומי", "South Wing", s_v0, s_v1, "S"),
                ]:
                    slot_id = f"{id_prefix}p{num}-f{f_num:02d}-{w_key.lower()}"
                    is_small = (f_num == 2 and w_key == "S") or (n_levels >= 6 and f_num == 3 and w_key == "N") or (sheves_mode and f_num == 4 and w_key == "S")
                    rooms = "3" if is_small else ("5" if is_ph or is_gdn else ("4" if sheves_mode else "4–5"))
                    sqm_est = "68–80" if is_small else ("120–140" if is_ph else ("95–115" if sheves_mode else "105–125"))

                    v_mid = 0.5 * (v0 + v1)
                    bx, bn = local_to_world_2d(cx, cn, angle_rad, u0 - t_dep * 0.5, v_mid)

                    volumes.append({
                        "kind": "unit_slab",
                        "slot_id": slot_id,
                        "floor": f_num,
                        "u0": u0, "u1": u1, "v0": round(v0, 2), "v1": round(v1, 2),
                        "y0": fy0, "y1": fy1,
                        "balcony_u0": round(u0 - t_dep, 2),
                        "balcony_u1": u0,
                        "has_pergola": (f_num >= n_levels - 2),
                    })
                    apartments.append({
                        "id": slot_id,
                        "plot": num,
                        "building": num,
                        "floor": f_num,
                        "rel_street_floors": round((fy0 - street_z) / FLOOR_H, 1),
                        "elevation_asl_m": fy0,
                        "eye_height_asl_m": round(fy0 + 1.6, 2),
                        "wing": w_key,
                        "label_he": f"מגרש {num} • קומה {f_num} • {w_he}",
                        "label_en": f"Plot {num} • Floor {f_num} • {w_en}",
                        "slot_type": "garden" if is_gdn else ("penthouse" if is_ph else ("small_20pct" if is_small else "terraced")),
                        "primary_aspect": "W",
                        "secondary_aspects": [sec_aspect, "E"],
                        "est_rooms": rooms,
                        "est_net_sqm_band": sqm_est,
                        "terrace_depth_m": t_dep,
                        "balcony_world_3js": [round(bx, 2), round(fy0 + 1.6, 2), round(-bn, 2)],
                        "confidence": "scenario_estimate",
                    })
                    total_units_check += 1

            top_y = round(z_datum + n_levels * FLOOR_H, 2)
            for v0, v1 in [
                (v_mid_plot + core_half_v, v_mid_plot + half_v * 0.82),
                (v_mid_plot - half_v * 0.82, v_mid_plot - core_half_v),
            ]:
                volumes.append({
                    "kind": "vault_roof",
                    "u0": round(cu0 + 0.42 * cad_depth, 2),
                    "u1": round(cu1, 2),
                    "v0": round(v0, 2),
                    "v1": round(v1, 2),
                    "y0": top_y,
                    "arch_h": 3.4,
                })

            buildings.append({
                "id": f"bldg-{num}",
                "code": num,
                "name_he": f"מגרש {num} (דגם {proto})",
                "name_en": f"Plot {num} ({proto})",
                "prototype": f"{proto} (+שבס)" if sheves_mode else proto,
                "units": n_levels * 2,
                "floors": n_levels,
                "datum_00_asl_m": z_datum,
                "street_asl_m": street_z,
                "roof_peak_asl_m": round(top_y + 3.4, 2),
                "height_above_datum_m": round(top_y + 3.4 - z_datum, 2),
                "center_local": [round(cx, 2), round(cn, 2)],
                "angle_rad": round(angle_rad, 5),
                "volumes": fit_substructure(volumes),
            })

        else:
            # Plots 8 (B10-UP: 5->6 fl = 10->12u) & 16 (B14-UP: 7->8 fl = 14->17u, strictly <=8 fl & <=31m!)
            n_levels = (rights["units"] // 2) + (1 if sheves_mode else 0)
            podium_y0 = round(z_west - 0.8, 2)
            z_datum = round(podium_y0 + 3.1, 2)
            sx_e, sn_e = local_to_world_2d(cx, cn, angle_rad, u_max - 0.5, cad_vc)
            street3_z = round(max(z_east, terrain.proposed(sx_e, sn_e)), 2)
            deep_base = round(min(podium_y0, z_west) - 4.5, 2)

            v_mid_plot = cad_vc
            half_v = 0.5 * cad_width
            core_half_v = 2.4

            park_u0 = round(max(u_min + 2.5, cu0 - 4.0), 2)
            volumes = []
            volumes.append({
                "kind": "foundation",
                "u0": park_u0, "u1": round(cu1 + 1.0, 2),
                "v0": round(cv0, 2), "v1": round(cv1, 2),
                "y0": deep_base, "y1": round(podium_y0, 2),
            })
            volumes.append({
                "kind": "parking",
                "u0": park_u0, "u1": round(cu0 + 0.58 * cad_depth, 2),
                "v0": round(cv0, 2), "v1": round(cv1, 2),
                "y0": round(podium_y0, 2), "y1": round(z_datum, 2),
                "garage_side": "west",
            })
            volumes.append({
                "kind": "core",
                "u0": round(cu0 + 0.25 * cad_depth, 2), "u1": round(cu1, 2),
                "v0": round(v_mid_plot - core_half_v, 2), "v1": round(v_mid_plot + core_half_v, 2),
                "y0": round(z_datum, 2), "y1": round(z_datum + n_levels * FLOOR_H + 0.8, 2),
            })

            prev_u1 = round(cu0 + 0.58 * cad_depth, 2)
            if sheves_mode and num == "16":
                volumes.extend(reserve_ground_floor(volumes.pop(), round(cu0 + 0.60 * cad_depth, 2), FLOOR_H))
            bldg_unit_count = 0
            for f_num in range(1, n_levels + 1):
                frac = (f_num - 1) / max(1, n_levels - 1)
                fy0 = round(z_datum + (f_num - 1) * FLOOR_H, 2)
                fy1 = round(fy0 + FLOOR_H, 2)
                u0 = round(cu0 + (0.0 + 0.42 * frac) * cad_depth, 2)
                u1 = round(cu0 + (0.60 + 0.40 * frac) * cad_depth, 2)
                is_gdn = (f_num == 1)
                is_ph = (f_num == n_levels)
                wing_scale = 0.82 if is_ph else 1.0
                t_dep = 4.2 if is_gdn else (3.5 if is_ph else 3.1)

                n_v0, n_v1 = v_mid_plot + core_half_v, v_mid_plot + half_v * wing_scale
                s_v0, s_v1 = v_mid_plot - half_v * wing_scale, v_mid_plot - core_half_v

                if u1 > prev_u1 - 0.5 or f_num == 1:
                    sub_u0 = round(max(u0, prev_u1 - 0.6), 2)
                    volumes.append({
                        "kind": "foundation",
                        "u0": sub_u0, "u1": u1,
                        "v0": round(s_v0, 2), "v1": round(n_v1, 2),
                        "y0": deep_base, "y1": fy0,
                    })
                prev_u1 = max(prev_u1, u1)

                # On Plot 16 in Sheves mode, Floor 1 splits into 3 compact garden units (N, C, S -> 17 total!)
                if sheves_mode and num == "16" and f_num == 1:
                    third = (n_v1 - s_v0) / 3.0
                    wing_defs = [
                        ("N", "אגף צפוני", "North Wing", n_v1 - third + 0.2, n_v1, "N"),
                        ("C", "דירת גן מרכזית", "Center Garden", s_v0 + third + 0.2, n_v1 - third - 0.2, "W"),
                        ("S", "אגף דרומי", "South Wing", s_v0, s_v0 + third - 0.2, "S"),
                    ]
                else:
                    wing_defs = [
                        ("N", "אגף צפוני", "North Wing", n_v0, n_v1, "N"),
                        ("S", "אגף דרומי", "South Wing", s_v0, s_v1, "S"),
                    ]

                for w_key, w_he, w_en, v0, v1, sec_aspect in wing_defs:
                    slot_id = f"{id_prefix}p{num}-f{f_num:02d}-{w_key.lower()}"
                    is_small = (w_key == "C") or (f_num == 2 and w_key == "S") or (n_levels >= 7 and f_num == 3 and w_key == "N")
                    rooms = "3" if is_small else ("5" if is_ph or is_gdn else ("4" if sheves_mode else "4–5"))
                    sqm_est = "68–80" if is_small else ("120–140" if is_ph else ("98–118" if sheves_mode else "105–128"))

                    v_mid = 0.5 * (v0 + v1)
                    bx, bn = local_to_world_2d(cx, cn, angle_rad, u0 - t_dep * 0.5, v_mid)

                    volumes.append({
                        "kind": "unit_slab",
                        "slot_id": slot_id,
                        "floor": f_num,
                        "u0": u0, "u1": u1, "v0": round(v0, 2), "v1": round(v1, 2),
                        "y0": fy0, "y1": fy1,
                        "balcony_u0": round(u0 - t_dep, 2),
                        "balcony_u1": u0,
                        "has_pergola": (f_num >= n_levels - 2),
                    })
                    apartments.append({
                        "id": slot_id,
                        "plot": num,
                        "building": num,
                        "floor": f_num,
                        "rel_street_floors": round((fy0 - street3_z) / FLOOR_H, 1),
                        "elevation_asl_m": fy0,
                        "eye_height_asl_m": round(fy0 + 1.6, 2),
                        "wing": w_key,
                        "label_he": f"מגרש {num} • קומה {f_num} • {w_he}",
                        "label_en": f"Plot {num} • Floor {f_num} • {w_en}",
                        "slot_type": "garden" if is_gdn else ("penthouse" if is_ph else ("small_20pct" if is_small else "terraced")),
                        "primary_aspect": "W",
                        "secondary_aspects": [sec_aspect, "E"],
                        "est_rooms": rooms,
                        "est_net_sqm_band": sqm_est,
                        "terrace_depth_m": t_dep,
                        "balcony_world_3js": [round(bx, 2), round(fy0 + 1.6, 2), round(-bn, 2)],
                        "confidence": "scenario_estimate",
                    })
                    total_units_check += 1
                    bldg_unit_count += 1

            top_y = round(z_datum + n_levels * FLOOR_H, 2)
            for v0, v1 in [
                (v_mid_plot + core_half_v, v_mid_plot + half_v * 0.82),
                (v_mid_plot - half_v * 0.82, v_mid_plot - core_half_v),
            ]:
                volumes.append({
                    "kind": "vault_roof",
                    "u0": round(cu0 + 0.42 * cad_depth, 2),
                    "u1": round(cu1, 2),
                    "v0": round(v0, 2),
                    "v1": round(v1, 2),
                    "y0": top_y,
                    "arch_h": 3.4,
                })

            buildings.append({
                "id": f"bldg-{num}",
                "code": num,
                "name_he": f"מגרש {num} (דגם {proto})",
                "name_en": f"Plot {num} ({proto})",
                "prototype": f"{proto} (+שבס)" if sheves_mode else proto,
                "units": bldg_unit_count,
                "floors": n_levels,
                "datum_00_asl_m": z_datum,
                "street_asl_m": street3_z,
                "roof_peak_asl_m": round(top_y + 3.4, 2),
                "height_above_datum_m": round(top_y + 3.4 - z_datum, 2),
                "center_local": [round(cx, 2), round(cn, 2)],
                "angle_rad": round(angle_rad, 5),
                "volumes": fit_substructure(volumes),
            })

        plots_out.append({
            "plot": num,
            "mavat_name": cell["mavat_name"],
            "dira_objectid": cell["dira_objectid"],
            "area_m2": cell["area_m2"],
            "centroid_3js": [round(cx, 2), round(z_center, 2), round(-cn, 2)],
            "ew_angle_deg": cell["ew_angle_deg"],
            "ground_z_west_m": round(z_west, 2),
            "ground_z_center_m": round(z_center, 2),
            "ground_z_east_m": round(z_east, 2),
            "statutory": {
                "zone": rights["zone"],
                "units": rights["units"],
                "primary_sqm": rights["primary_sqm"],
                "service_above_sqm": rights["service_above_sqm"],
                "service_below_sqm": rights["service_below_sqm"],
                "total_sqm": rights["total_sqm"],
                "avg_primary_sqm_per_unit": round(rights["primary_sqm"] / rights["units"], 1),
                "max_height_m": rights["max_height_m"],
                "max_floors": rights["max_floors"],
                "max_buildings": rights["max_buildings"],
                "setbacks_m": rights["setbacks_m"],
                "small_units_min_20pct": math.ceil(rights["units"] * 0.20),
                "terraced_units_min_60pct": math.ceil(rights["units"] * 0.60),
                "confidence": "statutory_verified",
            },
            "appendix_2019": {
                "prototype": proto,
                "step_direction": rights["step_dir"],
                "buildings_illustrated": rights["buildings_illustrated"],
                "parking_access_he": (
                    ("מול רחוב 5 ממזרח" if num == "1"
                     else ("מול רחוב 5 דרך שצ״פ 414 ממערב" if num in ("8", "16") else "מול רחוב 3 ממזרח"))
                    + ". כניסת הרכב בפועל לא אומתה."),
                "parking_access_en": (
                    ("East frontage faces Street 5" if num == "1"
                     else ("West frontage faces Street 5 across open-space 414" if num in ("8", "16")
                           else "East frontage faces Street 3")) + ". Vehicle access is unverified."),
                "confidence": "planning_appendix_2019",
            },
            "buildings": buildings,
            "apartments": apartments,
        })

    expected_total = 107 if sheves_mode else 90
    assert total_units_check == expected_total, f"Expected {expected_total} Project 1961 units, got {total_units_check}"
    return {
        "lottery_id": "1961",
        "complex_id": "71087",
        "developer": "ספייס בניה וייזמות בע״מ (קבוצת לאטי)",
        "developer_en": "Space Construction & Entrepreneurship Ltd. (Lati Group)",
        "permit_status_he": "הוגשה בקשה (12/2026). לא זוהה רישום ת״י 5281 תואם למגרשי 1961. הרישום המקדמי של 1960 הסמוך אינו היתר בנייה.",
        "permit_status_en": "Application filed (Dec 2026). No municipal SI 5281 row identified for the 1961 plots. The neighboring 1960 preliminary certificate is not a permit.",
        "total_plots": len(plots_out),
        "total_units": total_units_check,
        "lottery_units": 45,
        "market_units": total_units_check - 45,
        "price_per_sqm_nis": 7700,
        "plots": plots_out,
    }


def _cad_split_uv_clusters(cad_entry: dict | None, cx: float, cn: float, angle_rad: float) -> list[tuple[float, float, float, float]]:
    """
    For double Plot 33 (two twin O16-UP buildings staggered along Street 3),
    split CAD union polygons into North (v > 0) and South (v <= 0) building boxes.
    """
    if not cad_entry or not cad_entry.get("union_polys"):
        return []
    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    north_pts, south_pts = [], []
    for item in cad_entry["union_polys"]:
        vc = -(item["centroid"][0] - cx) * sa + (item["centroid"][1] - cn) * ca
        target = north_pts if vc > 0 else south_pts
        for x, n in item["ring"]:
            u = (x - cx) * ca + (n - cn) * sa
            v = -(x - cx) * sa + (n - cn) * ca
            target.append((u, v))
    out = []
    for pts in (north_pts, south_pts):
        if pts:
            us = [p[0] for p in pts]
            vs = [p[1] for p in pts]
            out.append((min(us), max(us), min(vs), max(vs)))
    return out


def build_project_1960_architecture(
    cells_by_num: dict[str, dict],
    cad_plots: dict[str, dict],
    terrain: TerrainSampler,
    sheves_mode: bool = False,
) -> dict:
    """
    Build interactive architectural JSON for Project 1960 (Complex 71088, Plots 29-37, Zone מגורים ג'):
      - 9 statutory plots -> 10 identical O16-UP terraced hillside buildings (Plot 33 has twin 33א + 33ב
        anchored to their exact curved Street-5 CAD clusters with 12.5 m pedestrian corridor!).
      - Base 2019 (sheves_mode=False): 160 units (16/bldg, 32 on Plot 33), 8 terraced residential floors
        above a modeled parking podium on the west side, facing Street 3.
      - Preliminary SI 5281 filing (pid=5745): 190 units, 9 floors, 42,434 m2 in aggregate.
        The per-building allocation and modeled form are illustrative.
      - Every floor step is backed by solid Carmel-stone hillside foundation down to -5.5 m (zero floating!).
    """
    plots_out = []
    total_units_check = 0
    FLOOR_H = 3.12 if sheves_mode else 3.15
    VAULT_H = 3.30
    id_prefix = "sh-" if sheves_mode else ""

    for num in [str(n) for n in range(29, 38)]:
        cell = cells_by_num[num]
        rights = cell["rights"]
        poly = shape(cell["geometry_local"])
        angle_rad = math.radians(cell["ew_angle_deg"])
        cx, cn, u_min, u_max, v_min, v_max = plot_local_extents(poly, angle_rad)

        cad_ext = cad_uv_extents(cad_plots.get(num), cx, cn, angle_rad)
        if cad_ext is not None:
            cu0_all, cu1_all, cv0_all, cv1_all = cad_ext
        else:
            cu0_all, cu1_all = u_min + 4.0, u_max - 4.0
            cv0_all, cv1_all = v_min + 4.0, v_max - 4.0

        wx_w0, wn_w0 = local_to_world_2d(cx, cn, angle_rad, cu0_all, 0.5 * (cv0_all + cv1_all))
        wx_c0, wn_c0 = local_to_world_2d(cx, cn, angle_rad, 0.5 * (cu0_all + cu1_all), 0.5 * (cv0_all + cv1_all))
        wx_e0, wn_e0 = local_to_world_2d(cx, cn, angle_rad, cu1_all, 0.5 * (cv0_all + cv1_all))
        z_west_plot = terrain.proposed(wx_w0, wn_w0)
        z_center_plot = terrain.proposed(wx_c0, wn_c0)
        z_east_plot = terrain.proposed(wx_e0, wn_e0)

        proto = rights["prototype"]
        n_levels = 9 if sheves_mode else 8
        bldg_unit_count = 19 if sheves_mode else 16

        if num == "33":
            clusters = _cad_split_uv_clusters(cad_plots.get("33"), cx, cn, angle_rad)
            if len(clusters) == 2:
                bldg_specs = [
                    ("33A", "מגרש 33 • בניין א׳ (צפוני)", "Plot 33 • Bldg A (North)", *clusters[0]),
                    ("33B", "מגרש 33 • בניין ב׳ (דרומי)", "Plot 33 • Bldg B (South)", *clusters[1]),
                ]
            else:
                gap_mid = 12.0
                half_b = (cv1_all - cv0_all - gap_mid) * 0.5
                bldg_specs = [
                    ("33A", "מגרש 33 • בניין א׳ (צפוני)", "Plot 33 • Bldg A (North)", cu0_all, cu1_all, cv1_all - half_b, cv1_all),
                    ("33B", "מגרש 33 • בניין ב׳ (דרומי)", "Plot 33 • Bldg B (South)", cu0_all, cu1_all, cv0_all, cv0_all + half_b),
                ]
        else:
            bldg_specs = [
                (num, f"מגרש {num} (דגם {proto})", f"Plot {num} ({proto})", cu0_all, cu1_all, cv0_all, cv1_all)
            ]

        buildings = []
        apartments = []

        for b_code, b_he, b_en, bu0, bu1, bv0, bv1 in bldg_specs:
            b_depth = max(31.5, bu1 - bu0)
            b_width = max(25.0, bv1 - bv0)
            b_vc = 0.5 * (bv0 + bv1)
            half_v = 0.5 * b_width
            core_half_v = 1.45

            bx_w, bn_w = local_to_world_2d(cx, cn, angle_rad, bu0, b_vc)
            bx_e, bn_e = local_to_world_2d(cx, cn, angle_rad, bu1, b_vc)
            gz_w = terrain.proposed(bx_w, bn_w)
            gz_e = terrain.proposed(bx_e, bn_e)

            frontage = shape(cells_by_num["502"]["geometry_local"]).intersection(
                LineString([(-140, bn_w), (bx_w, bn_w)]))
            if frontage.geom_type != "LineString" or frontage.is_empty:
                raise ValueError(f"No Street 3 frontage west of building {b_code}")
            street_z = round(terrain.proposed(frontage.centroid.x, bn_w), 2)
            podium_y0 = round(gz_w - 0.35, 2)
            z_datum = round(podium_y0 + 3.20, 2)
            deep_base = round(min(gz_w, gz_e) - 5.5, 2)

            volumes = []
            volumes.append({
                "kind": "foundation",
                "u0": round(bu0 - 1.5, 2), "u1": round(bu1 + 1.0, 2),
                "v0": round(bv0, 2), "v1": round(bv1, 2),
                "y0": deep_base, "y1": round(podium_y0, 2),
            })
            pod_u0 = round(bu0 - 1.5, 2)
            pod_u1 = round(bu0 + 0.48 * b_depth, 2)
            volumes.append({
                "kind": "parking",
                "u0": pod_u0, "u1": pod_u1,
                "v0": round(bv0, 2), "v1": round(bv1, 2),
                "y0": podium_y0, "y1": z_datum,
                "garage_side": "west",
            })
            volumes.append({
                "kind": "podium_green_roof",
                "u0": round(bu0 - 1.1, 2), "u1": round(bu0 + 0.44 * b_depth, 2),
                "v0": round(bv0 + 0.6, 2), "v1": round(bv1 - 0.6, 2),
                "y0": z_datum, "y1": round(z_datum + 0.22, 2),
            })
            volumes.append({
                "kind": "foundation",
                "u0": round(bu0 + 0.44 * b_depth, 2), "u1": round(bu1 + 0.5, 2),
                "v0": round(bv0, 2), "v1": round(bv1, 2),
                "y0": deep_base, "y1": z_datum,
            })
            volumes.append({
                "kind": "core",
                "u0": round(bu0 + 0.24 * b_depth, 2), "u1": round(bu1, 2),
                "v0": round(b_vc - core_half_v, 2), "v1": round(b_vc + core_half_v, 2),
                "y0": z_datum, "y1": round(z_datum + n_levels * FLOOR_H + 0.8, 2),
            })

            # Support the strip between consecutive apartment backs, starting
            # at the first floor's back (the podium itself stops below it).
            prev_u1 = round(bu0 + 0.44 * b_depth, 2)
            if sheves_mode:
                volumes.extend(reserve_ground_floor(volumes.pop(), round(bu0 + 0.44 * b_depth, 2), FLOOR_H))
            for f_num in range(1, n_levels + 1):
                frac = (f_num - 1) / max(1, n_levels - 1)
                fy0 = round(z_datum + (f_num - 1) * FLOOR_H, 2)
                fy1 = round(fy0 + FLOOR_H, 2)
                u0 = round(bu0 + (0.0 + 0.48 * frac) * b_depth, 2)
                u1 = round(bu0 + (0.44 + 0.56 * frac) * b_depth, 2)

                if u1 > prev_u1 + 0.15:
                    volumes.append({
                        "kind": "foundation",
                        "u0": round(max(bu0, prev_u1 - 0.8), 2), "u1": round(u1 + 0.3, 2),
                        "v0": round(bv0, 2), "v1": round(bv1, 2),
                        "y0": deep_base, "y1": fy0,
                    })
                prev_u1 = max(prev_u1, u1)

                is_ph = (f_num == n_levels)
                is_gdn = (f_num == 1)
                t_dep = 3.8 if is_gdn else (3.6 if is_ph else 3.2)

                if sheves_mode and f_num == 1:
                    wing_list = [
                        ("N", "אגף צפוני", "North Wing", round(b_vc + 3.4, 2), round(bv1, 2), "5", "124–138", "garden"),
                        ("C", "דירה מרכזית", "Center Unit", round(b_vc - 3.4, 2), round(b_vc + 3.4, 2), "3", "68–76", "small_20pct"),
                        ("S", "אגף דרומי", "South Wing", round(bv0, 2), round(b_vc - 3.4, 2), "5", "124–138", "garden"),
                    ]
                else:
                    n_v0, n_v1 = round(b_vc + core_half_v, 2), round(b_vc + half_v * (0.90 if is_ph else 1.0), 2)
                    s_v0, s_v1 = round(b_vc - half_v * (0.90 if is_ph else 1.0), 2), round(b_vc - core_half_v, 2)
                    small_n = (f_num == 3) or (not sheves_mode and f_num == 5)
                    small_s = (f_num in (2, 4))
                    n_rooms = "5" if (is_gdn or is_ph) else ("3" if small_n else "4")
                    s_rooms = "5" if (is_gdn or is_ph) else ("3" if small_s else "4")
                    n_sqm = ("126–142" if sheves_mode else "132–148") if (is_gdn or is_ph) else ("68–78" if small_n else ("92–108" if sheves_mode else "98–114"))
                    s_sqm = ("126–142" if sheves_mode else "132–148") if (is_gdn or is_ph) else ("68–78" if small_s else ("92–108" if sheves_mode else "98–114"))
                    wing_list = [
                        ("N", "אגף צפוני", "North Wing", n_v0, n_v1, n_rooms, n_sqm, "garden" if is_gdn else ("penthouse" if is_ph else ("small_20pct" if small_n else "terraced"))),
                        ("S", "אגף דרומי", "South Wing", s_v0, s_v1, s_rooms, s_sqm, "garden" if is_gdn else ("penthouse" if is_ph else ("small_20pct" if small_s else "terraced"))),
                    ]

                bldg_tag = f"-{b_code.lower()}" if num == "33" else ""
                bldg_lbl_he = f"בניין {'א׳' if b_code == '33A' else 'ב׳'} • " if num == "33" else ""
                bldg_lbl_en = f"Bldg {'A' if b_code == '33A' else 'B'} • " if num == "33" else ""

                for w_code, w_he, w_en, v0, v1, rooms, sqm_est, slot_type in wing_list:
                    slot_id = f"{id_prefix}p{num}{bldg_tag}-f{f_num:02d}-{w_code.lower()}"
                    v_ctr = 0.5 * (v0 + v1)
                    balc_u = u0 - 0.5 * t_dep
                    bx, bn = local_to_world_2d(cx, cn, angle_rad, balc_u, v_ctr)

                    volumes.append({
                        "kind": "unit_slab",
                        "slot_id": slot_id,
                        "floor": f_num,
                        "u0": u0, "u1": u1, "v0": v0, "v1": v1,
                        "y0": fy0, "y1": fy1,
                        "balcony_u0": round(u0 - t_dep, 2),
                        "balcony_u1": u0,
                        "has_pergola": (f_num >= 2),
                    })
                    apartments.append({
                        "id": slot_id,
                        "plot": num,
                        "building": b_code,
                        "floor": f_num,
                        "rel_street_floors": round((fy0 - street_z) / FLOOR_H, 1),
                        "elevation_asl_m": fy0,
                        "eye_height_asl_m": round(fy0 + 1.6, 2),
                        "wing": w_code,
                        "label_he": f"מגרש {num} • {bldg_lbl_he}קומה {f_num} • {w_he}",
                        "label_en": f"Plot {num} • {bldg_lbl_en}Floor {f_num} • {w_en}",
                        "slot_type": slot_type,
                        "primary_aspect": "W",
                        "secondary_aspects": [w_code, "E"] if w_code in ("N", "S") else ["E"],
                        "est_rooms": rooms,
                        "est_net_sqm_band": sqm_est,
                        "terrace_depth_m": t_dep,
                        "balcony_world_3js": [round(bx, 2), round(fy0 + 1.6, 2), round(-bn, 2)],
                        "confidence": "scenario_estimate",
                    })
                    total_units_check += 1

            top_y = round(z_datum + n_levels * FLOOR_H, 2)
            for v0, v1 in [
                (b_vc + core_half_v, b_vc + half_v * 0.90),
                (b_vc - half_v * 0.90, b_vc - core_half_v),
            ]:
                volumes.append({
                    "kind": "vault_roof",
                    "u0": round(bu0 + 0.44 * b_depth, 2),
                    "u1": round(bu1, 2),
                    "v0": round(v0, 2),
                    "v1": round(v1, 2),
                    "y0": top_y,
                    "arch_h": VAULT_H,
                })

            buildings.append({
                "id": f"bldg-{b_code}",
                "code": b_code,
                "name_he": b_he,
                "name_en": b_en,
                "prototype": f"{proto} (תקן 5281)" if sheves_mode else proto,
                "units": bldg_unit_count,
                "floors": n_levels,
                "datum_00_asl_m": z_datum,
                "street_asl_m": street_z,
                "roof_peak_asl_m": round(top_y + VAULT_H, 2),
                "height_above_datum_m": round(top_y + VAULT_H - z_datum, 2),
                "center_local": [round(cx, 2), round(cn, 2)],
                "angle_rad": round(angle_rad, 5),
                "volumes": fit_substructure(volumes),
            })

        plots_out.append({
            "plot": num,
            "mavat_name": cell["mavat_name"],
            "dira_objectid": cell["dira_objectid"],
            "area_m2": cell["area_m2"],
            "centroid_3js": [round(cx, 2), round(z_center_plot, 2), round(-cn, 2)],
            "ew_angle_deg": cell["ew_angle_deg"],
            "ground_z_west_m": round(z_west_plot, 2),
            "ground_z_center_m": round(z_center_plot, 2),
            "ground_z_east_m": round(z_east_plot, 2),
            "statutory": {
                "zone": rights["zone"],
                "units": rights["units"],
                "primary_sqm": rights["primary_sqm"],
                "service_above_sqm": rights["service_above_sqm"],
                "service_below_sqm": rights["service_below_sqm"],
                "total_sqm": rights["total_sqm"],
                "avg_primary_sqm_per_unit": round(rights["primary_sqm"] / rights["units"], 1),
                "max_height_m": rights["max_height_m"],
                "max_floors": rights["max_floors"],
                "max_buildings": rights["max_buildings"],
                "setbacks_m": rights["setbacks_m"],
                "small_units_min_20pct": math.ceil(rights["units"] * 0.20),
                "terraced_units_min_60pct": math.ceil(rights["units"] * 0.60),
                "confidence": "statutory_verified",
            },
            "appendix_2019": {
                "prototype": proto,
                "step_direction": rights["step_dir"],
                "buildings_illustrated": rights["buildings_illustrated"],
                "parking_access_he": "חזית מערבית מול רחוב 3. כניסת הרכב בפועל לא אומתה.",
                "parking_access_en": "West frontage faces Street 3. Vehicle access is unverified.",
                "confidence": "planning_appendix_2019",
            },
            "buildings": buildings,
            "apartments": apartments,
        })

    expected_total = 190 if sheves_mode else 160
    assert total_units_check == expected_total, f"Expected {expected_total} Project 1960 units, got {total_units_check}"
    return {
        "lottery_id": "1960",
        "complex_id": "71088",
        "developer": "ספייס בניה וייזמות בע״מ (קבוצת לאטי)",
        "developer_en": "Space Construction & Entrepreneurship Ltd. (Lati Group)",
        "permit_status_he": "רישום ת״י 5281 מקדמי ל־1960 במצטבר; אינו מעיד על מתן היתר בנייה.",
        "permit_status_en": "Preliminary SI 5281 record for Project 1960 as a whole; it does not establish a building permit.",
        "total_plots": len(plots_out),
        "total_units": total_units_check,
        "lottery_units": 80,
        "market_units": total_units_check - 80,
        "price_per_sqm_nis": 7700,
        "plots": plots_out,
    }


def build_context_building_meshes(cells, cad_plots, terrain, cad_fit):
    from context_meshes import build_context
    return build_context(cells, cad_plots, terrain, ROOT / "pipeline" / "raw" / "building-layout-01.pdf", cad_fit)


def build_retaining_walls(cells, terrain):
    from context_meshes import build_walls
    return build_walls(cells, terrain)


def build_osm_instances(
    osm_local: dict, blueline: list[dict], terrain: TerrainSampler
) -> tuple[list[dict], trimesh.Scene | None, dict]:
    from city_mesh import build_city

    return build_city(osm_local, blueline, terrain)


def build_carmel_trees(cells, cad_trees, terrain: TerrainSampler, osm_local, coastline, osm_instances):
    from vegetation import place_vegetation
    return place_vegetation(cells, cad_trees, terrain, osm_local, coastline, osm_instances, OUT_DATA, WORK)


def compute_official_section_profiles(terrain: TerrainSampler, cells_by_num: dict[str, dict]) -> list[dict]:
    """
    Sample 2D elevation profiles (Proposed + Existing + Landmarks) along the exact
    West-to-East official Section lines from Sections 03 (4_3.pdf):
      - Section 3-3 (Plot 801 -> St 5 -> Plot 18 -> St 3 -> Plot 27)
      - Section 4-4 (Plot 1 [1961] -> St 5 -> Plot 16 [1961] -> St 3 -> Plot 29 [1960])
      - Section 5-5 (Plot 2 -> St 5 -> Plot 201 -> St 3 -> Park)
      - Section 6-6 (Plot 5 [1961] -> St 3 -> Plot 35 [1960])
    """
    specs = [
        (4, "חתך 4-4 • מגרש 1 → רח׳ 5 → מגרש 16 → רח׳ 3 → מגרש 29", "Section 4-4 • Plot 1 → St 5 → Plot 16 → St 3 → Plot 29", ["1", "16", "29"]),
        (6, "חתך 6-6 • מגרש 5 (1961) → רח׳ 3 → מגרש 35 (1960)", "Section 6-6 • Plot 5 (1961) → St 3 → Plot 35 (1960)", ["5", "35"]),
        (5, "חתך 5-5 • מגרש 2 → רח׳ 5 → מוסדות ציבור 201 → רח׳ 3", "Section 5-5 • Plot 2 → St 5 → Public 201 → St 3", ["2", "201"]),
        (3, "חתך 3-3 • מסחרי 801 → רח׳ 5 → מגרש 18 → רח׳ 3 → מגרש 27", "Section 3-3 • Commercial 801 → St 5 → Plot 18 → St 3 → Plot 27", ["801", "18", "27"]),
    ]
    out = []
    xs = np.linspace(-130.0, 170.0, 91)
    for section, label_he, label_en, plot_ids in specs:
        n_val, slope = TRACES[section]
        pts = []
        for x in xs:
            pts.append([
                round(float(x), 1),
                round(terrain.proposed(float(x), n_val + slope*x), 2),
                round(terrain.existing(float(x), n_val + slope*x), 2),
            ])
        markers = []
        for pid in plot_ids:
            if pid in cells_by_num:
                c = cells_by_num[pid]
                mx = shape(c["geometry_local"]).intersection(section_line(section)).centroid.x
                markers.append({
                    "plot": pid,
                    "x": round(mx, 1),
                    "z": round(terrain.proposed(mx, n_val + slope*mx), 1),
                    "group": c["group"],
                })
        out.append({
            "id": f"sec-{section}-{section}",
            "north_per_east": slope,
            "label_he": label_he,
            "label_en": label_en,
            "n_local_m": n_val,
            "z_3js": round(-n_val, 1),
            "samples": pts,
            "markers": markers,
        })
    return out


def export_project_architectures(cells_by_num, cad_plots, terrain, building_evidence):
    # 1. Hero Project 1961 architecture: BOTH 2019 Base Taba (90 units) AND projected Sheves +19% (107 units)!
    print("[BUILDINGS v4] Compiling Project 1961 Base (90u) + Sheves +19% (107u)...")
    p1961 = build_project_1961_architecture(cells_by_num, cad_plots, terrain, sheves_mode=False)
    p1961_sheves = build_project_1961_architecture(cells_by_num, cad_plots, terrain, sheves_mode=True)
    p1961["sheves_scenario"] = {
        "total_units": p1961_sheves["total_units"],
        "bonus_units": p1961_sheves["total_units"] - p1961["total_units"],
        "bonus_pct": round((p1961_sheves["total_units"] / p1961["total_units"] - 1.0) * 100.0, 1),
        "lottery_units": 45,
        "market_units": p1961_sheves["total_units"] - 45,
        "basis_he": "תרחיש שבס משוער (+18.9% יח״ד במסגרת 8 קומות) לפי הרישום המקדמי של ספייס/לאטי ב־1960 (190/160 יח״ד). רישום 8391 בשלב א׳ כולל 70 יח״ד ו־8 קומות במצטבר; הוא אינו היתר או חלוקה למגרשים. התוספת ב־1961 טרם אושרה.",
        "basis_en": "Projected +18.9% Sheves relief within the 8-floor cap, informed by the 1960 preliminary filing (190 vs 160 units). Stage A record 8391 reports 70 units and 8 floors in aggregate, not a permit or a plot allocation. The 1961 uplift is not approved.",
        "plots": p1961_sheves["plots"],
    }
    (OUT_DATA / "project1961-architecture.json").write_text(
        json.dumps(p1961, ensure_ascii=False), encoding="utf-8"
    )
    print(f"  OK: Base={p1961['total_units']}u, Sheves={p1961_sheves['total_units']}u across {p1961['total_plots']} plots")

    print("[BUILDINGS] Compiling Project 1960 base and preliminary-filing scenario...")
    p1960 = build_project_1960_architecture(cells_by_num, cad_plots, terrain, sheves_mode=False)
    p1960_si5281 = build_project_1960_architecture(cells_by_num, cad_plots, terrain, sheves_mode=True)
    filing = permit_fields(building_evidence, 5745)
    if filing["filing_stage"] != "שלב מקדמי" or p1960_si5281["total_units"] != filing["reported_units"]:
        raise ValueError("Project 1960 scenario no longer matches the preliminary project-level filing")
    cert = filing["certificate_date"]
    cert_iso = datetime.strptime(cert, "%d/%m/%Y").date().isoformat()
    p1960["sheves_scenario"] = {
        "total_units": p1960_si5281["total_units"],
        "bonus_units": p1960_si5281["total_units"] - p1960["total_units"],
        "bonus_pct": round((p1960_si5281["total_units"] / p1960["total_units"] - 1.0) * 100.0, 1),
        "lottery_units": 80,
        "market_units": p1960_si5281["total_units"] - 80,
        "si5281_pid": filing["si5281_pid"],
        "filing_stage": "preliminary",
        "certificate_date": cert,
        "source_url": filing["source_url"],
        "reported_floors": filing["reported_floors"],
        "reported_area_sqm": filing["reported_area_sqm"],
        "energy_rating": filing["energy_rating"],
        "basis_he": f"תעודה מקדמית בתקן 5281 מ־{cert} (5745): {filing['reported_units']} יח״ד, {filing['reported_floors']} קומות ו־{filing['reported_area_sqm']:,} מ״ר לכל הפרויקט. לא היתר בנייה. החלוקה בין הבניינים, הדירות והמרפסות להמחשה.",
        "basis_en": f"Preliminary SI 5281 certificate dated {cert_iso} (5745): {filing['reported_units']} units, {filing['reported_floors']} floors and {filing['reported_area_sqm']:,} m² for the project. Not a building permit. Building allocations, apartments and terraces are illustrative.",
        "plots": p1960_si5281["plots"],
    }
    (OUT_DATA / "project1960-architecture.json").write_text(
        json.dumps(p1960, ensure_ascii=False), encoding="utf-8"
    )
    print(f"  OK: Base={p1960['total_units']}u (8fl), SI 5281={p1960_si5281['total_units']}u (9fl) across {p1960['total_plots']} plots")
    return p1961, p1960


def main(*, private_gba=False, roof_manifest=None) -> int:
    global OUT_DATA
    if private_gba:
        dist = ROOT / "dist"
        if not (dist / "index.html").is_file():
            raise ValueError("Run npm run build before creating the private noncommercial viewer")
        viewer = WORK / "gba-noncommercial" / "viewer"
        shutil.copytree(dist, viewer, dirs_exist_ok=True)
        OUT_DATA = viewer / "data"
    plan_data = json.loads((WORK / "plan-cells-local.json").read_text(encoding="utf-8"))
    cad_data = json.loads((WORK / "cad-footprints-local.json").read_text(encoding="utf-8"))
    osm_local = json.loads((WORK / "osm-context-local.json").read_text(encoding="utf-8"))
    building_evidence = read_evidence()
    terrain_meta = json.loads((WORK / "terrain-meta.json").read_text(encoding="utf-8"))
    terrain = TerrainSampler(dict(np.load(WORK / "terrain-grids.npz")))
    prior_heights = {b["id"]: b["height_m"] for b in osm_local["buildings"]}
    standing_city, building_truth, parcels, parcel_audit, reviews, refresh_summary = prepare_standing_city(
        osm_local, plan_data, building_evidence, terrain.existing)
    atlas_run = apply_gba(standing_city, plan_data["crs"]["origin_itm"], building_truth, noncommercial=private_gba)
    roof_study = annotate_roofs(standing_city["buildings"],plan_data["crs"]["origin_itm"],manifest_path=roof_manifest)
    west_study = audit_west_corridor(standing_city["buildings"],plan_data["crs"]["origin_itm"],plan_data["blueline_local"])
    cells = plan_data["cells"]
    cells_by_num = {c["num"]: c for c in cells}
    cad_plots = cad_data["plots"]
    walls_mesh = build_retaining_walls(cells, terrain)
    p1961, p1960 = export_project_architectures(cells_by_num, cad_plots, terrain, building_evidence)

    # 2. Context buildings GLBs (Shay-Hai/other planned, CAD-extruded Public 801/201)
    print("[BUILDINGS v5] Compiling Shay-Hai/planned context & CAD-extruded Public 801/201 GLBs...")
    old_1960_glb = OUT_DATA / "buildings-1960.glb"
    if old_1960_glb.exists():
        old_1960_glb.unlink()
    ctx_meshes, ctx_summaries = build_context_building_meshes(cells, cad_plots, terrain, cad_data["fit"])
    # Append Project 1960 summaries from interactive architecture for metadata completeness
    for p in p1960["plots"]:
        peak = max(b["roof_peak_asl_m"] for b in p["buildings"])
        ctx_summaries.append({
            "plot": p["plot"],
            "group": "lottery_1960",
            "mavat_name": p["mavat_name"],
            "prototype": p["appendix_2019"]["prototype"],
            "units": p["statutory"]["units"],
            "max_floors": p["statutory"]["max_floors"],
            "max_height_m": p["statutory"]["max_height_m"],
            "area_m2": p["area_m2"],
            "centroid_3js": p["centroid_3js"],
            "ground_z_m": p["ground_z_center_m"],
            "roof_peak_asl_m": round(peak, 2),
        })
    glb_sizes = dict(terrain_meta["glb_sizes_kb"])
    for fname, mesh in ctx_meshes.items():
        out_p = OUT_DATA / fname
        mesh.export(out_p)
        glb_sizes[fname] = round(out_p.stat().st_size / 1024, 1)
        print(f"  Exported {fname}: {glb_sizes[fname]} KB ({len(mesh.geometry)} material batches)")

    # 3. Retaining walls GLB
    print("[INFRA] Compiling limestone retaining walls...")
    walls_path = OUT_DATA / "retaining-walls.glb"
    walls_mesh.export(walls_path)
    glb_sizes["retaining-walls.glb"] = round(walls_path.stat().st_size / 1024, 1)
    print(f"  Exported retaining-walls.glb: {glb_sizes['retaining-walls.glb']} KB ({len(walls_mesh.geometry)} material batches)")

    # 4. Existing Tirat Carmel OSM buildings (instanced boxes + exact-polygon complex campuses) + Carmel trees
    osm_inst, osm_complex, city_stats = build_osm_instances(standing_city, plan_data["blueline_local"], terrain)
    city_stats["height_distribution"] = released_heights(osm_inst, osm_complex, prior_heights)
    city_stats["height_distribution"]["before"] = previous_release()["heights"]
    city_stats["statutory_towers"] = statutory_summary(osm_inst,osm_complex,parcels,parcel_audit)
    city_stats["statutory_towers"]["reviewed_plans"] = [
        {k:r[k] for k in ("plan","neighborhood","status","reason","takanon_url","pdf_sha256","edition")}
        for r in reviews]
    city_stats["statutory_towers"]["standing_refresh"] = refresh_summary
    city_stats["roof_evidence"] = roof_study
    city_stats["west_corridor"] = west_study
    atlas = summarize_gba(atlas_run, osm_inst, osm_complex, atl08=False)
    city_stats["atlas_study"] = {
        "private_build": private_gba, "public_ml_heights": 0,
        "geometry_pairs_before_scene_filter": atlas["atlas_polygon_decisions"]["one_to_one"],
        "delivered_geometry_pairs": sum("gba_id" in atlas_run.rows[b["osm_id"]] for b in
                                        [*osm_inst, *osm_complex.metadata["complex_buildings"]]),
        "direct_id_check": json.loads((GBA_FOOTPRINTS.parent.parent / "direct-id-counts.json").read_bytes()),
        "experiment": json.loads(GBA_TOTALS.read_bytes()),
        "limits":"Noncommercial LoD1 research results, not the baseline heights. No cleared public redistribution of "
                 "the joined ODbL/CC BY-NC feature database; the small independent checks also show substantial bias."}
    city_stats["building_truth"] = reconcile_rendered(building_truth, osm_inst, osm_complex)
    ov = city_stats["overture"]
    roof_count = ov["field_availability"]["roof_shape"]["nonnull"]
    height_checks = ov["supplemental_height_checks"]
    (OUT_DATA / "osm-buildings.json").write_text(json.dumps(osm_inst, separators=(",", ":")), encoding="utf-8")
    if osm_complex is not None:
        osm_complex_path = OUT_DATA / "osm-complex.glb"
        export_city(osm_complex, osm_complex_path)
        glb_sizes["osm-complex.glb"] = round(osm_complex_path.stat().st_size / 1024, 1)
        print(f"  Exported osm-complex.glb: {glb_sizes['osm-complex.glb']} KB ({city_stats['exact_footprints']} exact footprints)")
    city_stats.update(audit_sightline_blockers(OUT_DATA, terrain_meta, plan_data["crs"],
                      {"1960": p1960, "1961": p1961}, osm_inst, osm_complex, WORK.parent / "raw" / "water-mask.tif"))
    baseline = previous_release()
    city_stats["statutory_towers"]["sightline_comparison"] = {
        "reference": baseline["revision"], "rays": baseline["total_rays"], "before": baseline["city_first"],
        "after": {k:c["city_first"] for k,c in city_stats["top_sightline_blockers_scope"]["cohorts"].items()}}
    trees = build_carmel_trees(cells, cad_data["cad_trees"], terrain, osm_local, terrain_meta["coastline_local_en"], osm_inst)
    (OUT_DATA / "carmel-trees.json").write_text(json.dumps(trees, separators=(",", ":")), encoding="utf-8")
    print(f"[CONTEXT] Exported {len(osm_inst)} instanced city buildings + exact footprints & {len(trees)} Carmel trees")

    # 5. Official Section Profiles (3-3..6-6)
    sections = compute_official_section_profiles(terrain, cells_by_num)
    def street_camera(cell, first, ahead):
        controls = terrain_meta["proposed_stats"]["section_road_crowns"]
        def eye(section):
            c = next(c for c in controls if c["cell"] == cell and c["section"] == section)
            return [c["x"], round(terrain.proposed(c["x"], c["n"]) + 1.6, 2), -c["n"]]
        return {"pos": eye(first), "target": eye(ahead)}

    # 6. Complete scene-metadata.json for the web viewer
    # Compact plot label badges for all residential & civic plots
    plot_badges = []
    for p in p1961["plots"]:
        peak = max(b["roof_peak_asl_m"] for b in p["buildings"])
        plot_badges.append({
            "plot": p["plot"],
            "group": "lottery_1961",
            "units": p["statutory"]["units"],
            "prototype": p["appendix_2019"]["prototype"],
            "pos_3js": [p["centroid_3js"][0], round(peak + 3.0, 1), p["centroid_3js"][2]],
        })
    for cs in ctx_summaries:
        plot_badges.append({
            "plot": cs["plot"],
            "group": cs["group"],
            "units": cs["units"],
            "prototype": cs["prototype"],
            "pos_3js": [cs["centroid_3js"][0], round(cs["roof_peak_asl_m"] + 3.0, 1), cs["centroid_3js"][2]],
        })

    scene_meta = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "site": {
            "name_he": "איילת הכרמל, טירת כרמל",
            "name_en": "Ayelet HaCarmel, Tirat Carmel",
            "plan_number": "355-0578310",
            "plan_version": 31,
            "lat": 32.7513,
            "lon": 34.9776,
            "crs": plan_data["crs"],
        },
        "terrain": terrain_meta,
        "georeferencing": plan_data["georeferencing"],
        "asset_sizes_kb": glb_sizes,
        "permit_registry": [
            {
                "id": "p1961",
                "project_he": "פרויקט 1961 (מתחם 71087 • מגרשים 1, 3–8, 16)",
                "project_en": "Project 1961 (Complex 71087 • Plots 1, 3–8, 16)",
                "developer_he": "ספייס בניה וייזמות (לאטי)",
                "developer_en": "Space Construction / Lati Group",
                "base_units": 90,
                "reported_units": None,
                "projected_sheves_units": 107,
                "floors_above_ground": "עד 8 (תב״ע)",
                "floors_above_ground_en": "Up to 8 (Taba)",
                "status_he": "הוגשה בקשה; לא זוהה במאגר העירוני רישום ת״י 5281 התואם למגרשים אלה.",
                "status_en": "Application filed; no municipal SI 5281 row identified for these plots.",
                "updated": "02/12/2026",
                "source_url": "https://www.dira.moch.gov.il/71087/1961/ProjectInfo",
                "confidence": "registry_record",
            },
            {
                "id": "p1960",
                "project_he": "פרויקט 1960 (מתחם 71088 • מגרשים 29–37)",
                "project_en": "Project 1960 (Complex 71088 • Plots 29–37)",
                "developer_he": "ספייס בניה וייזמות (לאטי)",
                "developer_en": "Space Construction / Lati Group",
                "base_units": 160,
                **permit_fields(building_evidence, 5745),
                "projected_sheves_units": 190,
                "floors_above_ground": "9 קומות (42,434 מ״ר)",
                "floors_above_ground_en": "9 floors (42,434 m²)",
                "status_he": "ת״י 5281 שלב מקדמי למגרשים 29–37 במצטבר. הרישום אינו היתר או אישור להשלמת הבנייה.",
                "status_en": "SI 5281 preliminary certificate, aggregate for plots 29–37. Not a permit or completion record.",
                "confidence": "registry_record",
            },
            {
                "id": "shay2421",
                "project_he": "שי־חי 2421 / רישום בנייה ירוקה בגוש 12896",
                "project_en": "Shay-Hai 2421 / green-building record in Gush 12896",
                "developer_he": "שי־חי יזמות והשקעות",
                "developer_en": "Shay-Hai Development",
                "base_units": None,
                **permit_fields(building_evidence, 8391),
                "projected_sheves_units": None,
                "floors_above_ground": "8 קומות (14,438 מ״ר)",
                "floors_above_ground_en": "8 floors (14,438 m²)",
                "status_he": "ת״י 5281 שלב א׳, דירוג A. נתוני הרישום במצטבר; לא היתר. רשימת המגרשים ברישום קטועה, והחלוקה במודל להמחשה.",
                "status_en": "SI 5281 Stage A, energy A. Aggregate record, not a permit. Registry plot list truncated; modeled plot allocation illustrative.",
                "lottery_source_url": "https://dira.moch.gov.il/73697/2421/ProjectInfo",
                "confidence": "registry_record",
            },
            {
                "id": "infra",
                "project_he": "תשתיות שכונת איילת הכרמל (שלב א׳2)",
                "project_en": "Ayelet HaCarmel Infrastructure (Stage A2)",
                "developer_he": "אור הגליל תשתיות ופיתוח בע״מ",
                "developer_en": "Or HaGalil Infrastructure & Dev Ltd.",
                "base_units": 0,
                "reported_units": 0,
                "projected_sheves_units": 0,
                "floors_above_ground": "עבודות עפר, כבישים וקירות תמך",
                "floors_above_ground_en": "Earthworks, roads & retaining walls",
                "status_he": "אתר בנייה פעיל (משרד העבודה, מס׳ 419492)",
                "status_en": "Active construction site (Ministry of Labor #419492)",
                "updated": "02/12/2026",
                "source_url": "https://data.gov.il/dataset/b072e36c-a53b-49e1-be08-4a608fcf4638",
                "confidence": "registry_record",
            },
        ],
        "plot_badges": plot_badges,
        "context_buildings": ctx_summaries,
        "osm_city": city_stats,
        "sections": sections,
        "camera_presets": {
            "overview": {
                "pos": [-25.0, 420.0, 390.0],
                "target": [0.0, 95.0, 75.0],
            },
            "west_uphill": {
                "pos": [-355.0, 200.0, 150.0],
                "target": [26.0, 102.0, 58.0],
            },
            "focus_1961": {
                "pos": [-285.0, 166.0, 148.0],
                "target": [-12.0, 96.0, 74.0],
            },
            "focus_1960": {
                "pos": [-255.0, 208.0, 82.0],
                "target": [78.0, 118.0, 10.0],
            },
            "east_to_sea": {
                "pos": [280.0, 235.0, 90.0],
                "target": [-140.0, 75.0, 65.0],
            },
            "street3_eye": street_camera("502", 6, 5),
            "street5_eye": street_camera("501", 3, 4),
            "plot1_focus": {
                "pos": [-155.0, 122.0, -60.0],
                "target": [-55.0, 92.0, -58.0],
            },
        },
        "provenance": [
            {
                "layer_he": "גבולות מגרשים וייעודי קרקע (XPLAN 355-0578310)",
                "layer_en": "Statutory Plot Boundaries & Land Use (XPLAN 355-0578310)",
                "confidence": "statutory_verified",
                "source": "Planning Administration XPLAN REST (mp_id=3000902207, v31) & Ministry GIS_Dira",
                "url": "https://mavat.iplan.gov.il/SV4/1/3000902207/310",
                "notes_en": "88 statutory cells + 17 verified Ministry lottery plots (8 for 1961, 9 for 1960), projected to EPSG:2039.",
                "notes_he": "88 תאי שטח ו־17 מגרשי הגרלה מאומתים (8 להגרלה 1961, 9 להגרלה 1960) ברשת ישראל החדשה EPSG:2039.",
            },
            {
                "layer_he": "זכויות בנייה, קומות, גבהים והנחיות אדריכליות (תקנון 3050783)",
                "layer_en": "Binding Rights, Heights & Architectural Rules (Takanon 3050783)",
                "confidence": "statutory_verified",
                "source": "Takanon 355-0578310 (approved Dec 2019, Table 5.0 pp. 21-22, §4.1-4.5, §6.1)",
                "url": "https://apps.land.gov.il/IturTabotData/takanonim/haifa/3050783.pdf",
                "notes_en": "90 dwellings in 1961, 20% small (55–80 m²), ≥60% with uncovered roof terraces. Residential B/C: 50% tile cladding or an approved equivalent, not a surveyed pitch. Entry datum 0.00 is the lowest dwelling floor, not a mapped doorway.",
                "notes_he": "90 יח״ד ב־1961, 20% דירות קטנות (55–80 מ״ר), לפחות 60% עם מרפסת גג לא מקורה. במגורים ב׳/ג׳: חיפוי רעפים ב־50% משטח הגג או שווה ערך מאושר, לא שיפוע מדוד. 0.00 = רצפת הדירה הנמוכה, לא מיקום דלת.",
            },
            {
                "layer_he": "טופוגרפיה מפורטת באתר (1,736 נקודות מדידה + חתכי כבישים)",
                "layer_en": "Site Topography (1,736 Survey Spot Elevations + Section Road Grades)",
                "confidence": "scenario_estimate",
                "source": "Georeferenced 1:1250 Zoning Sheets 1 & 2 (RMS 0.016 m) + Sections 03 (4_3.pdf)",
                "url": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf",
                "notes_en": "Local survey-minus-DEM differences are interpolated on triangles with edges at most 75 m and fade to zero within 100 m of the survey boundary. Proposed grades use seven printed street levels. Sheet-fit RMS is horizontal registration error; the fit at input spots is not independent vertical accuracy.",
                "notes_he": "הפרשי הגובה בין המדידות למודל האזורי מחושבים בתוך משולשים שצלעותיהם עד 75 מ׳ ודועכים לאפס עד 100 מ׳ מגבול המדידה. בדירוג המוצע משמשים שבעה מפלסי רחוב. שגיאת התאמת הגיליון היא אופקית; ההתאמה לנקודות המקור אינה מדד בלתי תלוי לדיוק הגובה.",
            },
            {
                "layer_he": "צבע קרקע וסיווג כיסוי הקרקע (2021)",
                "layer_en": "Ground color and land cover (2021)",
                "confidence": "context_dem",
                "source": CREDIT,
                "url": "https://esa-worldcover.org/en/data-access",
                "source_urls": [MAP_URL, S2_URL],
                "license_url": "https://creativecommons.org/licenses/by/4.0/",
                "notes_en": "10 m WorldCover v200 and Sentinel-2 median RGBNIR composite; cropped, reprojected and tone-balanced. Roads, planting and surface grain are illustrative, not features resolved at sub-metre scale.",
                "notes_he": "סיווג WorldCover v200 ותצלום חציוני של Sentinel-2 ברזולוציה של 10 מ׳, לאחר חיתוך, המרת קואורדינטות והתאמת צבע. הסלילה, הנטיעות ומרקם הקרקע להמחשה.",
            },
            {
                "layer_he": "טופוגרפיה אזורית — הר הכרמל עד חוף הים התיכון",
                "layer_en": "Regional Terrain — Mount Carmel to Mediterranean Coastline",
                "confidence": "context_dem",
                "source": "Copernicus DEM GLO-30 (N32_E034 COG, ~30 m DSM, EGM2008)",
                "url": "https://registry.opendata.aws/copernicus-dem/",
                "notes_en": "Regional land from GLO-30; approximate shoreline from its water-body mask (ocean class 1). The submerged shelf is illustrative. The seven balcony samples target nearshore water, not the horizon; modeled tree crowns are flagged separately and unmapped buildings are excluded.",
                "notes_he": "פני היבשה לפי GLO-30 וקו החוף המקורב לפי סיווג ים במסכת המים שלו. קרקעית הים להמחשה. שבע דגימות המרפסת מגיעות למים סמוך לחוף, לא לאופק. צמרות עצים במודל מסומנות בנפרד; מבנים שלא מופו אינם נבדקים.",
            },
            {
                "layer_he": "צורת המבנים המדורגים, גגות קשתיים וכניסות (נספח בינוי 2019)",
                "layer_en": "Terraced Building Massing, Arched Roofs & Entries (2019 Appendix)",
                "confidence": "planning_appendix_2019",
                "source": "Knafo Klimor Building Appendices 01, 02 & 03 (4_1/4_2/4_3.pdf, Aug 2019)",
                "url": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_1.pdf",
                "notes_en": "Guiding planning documents (מנחה) predating tender 277/2021; shows exact prototypes E6-DW, A8.3/10.3/12.3-DW, B10/14-UP, O16-UP.",
                "notes_he": "מסמכים מנחים מ־2019 (קנפו כלימור) הכוללים את הדגמים E6-DW, A8-12-DW, B10-14-UP ו־O16-UP. כפוף להיתר הבנייה הסופי.",
            },
            {
                "layer_he": "חלוקת דירות משוערת בפרויקט 1961 (90 יחידות)",
                "layer_en": "Project 1961 Apartment Slots (90 Units — Permit Pending)",
                "confidence": "scenario_estimate",
                "source": "Derived from Takanon unit counts + 4_2/4_3.pdf floor stacks (Permit status: הוגשה בקשה)",
                "url": "https://dira.moch.gov.il/71087/1961/ProjectInfo",
                "notes_en": "Final Space/Lati permit drawings (גרמושקה) and selection brochure are not yet public; room counts and slot splits are transparent scenario estimates ready for upgrade.",
                "notes_he": "טרם פורסמו גרמושקה וחוברת בחירת דירות של ספייס/לאטי; חלוקת הקומות והחדרים היא הערכה שקופה המוכנה לעדכון עם פרסום ההיתר.",
            },
            {
                "layer_he": "טירת כרמל — תכסיות ממופות וגבהים משוערים",
                "layer_en": "Tirat Carmel — Mapped Footprints and Estimated Heights",
                "confidence": "scenario_estimate",
                "source": "© OpenStreetMap contributors; Overture Maps Foundation, Buildings 2026-11-18.0, "
                          "including Microsoft Global ML Building Footprints (ODbL 1.0); Copernicus DEM GLO-30",
                "url": city_stats["overture"]["attribution_url"],
                "notes_en": (
                    f"{len(osm_inst)} rectangular + {city_stats['exact_footprints']} exact footprints. "
                    f"Overture ROI: {city_stats['overture']['bbox_rows']} features, "
                    f"{city_stats['overture']['nonnull_height']} with a height and "
                    f"{city_stats['overture']['nonnull_num_floors']} with a floor count (can overlap). "
                    f"Building classes: {ov['field_availability']['class']['nonnull']}; roof shapes: "
                    f"{roof_count if roof_count is not None else 'column absent'}. "
                    f"Building parts in ROI: {height_checks['building_part']['exact_roi_rows']}. "
                    f"Full-ROI OSM: {height_checks['osm']['same_osm_version_in_release']} tagged records "
                    "share their OSM version with Overture; these are not independent measurements. "
                    f"Heights: {city_stats['rendered_height_sources'].get('osm_height', 0)} OSM height tags; "
                    f"{city_stats['rendered_height_sources'].get('osm_levels', 0)} OSM floor counts × 3.1 m; "
                    f"{city_stats['rendered_height_sources'].get('si5281_floors', 0)} matched SI 5281 floor-count estimates; "
                    f"{city_stats['rendered_height_sources'].get('xplan_statutory_max',0)} approved statutory plot ceilings (not as-built roofs); "
                    f"{city_stats['rendered_height_sources'].get('gba_lod1_ml', 0)} GlobalBuildingAtlas ML estimates; "
                    f"{city_stats['rendered_height_sources'].get('overture_height', 0)} Overture heights, "
                    f"{city_stats['rendered_height_sources'].get('overture_floors', 0)} Overture floor estimates; "
                    f"{city_stats['rendered_height_sources'].get('glo30_residual', 0)} low-slope GLO-30 roof-to-nearby-ground estimates (not surveyed ground); "
                    f"{city_stats['rendered_height_sources'].get('class_prior', 0)} type/area defaults. "
                    "Façades, parapets and rooftop cores are illustrative; none add to the reported height. "
                    "Missing evidence does not imply a pitched roof or solar collectors."
                ),
                "notes_he": (
                    f"{len(osm_inst)} מעטפות מלבניות ועוד {city_stats['exact_footprints']} תכסיות בצורתן הממופה. "
                    f"בחלון Overture התקבלו {city_stats['overture']['bbox_rows']} מבנים, "
                    f"ל־{city_stats['overture']['nonnull_height']} ערך גובה ול־"
                    f"{city_stats['overture']['nonnull_num_floors']} מספר קומות (ייתכן ששניהם זמינים). "
                    f"סוג מבנה צוין ב־{ov['field_availability']['class']['nonnull']} רשומות; מספר צורות הגג שצוינו: "
                    f"{roof_count if roof_count is not None else 'העמודה חסרה'}. "
                    f"מספר חלקי המבנים בחלון: {height_checks['building_part']['exact_roi_rows']}. "
                    f"בחלון OSM המלא, {height_checks['osm']['same_osm_version_in_release']} רשומות מתויגות "
                    "הן אותה גרסת OSM שמופיעה ב־Overture, ולא מדידות בלתי תלויות. "
                    f"גבהים: {city_stats['rendered_height_sources'].get('osm_height', 0)} לפי תג גובה ב־OSM; "
                    f"{city_stats['rendered_height_sources'].get('osm_levels', 0)} לפי מספר קומות ב־OSM כפול 3.1 מ׳; "
                    f"{city_stats['rendered_height_sources'].get('si5281_floors', 0)} אומדנים לפי מספר קומות מותאם מת״י 5281; "
                    f"{city_stats['rendered_height_sources'].get('xplan_statutory_max',0)} תקרות גובה מתכניות מאושרות (לא גגות מדודים); "
                    f"{city_stats['rendered_height_sources'].get('gba_lod1_ml', 0)} אומדני ML מ־GlobalBuildingAtlas; "
                    f"{city_stats['rendered_height_sources'].get('overture_height', 0)} לפי גובה ב־Overture, "
                    f"{city_stats['rendered_height_sources'].get('overture_floors', 0)} לפי מספר קומות ב־Overture; "
                    f"{city_stats['rendered_height_sources'].get('glo30_residual', 0)} לפי הפרש גובה ב־GLO-30 ביחס לקרקע סמוכה בשיפוע נמוך (לא מדידה); "
                    f"{city_stats['rendered_height_sources'].get('class_prior', 0)} לפי סוג וגודל המבנה בלבד. החזיתות, המעקות והמבנים שעל הגג להמחשה ואינם מוסיפים לגובה המדווח. ללא מקור אין להניח גג רעפים או קולטי שמש."
                ),
            },
        ],
    }

    export_infrastructure(OUT_DATA, cells, terrain_meta["coastline_local_en"])
    export_wayfinding(OUT_DATA, scene_meta, cells)
    scene_meta["approved_nearby"] = build_approved_nearby(OUT_DATA,parcels,city_stats["statutory_towers"]["overlay_candidates"])
    scene_meta["provenance"].append({
        "layer_en":"Nearby approved plan cells and Stage A registry point",
        "layer_he":"תאי שטח סמוכים בתכניות מאושרות ונקודה ברישום שלב א׳",
        "confidence":"registry_record", "source":"Israel Planning Administration — approved XPLAN cells and rights tables; SI 5281",
        "url":"https://apps.land.gov.il/IturTabotData/takanonim/haifa/3051744.pdf#page=12",
        "notes_en":f"{scene_meta['approved_nearby']['statutory_cells']} approved lot indications in the opt-in layer, "
                   "including empty or redevelopment parcels; not building footprints. "
                   "Giora cell 760: 35 m / 10 floors above the designated entrance, including a partial top floor. "
                   "The lot outline is not a footprint. At Jabotinsky 59, a 17-floor Stage A point has no verified "
                   "footprint. Neither alters the current sea verdict or sun study. Only parcel sides, not Stage A "
                   "points, are tested by the separate future-risk check; construction phase may be unverified.",
        "notes_he":f"בשכבה לבחירה {scene_meta['approved_nearby']['statutory_cells']} תאי שטח לפי תכניות מאושרות, כולל מגרשי התחדשות. "
                   "בתא 760 בגיורא מותרות 10 קומות ועד 35 מ׳ מעל הכניסה הקובעת, כולל קומה עליונה חלקית. גבול התא אינו תכסית בניין. "
                   "בז׳בוטינסקי 59 רשומת שלב א׳ מדווחת על 17 קומות, ללא תכסית מאומתת. אין שינוי בחישוב המבט והשמש במודל הנוכחי. "
                   "בדיקת הסיכון העתידי בוחנת דפנות של תאים בלבד, לא נקודות שלב א׳; שלב הביצוע לא תמיד ידוע."})
    # Vegetation and lamp placement need the original building envelopes
    # above. Fit the final garages against the fixtures actually shipped.
    walls = wall_footprint(walls_mesh.to_geometry())
    curbs, frontage, crossings = plan_masks(cells)
    obstacles = fixture_mask(OUT_DATA, crossings)
    grade = ShippedGround(trimesh.load(OUT_DATA / "terrain-site-proposed.glb", force="mesh", process=False).vertices)
    for pid, project in (("1960",p1960),("1961",p1961)):
        for variant in (project, project["sheves_scenario"]):
            for plot in variant["plots"]:
                for b in plot["buildings"]:
                    fixed = obstacles.union(apartment_neighbors(plot["buildings"],b)) if len(plot["buildings"]) > 1 else obstacles
                    fit_garage(b,plot["plot"],grade,curbs,walls,allowed=frontage[plot["plot"]],fixtures=fixed)
        (OUT_DATA / f"project{pid}-architecture.json").write_text(
            json.dumps(project,ensure_ascii=False,allow_nan=False),encoding="utf-8")
    scene_meta["provenance"].append(INFRA_PROVENANCE)
    merge_crest_metadata(scene_meta, OUT_DATA)
    scene_meta["terrain"]["elevation_audit"] = build_elevation_audit(OUT_DATA, scene_meta["terrain"], WORK,
                                                                   require_work=True)
    scene_meta["apartment_views"] = build_apartment_views(OUT_DATA,scene_meta)
    (OUT_DATA / "scene-metadata.json").write_text(
        json.dumps(scene_meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\nSaved {OUT_DATA / 'scene-metadata.json'}")
    if private_gba:
        (OUT_DATA.parent / "NONCOMMERCIAL.txt").write_text(
            "Private research viewer only; not cleared for public distribution. "
            "Contains spatially joined ODbL footprints and CC BY-NC 4.0 model estimates.\n"
            + (GBA_FOOTPRINTS.parent.parent / "NOTICE.txt").read_text(encoding="utf-8"), encoding="utf-8")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-gba", action="store_true",
                        help="rebuild the full noncommercial research viewer in ignored pipeline/work only")
    parser.add_argument("--apartment-study-only", action="store_true",
                        help="rebuild the versioned water/solar study against the already compiled project scene")
    parser.add_argument("--roof-manifest", type=pathlib.Path, help="optional local, rights-cleared photograph and acquisition manifest")
    args = parser.parse_args()
    if args.apartment_study_only:
        if args.roof_manifest:
            parser.error("--roof-manifest requires a full scene build")
        out = PRIVATE_DECK_OUT if args.private_gba else OUT_DATA
        info = refresh_delivered_study(out)
        print(f"Built {info['slots']} apartment profiles, {info['gzip_bytes']:,} gzip bytes.")
    else:
        sys.exit(main(private_gba=args.private_gba, roof_manifest=args.roof_manifest))
