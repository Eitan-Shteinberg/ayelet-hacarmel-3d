"""
Stage 4: Compile architecturally accurate 3D buildings, retaining walls,
Project 1961 90-apartment provenance-tagged model, Project 1960 & neighborhood
context GLBs, instanced OSM Tirat Carmel buildings, Carmel trees, and complete
scene-metadata.json (including official Section 3-3..6-6 elevation profiles).
"""
from __future__ import annotations

import json
import math
import pathlib
import sys
from datetime import datetime, timezone

import numpy as np
from scipy.interpolate import RegularGridInterpolator
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import triangulate as shp_triangulate, unary_union
import trimesh
from section_controls import TRACES, section_line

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
        self.z_reg = grids_npz["z_reg"]

        self.itp_prop = RegularGridInterpolator(
            (self.ns_site, self.xs_site), self.z_prop, bounds_error=False, fill_value=None
        )
        self.itp_exist = RegularGridInterpolator(
            (self.ns_site, self.xs_site), self.z_exist, bounds_error=False, fill_value=None
        )
        self.itp_reg = RegularGridInterpolator(
            (self.ns_reg, self.xs_reg), self.z_reg, bounds_error=False, fill_value=None
        )

    def _in_site(self, x: float, n: float) -> bool:
        return (
            self.xs_site[0] <= x <= self.xs_site[-1]
            and self.ns_site[0] <= n <= self.ns_site[-1]
        )

    def proposed(self, x: float, n: float) -> float:
        if self._in_site(x, n):
            return float(self.itp_prop([[n, x]])[0])
        return float(self.itp_reg([[n, x]])[0])

    def existing(self, x: float, n: float) -> float:
        if self._in_site(x, n):
            return float(self.itp_exist([[n, x]])[0])
        return float(self.itp_reg([[n, x]])[0])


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


def outside_box(box, void):
    """Partition an axis-aligned structural box around its intersection with a void."""
    axes = ("y", "u", "v")
    if any(box[k+"1"] <= void[k+"0"] or box[k+"0"] >= void[k+"1"] for k in axes):
        return [box]
    middle, pieces = box.copy(), []
    for k in axes:
        lo, hi = k+"0", k+"1"
        if middle[lo] < void[lo]:
            pieces.append({**middle, hi: void[lo]})
            middle[lo] = void[lo]
        if middle[hi] > void[hi]:
            pieces.append({**middle, lo: void[hi]})
            middle[hi] = void[hi]
    return pieces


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


def make_oriented_box(
    cx: float,
    cn: float,
    angle_rad: float,
    u_min: float,
    u_max: float,
    v_min: float,
    v_max: float,
    z_bot: float,
    z_top: float,
    rgba: tuple[int, int, int, int],
) -> trimesh.Trimesh:
    """Create an oriented 3D box in Three.js coordinates (X=E-E0, Y=Z, Z=-(N-N0))."""
    du = u_max - u_min
    dv = v_max - v_min
    dz = z_top - z_bot
    uc = 0.5 * (u_min + u_max)
    vc = 0.5 * (v_min + v_max)
    zc = 0.5 * (z_bot + z_top)

    # Box in local (u, y, -v)
    mesh = trimesh.creation.box(extents=[du, dz, dv])
    # Transform local (u, y, w=-v) to world (X=E, Y=Z, Z=-N)
    # In world 2D: X = cx + u*cos(a) - v*sin(a), N = cn + u*sin(a) + v*cos(a)
    # So Z_3js = -N = -cn - u*sin(a) - v*cos(a) = -cn - u*sin(a) + w*cos(a)
    # With w = -v: X = cx + u*cos(a) + w*sin(a), Z_3js = -cn - u*sin(a) + w*cos(a)
    # That's a standard Y-axis rotation by +angle_rad!
    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    wx, wn = local_to_world_2d(cx, cn, angle_rad, uc, vc)

    T = np.eye(4, dtype=np.float64)
    T[0, 0] = ca
    T[0, 2] = sa
    T[2, 0] = -sa
    T[2, 2] = ca
    T[0, 3] = wx
    T[1, 3] = zc
    T[2, 3] = -wn
    mesh.apply_transform(T)
    mesh.visual.vertex_colors = np.tile(np.array(rgba, dtype=np.uint8), (len(mesh.vertices), 1))
    return mesh


def make_vaulted_roof(
    cx: float,
    cn: float,
    angle_rad: float,
    u_min: float,
    u_max: float,
    v_min: float,
    v_max: float,
    z_base: float,
    arch_height: float,
    rgba: tuple[int, int, int, int],
    segments: int = 8,
) -> trimesh.Trimesh:
    """Create the curved barrel-vaulted roof cap seen in Sections 3-3..6-6 (4_3.pdf) & Knafo Klimor render."""
    du = u_max - u_min
    dv = v_max - v_min
    uc = 0.5 * (u_min + u_max)
    vc = 0.5 * (v_min + v_max)

    # Profile along u (from -du/2 to +du/2): asymmetric gentle Carmel arch peaking slightly toward east/back
    ts = np.linspace(0.0, 1.0, segments + 1)
    us = -0.5 * du + ts * du
    ys = arch_height * np.sin(np.pi * ts) ** 0.85 * (0.75 + 0.35 * ts)
    # Extrude along w = -v from -dv/2 to +dv/2
    verts = []
    # Bottom + top profile at front (w=-dv/2) and back (w=+dv/2)
    n_prof = len(us)
    for w in (-0.5 * dv, 0.5 * dv):
        for u_val, y_val in zip(us, ys):
            verts.append([u_val, y_val, w])
        # Base closing vertices
        verts.append([us[-1], 0.0, w])
        verts.append([us[0], 0.0, w])

    verts_arr = np.array(verts, dtype=np.float64)
    stride = n_prof + 2
    faces = []
    # Top arched shell
    for i in range(n_prof - 1):
        a, b = i, i + 1
        c, d = stride + i, stride + i + 1
        faces.append([a, d, b])
        faces.append([a, c, d])
    # End gable caps (fan from base center)
    for side in (0, 1):
        off = side * stride
        b_right = off + n_prof
        b_left = off + n_prof + 1
        for i in range(n_prof - 1):
            if side == 0:
                faces.append([b_left, off + i, off + i + 1])
            else:
                faces.append([b_left, off + i + 1, off + i])
        if side == 0:
            faces.append([b_left, off + n_prof - 1, b_right])
        else:
            faces.append([b_left, b_right, off + n_prof - 1])

    mesh = trimesh.Trimesh(vertices=verts_arr, faces=np.array(faces, dtype=np.int32), process=True)
    trimesh.repair.fix_normals(mesh)

    ca, sa = math.cos(angle_rad), math.sin(angle_rad)
    wx, wn = local_to_world_2d(cx, cn, angle_rad, uc, vc)
    T = np.eye(4, dtype=np.float64)
    T[0, 0] = ca
    T[0, 2] = sa
    T[2, 0] = -sa
    T[2, 2] = ca
    T[0, 3] = wx
    T[1, 3] = z_base
    T[2, 3] = -wn
    mesh.apply_transform(T)
    mesh.visual.vertex_colors = np.tile(np.array(rgba, dtype=np.uint8), (len(mesh.vertices), 1))
    return mesh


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


def extrude_cad_polygon_3js(poly_itm: Polygon, z_bot: float, z_top: float, rgba: tuple[int, int, int, int]) -> trimesh.Trimesh | None:
    """
    Pure-Shapely + NumPy exact 3D extrusion of any concave Shapely polygon in local ITM (E-E0, N-N0)
    directly into right-handed Y-up Three.js coordinates (X=E, Y=Z, Z=-N) without mapbox-earcut.
    """
    if poly_itm.is_empty or poly_itm.area < 4.0:
        return None
    p = poly_itm.simplify(0.3, preserve_topology=True)
    if not p.is_valid:
        p = p.buffer(0)
    geoms = [p] if isinstance(p, Polygon) else list(p.geoms)
    parts = []

    for g in geoms:
        if not isinstance(g, Polygon) or g.area < 4.0:
            continue
        # Ensure CCW exterior ring in (x, n)
        ext = list(g.exterior.coords)[:-1]
        if len(ext) < 3:
            continue
        # Signed area in 2D
        area2 = sum(ext[i][0] * ext[(i + 1) % len(ext)][1] - ext[(i + 1) % len(ext)][0] * ext[i][1] for i in range(len(ext)))
        if area2 < 0:
            ext = ext[::-1]

        verts = []
        faces = []

        # 1) Vertical side walls around perimeter
        n_ring = len(ext)
        for i in range(n_ring):
            x0, n0 = ext[i]
            x1, n1 = ext[(i + 1) % n_ring]
            base_idx = len(verts)
            verts.extend([
                [x0, z_bot, -n0],
                [x1, z_bot, -n1],
                [x1, z_top, -n1],
                [x0, z_top, -n0],
            ])
            faces.append([base_idx, base_idx + 1, base_idx + 2])
            faces.append([base_idx, base_idx + 2, base_idx + 3])

        # 2) Top & bottom caps via Shapely Delaunay triangulation filtered strictly inside polygon
        # Densify long edges slightly so concave boomerang triangulation is exact
        dense_ring = []
        for i in range(n_ring):
            x0, n0 = ext[i]
            x1, n1 = ext[(i + 1) % n_ring]
            L = math.hypot(x1 - x0, n1 - n0)
            steps = max(1, int(math.ceil(L / 4.0)))
            for s in range(steps):
                t = s / steps
                dense_ring.append((x0 + (x1 - x0) * t, n0 + (n1 - n0) * t))
        dense_poly = Polygon(dense_ring)
        if not dense_poly.is_valid:
            dense_poly = dense_poly.buffer(0)
        for tri in shp_triangulate(dense_poly):
            if dense_poly.contains(tri.representative_point()):
                tc = list(tri.exterior.coords)[:3]
                # Check winding in (X=x, Z=-n) so top cap normal faces +Y
                p0, p1, p2 = tc[0], tc[1], tc[2]
                v1x, v1z = p1[0] - p0[0], -(p1[1] - p0[1])
                v2x, v2z = p2[0] - p0[0], -(p2[1] - p0[1])
                cross_y = v1z * v2x - v1x * v2z
                if cross_y < 0:
                    p1, p2 = p2, p1
                bi = len(verts)
                verts.extend([[p0[0], z_top, -p0[1]], [p1[0], z_top, -p1[1]], [p2[0], z_top, -p2[1]]])
                faces.append([bi, bi + 1, bi + 2])

        if faces:
            m = trimesh.Trimesh(vertices=np.array(verts, dtype=np.float32), faces=np.array(faces, dtype=np.int32), process=False)
            m.visual.vertex_colors = np.tile(np.array(rgba, dtype=np.uint8), (len(m.vertices), 1))
            parts.append(m)

    return trimesh.util.concatenate(parts) if parts else None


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
                    "רחוב מס׳ 5 (ממזרח)" if num == "1"
                    else ("דרך שצ״פ 414 מרחוב מס׳ 5 (ממערב)" if num in ("8", "16") else "רחוב מס׳ 3 (ממזרח)")
                ),
                "parking_access_en": (
                    "Street 5 (east side)" if num == "1"
                    else ("Street 5 via open-space 414 (west side)" if num in ("8", "16") else "Street 3 (east side)")
                ),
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
        "permit_status_he": "הוגשה בקשה (נכון ל־12/2026 — טרם אושר היתר סופי; פרויקט 1960 הסמוך של אותו קבלן אושר מקדמית ל־190 יח״ד ב־9 קומות)",
        "permit_status_en": "Application filed (Dec 2026 — not yet certified; same developer's adjacent Project 1960 has SI 5281 preliminary cert for 190 units in 9 floors)",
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
        "permit_status_he": "החלטת ועדה + תקן 5281 שלב מקדמי (190 יח״ד, 9 קומות)" if sheves_mode else "החלטת ועדה (משרד הבינוי והשיכון)",
        "permit_status_en": "Committee Decision + SI 5281 Prelim Cert (190 units, 9 floors)" if sheves_mode else "Committee Decision (החלטת ועדה)",
        "total_plots": len(plots_out),
        "total_units": total_units_check,
        "lottery_units": 80,
        "market_units": total_units_check - 80,
        "price_per_sqm_nis": 7700,
        "plots": plots_out,
    }


def build_context_building_meshes(
    cells: list[dict],
    cad_plots: dict[str, dict],
    terrain: TerrainSampler,
) -> tuple[dict[str, trimesh.Trimesh], list[dict]]:
    """
    Build CAD-anchored architectural GLB meshes for:
      1) Project 1960 (Plots 29-37, including Double Plot 33 = 2 x O16-UP twin bars!)
      2) Other Planned Residential (Shay-Hai 2421 & 2477, plus Plots 2, 12, 24, 25)
      3) Exact CAD-extruded Public & Commercial Landmarks (Plot 801 boomerang & Plot 201 wedge!)
    Includes architectural window glazing bands, stepped garden terrace decks, and vaulted roofs.
    """
    meshes_1960 = []
    meshes_other_planned = []
    meshes_public = []
    context_summaries = []

    FLOOR_H = 3.20

    # Refined realistic Mediterranean architectural palettes (distinct & colorblind-safe!)
    COL_1960_WALL = (244, 236, 222, 255)    # Warm Jerusalem limestone plaster
    COL_1960_PODIUM = (196, 174, 140, 255)  # Warm dressed Carmel stone podium
    COL_1960_ROOF = (182, 118, 66, 255)     # Warm Mediterranean terracotta-amber vaulted roof
    COL_1960_GLASS = (54, 82, 106, 255)     # Tinted recessed glazing strip
    COL_1960_GREEN = (112, 148, 86, 255)    # Planted parking roof garden

    COL_OTHER_WALL = (224, 228, 232, 255)   # Subtle cool architectural off-white
    COL_OTHER_PODIUM = (164, 172, 182, 255) # Cool stone base
    COL_OTHER_ROOF = (128, 138, 152, 255)   # Zinc-slate vaulted roof
    COL_OTHER_GLASS = (62, 86, 108, 255)

    COL_PUB_WALL = (232, 238, 236, 255)     # Civic dressed limestone
    COL_PUB_ACCENT = (42, 132, 130, 255)    # Teal civic accent & colonnade frieze
    COL_PUB_GLASS = (46, 86, 104, 255)      # Glazed commercial storefront / atrium

    for cell in cells:
        num = cell["num"]
        grp = cell["group"]
        if grp in ("lottery_1961", "lottery_1960"):
            continue

        poly = shape(cell["geometry_local"])
        angle_rad = math.radians(cell["ew_angle_deg"])
        cx, cn, u_min, u_max, v_min, v_max = plot_local_extents(poly, angle_rad)

        cad_ext = cad_uv_extents(cad_plots.get(num), cx, cn, angle_rad)
        if cad_ext is not None:
            cu0, cu1, cv0, cv1 = cad_ext
        else:
            cu0, cu1 = u_min + 4.0, u_max - 4.0
            cv0, cv1 = v_min + 4.0, v_max - 4.0
        cad_depth = max(14.0, cu1 - cu0)
        cad_width = max(14.0, cv1 - cv0)
        cad_vc = 0.5 * (cv0 + cv1)

        wx_w, wn_w = local_to_world_2d(cx, cn, angle_rad, cu0, cad_vc)
        wx_c, wn_c = local_to_world_2d(cx, cn, angle_rad, 0.5 * (cu0 + cu1), cad_vc)
        z_west = terrain.proposed(wx_w, wn_w)
        z_center = terrain.proposed(wx_c, wn_c)

        if grp in ("lottery_1960", "shay_hai_2421", "shay_hai_2477", "other_residential") and "rights" in cell:
            rights = cell["rights"]
            proto = rights["prototype"]
            is_1960 = (grp == "lottery_1960")
            target_list = meshes_1960 if is_1960 else meshes_other_planned
            c_wall = COL_1960_WALL if is_1960 else COL_OTHER_WALL
            c_pod = COL_1960_PODIUM if is_1960 else COL_OTHER_PODIUM
            c_roof = COL_1960_ROOF if is_1960 else COL_OTHER_ROOF
            c_glass = COL_1960_GLASS if is_1960 else COL_OTHER_GLASS

            n_bldgs = rights["buildings_illustrated"]
            if n_bldgs == 2:
                gap_mid = 8.0
                bldg_half_v = (cad_width - gap_mid) * 0.25
                v_centers = [cv1 - bldg_half_v, cv0 + bldg_half_v]
            else:
                v_centers = [cad_vc]
                bldg_half_v = 0.5 * cad_width

            peak_z = z_center
            for v_ctr in v_centers:
                bx_w, bn_w = local_to_world_2d(cx, cn, angle_rad, cu0, v_ctr)
                gz_w = terrain.proposed(bx_w, bn_w)

                if rights["step_dir"] == "UP":
                    n_levels = rights["units_per_bldg"] // 2
                    podium_y0 = gz_w - 0.5
                    datum_z = podium_y0 + 3.2
                    # Ground anchor + stone parking podium + green deck roof
                    target_list.append(make_oriented_box(
                        cx, cn, angle_rad, cu0 - 1.5, cu1 + 1.0, v_ctr - bldg_half_v, v_ctr + bldg_half_v,
                        gz_w - 4.2, podium_y0, c_pod,
                    ))
                    target_list.append(make_oriented_box(
                        cx, cn, angle_rad, cu0 - 1.5, cu0 + 0.45 * cad_depth, v_ctr - bldg_half_v, v_ctr + bldg_half_v,
                        podium_y0, datum_z, c_pod,
                    ))
                    target_list.append(make_oriented_box(
                        cx, cn, angle_rad, cu0 - 1.0, cu0 + 0.42 * cad_depth, v_ctr - bldg_half_v + 0.6, v_ctr + bldg_half_v - 0.6,
                        datum_z, datum_z + 0.18, COL_1960_GREEN,
                    ))
                    gap = 2.8 if proto == "O16-UP" else 2.2
                    prev_ctx_u1 = cu0 + 0.45 * cad_depth
                    for f_i in range(n_levels):
                        frac = f_i / max(1, n_levels - 1)
                        fy0 = datum_z + f_i * FLOOR_H
                        fy1 = fy0 + FLOOR_H
                        u0 = cu0 + (0.0 + 0.54 * frac) * cad_depth
                        u1 = cu0 + (0.42 + 0.58 * frac) * cad_depth
                        gz_step_w = terrain.proposed(*local_to_world_2d(cx, cn, angle_rad, u0, v_ctr))
                        gz_step_e = terrain.proposed(*local_to_world_2d(cx, cn, angle_rad, u1, v_ctr))
                        solid_bot = min(gz_step_w, gz_step_e, gz_w) - 5.0
                        for vs0, vs1 in [(v_ctr + gap, v_ctr + bldg_half_v), (v_ctr - bldg_half_v, v_ctr - gap)]:
                            # Solid dressed-stone hillside retaining base directly beneath EVERY east-stepping rear increment!
                            if u1 > prev_ctx_u1 - 0.5 or f_i == 0:
                                sub_u0 = max(u0, prev_ctx_u1 - 0.5) if f_i > 0 else u0
                                target_list.append(make_oriented_box(
                                    cx, cn, angle_rad, sub_u0, u1, vs0, vs1, solid_bot, fy0 + 0.1, c_pod
                                ))
                            target_list.append(make_oriented_box(
                                cx, cn, angle_rad, u0, u1, vs0, vs1, fy0, fy1, c_wall
                            ))
                            # Architectural west-facing panoramic glazing band & crisp stepped balcony slab
                            target_list.append(make_oriented_box(
                                cx, cn, angle_rad, u0 - 0.08, u0 + 0.06, vs0 + 1.0, vs1 - 1.0, fy0 + 0.8, fy1 - 0.55, c_glass
                            ))
                            target_list.append(make_oriented_box(
                                cx, cn, angle_rad, u0 - 2.2, u0, vs0, vs1, fy0, fy0 + 0.35, c_wall
                            ))
                        prev_ctx_u1 = max(prev_ctx_u1, u1)
                    top_y = datum_z + n_levels * FLOOR_H
                    for vs0, vs1 in [(v_ctr + gap, v_ctr + bldg_half_v), (v_ctr - bldg_half_v, v_ctr - gap)]:
                        target_list.append(make_vaulted_roof(
                            cx, cn, angle_rad, cu0 + 0.52 * cad_depth, cu1, vs0, vs1, top_y, 3.1, c_roof
                        ))
                    peak_z = max(peak_z, top_y + 3.1)
                else:
                    n_levels = min(7, max(4, rights["units_per_bldg"] // (1 if proto == "E6-DW" else 2)))
                    datum_z = gz_w + 0.4
                    gz_e_ctx = terrain.proposed(*local_to_world_2d(cx, cn, angle_rad, cu1, v_ctr))
                    solid_bot = min(gz_w, gz_e_ctx) - 5.0
                    target_list.append(make_oriented_box(
                        cx, cn, angle_rad, cu0 - 1.5, cu1 + 1.0, v_ctr - bldg_half_v, v_ctr + bldg_half_v,
                        solid_bot, datum_z, c_pod,
                    ))
                    prev_dw_u1 = cu0 + 0.52 * cad_depth
                    for f_i in range(n_levels):
                        frac = f_i / max(1, n_levels - 1)
                        fy0 = datum_z + f_i * FLOOR_H
                        fy1 = fy0 + FLOOR_H
                        u0 = cu0 + (0.0 + 0.40 * frac) * cad_depth
                        u1 = cu0 + (0.52 + 0.48 * frac) * cad_depth
                        if f_i > 0 and u1 > prev_dw_u1 - 0.5:
                            target_list.append(make_oriented_box(
                                cx, cn, angle_rad, max(u0, prev_dw_u1 - 0.5), u1, v_ctr - bldg_half_v, v_ctr + bldg_half_v,
                                solid_bot, fy0 + 0.1, c_pod,
                            ))
                        prev_dw_u1 = max(prev_dw_u1, u1)
                        target_list.append(make_oriented_box(
                            cx, cn, angle_rad, u0, u1, v_ctr - bldg_half_v, v_ctr + bldg_half_v, fy0, fy1, c_wall
                        ))
                        target_list.append(make_oriented_box(
                            cx, cn, angle_rad, u0 - 0.08, u0 + 0.06, v_ctr - bldg_half_v + 1.5, v_ctr + bldg_half_v - 1.5, fy0 + 0.8, fy1 - 0.55, c_glass
                        ))
                        target_list.append(make_oriented_box(
                            cx, cn, angle_rad, u0 - 2.2, u0, v_ctr - bldg_half_v, v_ctr + bldg_half_v, fy0, fy0 + 0.35, c_wall
                        ))
                    top_y = datum_z + n_levels * FLOOR_H
                    target_list.append(make_vaulted_roof(
                        cx, cn, angle_rad, cu0 + 0.38 * cad_depth, cu1, v_ctr - bldg_half_v * 0.85, v_ctr + bldg_half_v * 0.85,
                        top_y, 3.0, c_roof
                    ))
                    peak_z = max(peak_z, top_y + 3.0)

            context_summaries.append({
                "plot": num,
                "group": grp,
                "mavat_name": cell["mavat_name"],
                "prototype": proto,
                "units": rights["units"],
                "max_floors": rights["max_floors"],
                "max_height_m": rights["max_height_m"],
                "area_m2": cell["area_m2"],
                "centroid_3js": [round(cx, 2), round(peak_z, 2), round(-cn, 2)],
                "ground_z_m": round(z_center, 2),
                "roof_peak_asl_m": round(peak_z, 2),
            })

        elif num == "801":
            # Plot 801: DIRECTLY EXTRUDE exact 1:500 curved boomerang CAD polygon (961 m2) from 4_1.pdf!
            base_z = z_west - 3.0
            cad801 = cad_plots.get("801", {})
            u_polys = [Polygon(p["ring"]) for p in cad801.get("union_polys", [])]
            if u_polys:
                g801 = unary_union(u_polys)
                # Ground commercial arcade floor (slightly inset 1.8m for Takanon §4.3.2.ב.א 3m arcade overhang!)
                g_arcade = g801.buffer(-1.4)
                m_base = extrude_cad_polygon_3js(g_arcade if not g_arcade.is_empty else g801, base_z, 84.5, COL_PUB_GLASS)
                m_frieze = extrude_cad_polygon_3js(g801, 84.5, 85.4, COL_PUB_ACCENT)
                m_upper = extrude_cad_polygon_3js(g801, 85.4, 92.2, COL_PUB_WALL)
                m_parapet = extrude_cad_polygon_3js(g801.buffer(-0.4), 92.2, 93.0, COL_PUB_ACCENT)
                for mm in (m_base, m_frieze, m_upper, m_parapet):
                    if mm is not None:
                        meshes_public.append(mm)
            context_summaries.append({
                "plot": "801",
                "group": "commercial_public",
                "mavat_name": cell["mavat_name"],
                "prototype": "Civic/Commercial (CAD)",
                "units": 0,
                "max_floors": 5,
                "max_height_m": 22,
                "area_m2": cell["area_m2"],
                "centroid_3js": [round(cx, 2), 93.5, round(-cn, 2)],
                "ground_z_m": round(z_center, 2),
                "roof_peak_asl_m": 93.0,
            })

        elif num == "201":
            # Plot 201: DIRECTLY EXTRUDE exact 1:500 civic/kindergarten CAD polygon (150 m2) from 4_1.pdf!
            cad201 = cad_plots.get("201", {})
            u_polys = [Polygon(p["ring"]) for p in cad201.get("union_polys", [])]
            if u_polys:
                g201 = unary_union(u_polys)
                m_pod = extrude_cad_polygon_3js(g201.buffer(1.8), z_west - 3.0, 97.2, COL_PUB_ACCENT)
                m_mid = extrude_cad_polygon_3js(g201, 97.2, 108.0, COL_PUB_WALL)
                m_cap = extrude_cad_polygon_3js(g201.buffer(-0.8), 108.0, 111.2, COL_PUB_ACCENT)
                for mm in (m_pod, m_mid, m_cap):
                    if mm is not None:
                        meshes_public.append(mm)
            context_summaries.append({
                "plot": "201",
                "group": "public_institution",
                "mavat_name": cell["mavat_name"],
                "prototype": "Kindergarten/Civic (CAD)",
                "units": 0,
                "max_floors": 5,
                "max_height_m": 20,
                "area_m2": cell["area_m2"],
                "centroid_3js": [round(cx, 2), 112.0, round(-cn, 2)],
                "ground_z_m": round(z_center, 2),
                "roof_peak_asl_m": 111.2,
            })

    out_meshes = {}
    if meshes_1960:
        out_meshes["buildings-1960.glb"] = trimesh.util.concatenate(meshes_1960)
    if meshes_other_planned:
        out_meshes["buildings-planned-other.glb"] = trimesh.util.concatenate(meshes_other_planned)
    if meshes_public:
        out_meshes["buildings-public.glb"] = trimesh.util.concatenate(meshes_public)

    return out_meshes, context_summaries


def build_retaining_walls(cells: list[dict], terrain: TerrainSampler) -> trimesh.Trimesh:
    """
    Generate warm Carmel limestone stepped retaining walls along steep plot-to-street
    and plot-to-park boundaries (Takanon §6.1.ג).
    """
    walls = []
    COL_STONE = (196, 186, 166, 255)
    for cell in cells:
        if cell["group"] not in ("lottery_1961", "lottery_1960", "public_institution", "commercial_public"):
            continue
        poly = shape(cell["geometry_local"])
        coords = list(poly.exterior.coords)
        # Walk simplified boundary segments; place stone retaining wall where slope drop is significant
        simp = poly.simplify(1.5, preserve_topology=True)
        ring = list(simp.exterior.coords)
        for i in range(len(ring) - 1):
            x0, n0 = ring[i]
            x1, n1 = ring[i + 1]
            seg_len = math.hypot(x1 - x0, n1 - n0)
            if seg_len < 3.0 or seg_len > 95.0:
                continue
            xm, nm = 0.5 * (x0 + x1), 0.5 * (n0 + n1)
            # Sample elevation just inside vs just outside segment
            nx = -(n1 - n0) / seg_len
            nn = (x1 - x0) / seg_len
            z_a = terrain.proposed(xm + nx * 2.5, nm + nn * 2.5)
            z_b = terrain.proposed(xm - nx * 2.5, nm - nn * 2.5)
            dz = abs(z_a - z_b)
            if dz >= 0.9:
                z_lo = min(z_a, z_b) - 1.2
                z_hi = max(z_a, z_b) + 0.6
                ang = math.atan2(n1 - n0, x1 - x0)
                walls.append(make_oriented_box(
                    xm, nm, ang, -0.5 * seg_len, 0.5 * seg_len, -0.45, 0.45, z_lo, z_hi, COL_STONE
                ))
    return trimesh.util.concatenate(walls) if walls else trimesh.creation.box(extents=[0.1, 0.1, 0.1])


def build_osm_instances(
    osm_local: dict, blueline: list[dict], terrain: TerrainSampler
) -> tuple[list[dict], trimesh.Trimesh | None]:
    """
    Pack existing Tirat Carmel OSM buildings (outside the planned Ayelet HaCarmel site):
      - Rectangular buildings -> lightweight oriented-box instances for InstancedMesh rendering.
      - Complex courtyard / L-shaped / campus footprints (MRR inflation > 1.32x or > 2,500 m2,
        such as the 49-vertex 8,741 m2 school/campus directly west of Ayelet HaCarmel) ->
        exact Shapely-extruded 3D polygons in osm-complex.glb so no oversized fake gray slabs appear!
    """
    bl_union = shape(blueline[0]).buffer(10.0) if blueline else None
    instances = []
    complex_meshes = []
    COL_OSM_WALL = (224, 217, 203, 255)
    COL_OSM_ROOF = (182, 178, 170, 255)

    for b in osm_local.get("buildings", []):
        cx, cn = b["centroid"]
        # Keep buildings within sightline box (especially west Tirat Carmel toward sea!)
        if not (-2200.0 <= cx <= 350.0 and -1200.0 <= cn <= 1200.0):
            continue
        poly = Polygon(b["ring"])
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or poly.area < 8.0:
            continue
        if bl_union is not None and bl_union.contains(Point(cx, cn)):
            continue
        mrr = poly.minimum_rotated_rectangle
        mc = list(mrr.exterior.coords)
        if len(mc) < 4:
            continue
        e1 = (mc[1][0] - mc[0][0], mc[1][1] - mc[0][1])
        e2 = (mc[2][0] - mc[1][0], mc[2][1] - mc[1][1])
        len1 = math.hypot(*e1)
        len2 = math.hypot(*e2)
        if len1 < 2.5 or len2 < 2.5:
            continue

        gz = terrain.existing(cx, cn)
        h = float(b["height_m"])
        inflation = mrr.area / max(1.0, poly.area)

        if inflation > 1.32 or mrr.area > 2500.0:
            # Exact polygon extrusion (anchored -3.5m below terrain so sloped campus foundations never float)
            z_samples = [terrain.existing(float(x), float(n)) for x, n in list(poly.exterior.coords)[::max(1, len(poly.exterior.coords) // 8)]]
            z_lo = min(z_samples) - 3.5
            z_top = gz + h
            simp = poly.simplify(0.4, preserve_topology=True)
            m_wall = extrude_cad_polygon_3js(simp, z_lo, z_top, COL_OSM_WALL)
            m_roof = extrude_cad_polygon_3js(simp.buffer(-0.25) if simp.area > 40 else simp, z_top, z_top + 0.35, COL_OSM_ROOF)
            if m_wall is not None:
                complex_meshes.append(m_wall)
            if m_roof is not None:
                complex_meshes.append(m_roof)
            continue

        ang = math.atan2(e1[1], e1[0])
        instances.append({
            "pos": [round(cx, 1), round(gz + h * 0.5 - 1.0, 1), round(-cn, 1)],
            "size": [round(len1, 1), round(h + 2.0, 1), round(len2, 1)],
            "rotY": round(ang, 3),
            "h": round(h, 1),
        })

    complex_glb = trimesh.util.concatenate(complex_meshes) if complex_meshes else None
    return instances, complex_glb


def build_carmel_trees(cells: list[dict], cad_trees: list[list[float]], terrain: TerrainSampler) -> list[list[float]]:
    """
    Combine REAL georeferenced 4_1.pdf architectural landscape trees (182 trees) +
    street-side shade trees (Takanon §6.1.א) +
    Carmel Nature Reserve pine/cypress forest.
    Tuple format: [x_3js, y_ground, z_3js, crown_radius, total_height, kind]
      kind: 0 = Aleppo Pine (spreading umbrella), 1 = Mediterranean Cypress (tall conical), 2 = Olive/Oak shade tree
    """
    rng = np.random.default_rng(1961)
    trees: list[list[float]] = []

    green_polys = []
    reserve_polys = []
    road_polys = []
    block_polys = []
    for c in cells:
        g = shape(c["geometry_local"])
        if c["group"] == "nature_reserve":
            reserve_polys.append(g)
        elif c["group"] == "open_space":
            green_polys.append(g)
        elif c["group"] == "road":
            road_polys.append(g)
            block_polys.append(g)
        elif c["group"] in ("lottery_1961", "lottery_1960", "shay_hai_2421", "shay_hai_2477", "other_residential", "parking", "commercial_public", "public_institution"):
            block_polys.append(g)

    blocked = unary_union(block_polys).buffer(1.8)
    roads_union = unary_union(road_polys)

    # 2. Exact CAD landscape trees extracted from 4_1.pdf!
    for tx, tn, trad in cad_trees:
        pt = Point(tx, tn)
        if roads_union.contains(pt):
            continue
        z = terrain.proposed(tx, tn)
        r = float(np.clip(trad, 2.0, 4.2))
        h = float(r * rng.uniform(1.8, 2.5))
        kind = 2 if r < 3.0 else 0
        trees.append([round(tx, 1), round(z, 1), round(-tn, 1), round(r, 1), round(h, 1), kind])

    # 3. Street-side shade trees along Streets 3 & 5 sidewalks (Takanon §6.1.א: shade trees every ~11 m)
    for c in cells:
        if c["num"] in ("501", "502"):
            g = shape(c["geometry_local"])
            ring = g.exterior
            for dist in np.arange(8.0, ring.length, 14.0):
                p = ring.interpolate(dist)
                if -220 <= p.x <= 260 and -380 <= p.y <= 340:
                    z = terrain.proposed(p.x, p.y)
                    trees.append([round(p.x, 1), round(z, 1), round(-p.y, 1), 2.3, 5.4, 2])

    # 4. Lush Carmel Nature Reserve Aleppo pines & cypresses rising east behind Project 1960
    forest_candidates = []
    for poly in reserve_polys + green_polys:
        minx, miny, maxx, maxy = poly.bounds
        minx, maxx = max(minx, -210.0), min(maxx, 310.0)
        miny, maxy = max(miny, -460.0), min(maxy, 460.0)
        if maxx <= minx or maxy <= miny:
            continue
        area = max(1.0, (maxx - minx) * (maxy - miny))
        n_try = min(1300, int(area / 190.0))
        xs = rng.uniform(minx, maxx, n_try)
        ns = rng.uniform(miny, maxy, n_try)
        for x, n in zip(xs, ns):
            pt = Point(x, n)
            if poly.contains(pt) and not blocked.contains(pt):
                z = terrain.proposed(float(x), float(n))
                kind = 1 if rng.random() < 0.34 else 0
                h = float(rng.uniform(7.5, 13.0) if kind == 1 else rng.uniform(5.8, 10.5))
                r = float(rng.uniform(1.6, 2.3) if kind == 1 else rng.uniform(2.6, 4.4))
                forest_candidates.append([round(float(x), 1), round(z, 1), round(-float(n), 1), round(r, 1), round(h, 1), kind])

    max_forest = max(0, 950 - len(trees))
    if len(forest_candidates) > max_forest:
        idx = rng.choice(len(forest_candidates), max_forest, replace=False)
        forest_candidates = [forest_candidates[i] for i in idx]
    trees.extend(forest_candidates)
    return trees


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


def main() -> int:
    plan_data = json.loads((WORK / "plan-cells-local.json").read_text(encoding="utf-8"))
    cad_data = json.loads((WORK / "cad-footprints-local.json").read_text(encoding="utf-8"))
    osm_local = json.loads((WORK / "osm-context-local.json").read_text(encoding="utf-8"))
    terrain_meta = json.loads((WORK / "terrain-meta.json").read_text(encoding="utf-8"))
    grids = dict(np.load(WORK / "terrain-grids.npz"))

    terrain = TerrainSampler(grids)
    cells = plan_data["cells"]
    cells_by_num = {c["num"]: c for c in cells}
    cad_plots = cad_data["plots"]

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
        "basis_he": "תרחיש שבס משוער (+18.9% יח״ד במסגרת 8 קומות) לפי בקשת ספייס/לאטי במגרשי 1960 (190/160 יח״ד, +18.75% בתקן 5281) ואישור שי־חי במגרשים 12–15 (70/54 יח״ד, +29.6% ב־8 קומות). טרם אושר סופית ב־1961.",
        "basis_en": "Projected +18.9% Sheves relief (within the 8-floor statutory cap), mirroring Space/Lati's verified SI 5281 preliminary filing on adjacent Project 1960 (190 vs 160 units, +18.75%, 9 floors) and Shay-Hai's Stage A permit on Plots 12–15 (70 vs 54 units, +29.6%, 8 floors). Not yet certified for 1961.",
        "plots": p1961_sheves["plots"],
    }
    (OUT_DATA / "project1961-architecture.json").write_text(
        json.dumps(p1961, ensure_ascii=False), encoding="utf-8"
    )
    print(f"  OK: Base={p1961['total_units']}u, Sheves={p1961_sheves['total_units']}u across {p1961['total_plots']} plots")

    print("[BUILDINGS] Compiling Project 1960 base and preliminary-filing scenario...")
    p1960 = build_project_1960_architecture(cells_by_num, cad_plots, terrain, sheves_mode=False)
    p1960_si5281 = build_project_1960_architecture(cells_by_num, cad_plots, terrain, sheves_mode=True)
    p1960["sheves_scenario"] = {
        "total_units": p1960_si5281["total_units"],
        "bonus_units": p1960_si5281["total_units"] - p1960["total_units"],
        "bonus_pct": round((p1960_si5281["total_units"] / p1960["total_units"] - 1.0) * 100.0, 1),
        "lottery_units": 80,
        "market_units": p1960_si5281["total_units"] - 80,
        "si5281_pid": 5745,
        "filing_stage": "preliminary",
        "reported_floors": 9,
        "reported_area_sqm": 42434,
        "energy_rating": "B",
        "basis_he": "רישום מקדמי בתקן 5281 (5745, 16/02/2026): 190 יח״ד, 9 קומות ו־42,434 מ״ר לכל הפרויקט. לא היתר בנייה. החלוקה בין הבניינים, הדירות והמרפסות להמחשה.",
        "basis_en": "Preliminary SI 5281 record 5745 (16 Feb 2026): 190 units, 9 floors and 42,434 m² for the project. Not a building permit. Building allocations, apartments and terraces are illustrative.",
        "plots": p1960_si5281["plots"],
    }
    (OUT_DATA / "project1960-architecture.json").write_text(
        json.dumps(p1960, ensure_ascii=False), encoding="utf-8"
    )
    print(f"  OK: Base={p1960['total_units']}u (8fl), SI 5281={p1960_si5281['total_units']}u (9fl) across {p1960['total_plots']} plots")

    # 2. Context buildings GLBs (Shay-Hai/other planned, CAD-extruded Public 801/201)
    print("[BUILDINGS v5] Compiling Shay-Hai/planned context & CAD-extruded Public 801/201 GLBs...")
    old_1960_glb = OUT_DATA / "buildings-1960.glb"
    if old_1960_glb.exists():
        old_1960_glb.unlink()
    ctx_meshes, ctx_summaries = build_context_building_meshes(cells, cad_plots, terrain)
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
        print(f"  Exported {fname}: {glb_sizes[fname]} KB ({len(mesh.faces)} tris)")

    # 3. Retaining walls GLB
    print("[INFRA] Compiling limestone retaining walls...")
    walls_mesh = build_retaining_walls(cells, terrain)
    walls_path = OUT_DATA / "retaining-walls.glb"
    walls_mesh.export(walls_path)
    glb_sizes["retaining-walls.glb"] = round(walls_path.stat().st_size / 1024, 1)
    print(f"  Exported retaining-walls.glb: {glb_sizes['retaining-walls.glb']} KB ({len(walls_mesh.faces)} tris)")

    # 4. Existing Tirat Carmel OSM buildings (instanced boxes + exact-polygon complex campuses) + Carmel trees
    osm_inst, osm_complex = build_osm_instances(osm_local, plan_data["blueline_local"], terrain)
    (OUT_DATA / "osm-buildings.json").write_text(json.dumps(osm_inst, separators=(",", ":")), encoding="utf-8")
    if osm_complex is not None:
        osm_complex_path = OUT_DATA / "osm-complex.glb"
        osm_complex.export(osm_complex_path)
        glb_sizes["osm-complex.glb"] = round(osm_complex_path.stat().st_size / 1024, 1)
        print(f"  Exported osm-complex.glb: {glb_sizes['osm-complex.glb']} KB ({len(osm_complex.faces)} tris)")
    trees = build_carmel_trees(cells, cad_data.get("cad_trees", []), terrain)
    (OUT_DATA / "carmel-trees.json").write_text(json.dumps(trees, separators=(",", ":")), encoding="utf-8")
    print(f"[CONTEXT] Exported {len(osm_inst)} instanced OSM buildings + exact complex campuses & {len(trees)} Carmel trees")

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
                "status_he": "הוגשה בקשה (טרם הוסמך בתקן 5281)",
                "status_en": "Application filed (not yet SI 5281 certified)",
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
                "reported_units": 190,
                "projected_sheves_units": 190,
                "floors_above_ground": "9 קומות (42,434 מ״ר)",
                "floors_above_ground_en": "9 floors (42,434 m²)",
                "status_he": "החלטת ועדה + תקן 5281 שלב מקדמי (+18.8% שבס)",
                "status_en": "Committee decision + SI 5281 Prelim Cert (+18.8% Sheves)",
                "updated": "16/02/2026",
                "source_url": "https://data.gov.il/dataset/greenbuildings",
                "confidence": "registry_record",
            },
            {
                "id": "shay2421",
                "project_he": "שכן שי־חי 2421 (גוש 12896 • מגרשים 12–15)",
                "project_en": "Neighbor Shay-Hai 2421 (Gush 12896 • Plots 12–15)",
                "developer_he": "שי־חי יזמות והשקעות",
                "developer_en": "Shay-Hai Development",
                "base_units": 54,
                "reported_units": 70,
                "projected_sheves_units": 70,
                "floors_above_ground": "8 קומות (14,438 מ״ר)",
                "floors_above_ground_en": "8 floors (14,438 m²)",
                "status_he": "תקן 5281 שלב א׳ — היתר (+29.6% שבס, דירוג אנרגטי A)",
                "status_en": "SI 5281 Stage A Permit Cert (+29.6% Sheves, Energy A)",
                "updated": "19/11/2026",
                "source_url": "https://data.gov.il/dataset/greenbuildings",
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
                "notes_en": "Exact dwelling counts (90 in 1961), 20% small apartments (55-80m²), >=60% uncovered terraces, 50% pitched/vaulted roof, entrance 0.00 = lowest dwelling.",
                "notes_he": "מספרי יח״ד מחייבים (90 ב־1961), 20% דירות קטנות (55–80 מ״ר), 60%+ מרפסות גג מדורגות, מפלס 0.00 = רצפת הדירה הנמוכה.",
            },
            {
                "layer_he": "טופוגרפיה מפורטת באתר (1,736 נקודות מדידה + חתכי כבישים)",
                "layer_en": "Site Topography (1,736 Survey Spot Elevations + Section Road Grades)",
                "confidence": "scenario_estimate",
                "source": "Georeferenced 1:1250 Zoning Sheets 1 & 2 (RMS 0.016 m) + Sections 03 (4_3.pdf)",
                "url": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf",
                "notes_en": "Existing ground interpolates survey spots; proposed ground interpolates seven printed street levels. Sheet-fit RMS is horizontal registration error, not vertical terrain accuracy.",
                "notes_he": "הקרקע הקיימת מחושבת בין נקודות המדידה. הקרקע המוצעת מחושבת לפי שבעה מפלסי רחוב מסומנים. שגיאת התאמת הגיליון היא אופקית ואינה דיוק הגובה.",
            },
            {
                "layer_he": "טופוגרפיה אזורית — הר הכרמל עד חוף הים התיכון",
                "layer_en": "Regional Terrain — Mount Carmel to Mediterranean Coastline",
                "confidence": "context_dem",
                "source": "Copernicus DEM GLO-30 (N32_E034 COG, ~30 m DSM, EGM2008)",
                "url": "https://registry.opendata.aws/copernicus-dem/",
                "notes_en": "Regional surface from GLO-30; approximate shoreline from its water-body mask (ocean class 1). Rays target nearshore water, not the horizon; foliage and unmapped buildings are not tested.",
                "notes_he": "פני השטח האזוריים לפי GLO-30, וקו החוף המקורב לפי סיווג ים במסכת המים שלו. הקרניים נבדקות עד למים סמוך לחוף, לא עד האופק; צמחייה ומבנים שלא מופו אינם נבדקים.",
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
                "layer_he": "מבנים קיימים בטירת כרמל (הקשר מערבי)",
                "layer_en": "Existing Tirat Carmel Buildings (Western Context)",
                "confidence": "context_dem",
                "source": "OpenStreetMap contributors (ODbL 1.0)",
                "url": "https://www.openstreetmap.org/copyright",
                "notes_en": f"{len(osm_inst)} western neighborhood buildings used as visual context and sea-view occluder checks.",
                "notes_he": f"{len(osm_inst)} מבנים קיימים במערב טירת כרמל להקשר חזותי ובדיקת חסימת קו ראייה לים.",
            },
        ],
    }

    (OUT_DATA / "scene-metadata.json").write_text(
        json.dumps(scene_meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("\nSaved public/data/scene-metadata.json!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
