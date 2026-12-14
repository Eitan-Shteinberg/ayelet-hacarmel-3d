"""
Stage 5: Automated geospatial, architectural, statutory, and mobile-budget validation
of all compiled 3D assets in public/data/.
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import pathlib
import struct
import sys
from collections import Counter

import numpy as np
import trimesh
from PIL import Image
from scipy.ndimage import map_coordinates
from shapely import contains_xy
from shapely.geometry import shape
from shapely.ops import unary_union
from roads import ROUNDABOUTS_LOCAL, CURB, APPROACH_BEARINGS, road_surfaces
from vegetation import validate_vegetation
from context_checks import validate_context
from city_sightline_audit import validate_blocker_audit
from building_truth import read_evidence, validate_building_truth
from approved_nearby import validate_approved_nearby
from apartment_views import validate_apartment_views
from statutory_towers import load_parcels, previous_release, replay_statutory_matches, validate_statutory_towers
from gba_audit import VALIDATION as GBA_TOTALS
from gba_sources import LOD1, ODBL, FOOTPRINTS
from infrastructure import validate_infrastructure
from wayfinding import validate_wayfinding
from terrain_checks import print_report as print_terrain_report, validate_terrain
from crest_checks import validate_crest
from elevation_audit import validate_elevation
from garage_checks import check_garage
from garage_geometry import physical_parts, wall_footprint
from garage_routes import apartment_neighbors, audit_cells, fixture_mask, plan_masks

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DATA = ROOT / "public" / "data"


def main() -> int:
    errors = []
    errors.extend(validate_approved_nearby(OUT_DATA))
    warnings = []

    meta = json.loads((OUT_DATA / "scene-metadata.json").read_text(encoding="utf-8"))
    p1961 = json.loads((OUT_DATA / "project1961-architecture.json").read_text(encoding="utf-8"))
    p1960 = json.loads((OUT_DATA / "project1960-architecture.json").read_text(encoding="utf-8"))
    mask = ROOT / "pipeline" / "raw" / "water-mask.tif"
    deck_errors = validate_apartment_views(OUT_DATA, meta, mask, replay=mask.is_file())
    errors.extend(deck_errors)
    if not deck_errors:
        summary = meta["apartment_views"]
        scope = ("replayed original seven and 49 bearings × 45 offshore distances, plus half-degree sensitivity"
                 if mask.is_file() else "WBM absent: checked shipped water profiles only, no water geometry replay")
        print(f"Apartment study v{summary['version']}: {summary['slots']} slots, {summary['gzip_bytes']:,} gzip bytes; "
              f"{scope}; replayed quarter-hour exposure at both solstices with and without pergola beams.")
        cases = summary["bearing_sensitivity"].values()
        deltas = [abs(b-a) for case in cases for a,b in zip(case["one_degree"]["largest_span_deg"],
                  case["half_degree"]["largest_span_deg"]) if a is not None and b is not None]
        print(f"  1 vs 0.5 degrees: {len(cases)} representative slots; largest complete horizontal span change "
              f"{max(deltas):g} degrees." if deltas else "  No complete sensitivity comparison.")
    osm = json.loads((OUT_DATA / "osm-buildings.json").read_text(encoding="utf-8"))
    city = meta["osm_city"]
    binary = (OUT_DATA / "osm-complex.glb").read_bytes()
    gltf = json.loads(binary[20:20+struct.unpack_from("<I", binary, 12)[0]])
    polygons = gltf["scenes"][gltf["scene"]]["extras"]["complex_buildings"]
    buildings = [*osm, *polygons]
    parcel_cells, _ = load_parcels()
    errors.extend(validate_statutory_towers(city,buildings,parcel_cells))
    errors.extend(replay_statutory_matches(ROOT / "pipeline" / "work", buildings, read_evidence()))
    delta = city["statutory_towers"]["sightline_comparison"]
    cohorts = city["top_sightline_blockers_scope"]["cohorts"]
    if (delta["before"] != previous_release()["city_first"] or delta["rays"] != sum(c["rays"] for c in cohorts.values())
            or delta["after"] != {k:c["city_first"] for k,c in cohorts.items()}):
        errors.append("Statutory tower visibility comparison does not reconcile to the reference and full cohort replay")
    errors.extend(validate_building_truth(city, buildings, meta["permit_registry"], read_evidence()))
    errors.extend(validate_blocker_audit(OUT_DATA, meta, {"1960": p1960, "1961": p1961},
                                        osm, ROOT / "pipeline" / "raw" / "water-mask.tif"))
    if (len(osm) != city["box_instances"] or len(polygons) != city["exact_footprints"]
            or len({str(b["osm_id"]) for b in buildings}) != len(buildings)
            or Counter(b["height_source"] for b in buildings) != city["rendered_height_sources"]
            or Counter(b["footprint_source"] for b in buildings) != city["rendered_footprint_sources"]):
        errors.append("Delivered city footprints or height evidence disagree with metadata")
    release = city["overture"]
    if (release["release"] != "2026-11-18.0" or release["bbox_wsen"] != [34.938, 32.733, 34.990, 32.772]
            or not city["rendered_footprint_sources"].get("overture")):
        errors.append("Release does not contain requested Overture ROI and distinct footprints")
    tall = {str(b["osm_id"]) for b in buildings if b.get("h", b.get("height_m")) >= 35}
    if tall != {str(b["osm_id"]) for b in city["tall_height_audit_at_least_35m"]}:
        errors.append("A tall skyline occluder is missing its source audit")
    indexed = {str(b["osm_id"]): b for b in buildings}
    for row in city["tall_height_audit_at_least_35m"]:
        if row["height_source"] == "gba_lod1_ml":
            record = indexed.get(str(row["osm_id"]), {})
            if (not row.get("gba_id") or not isinstance(row.get("gba_var"), (int, float))
                    or not np.isfinite(row["gba_var"]) or row["gba_var"] < 0
                    or record.get("gba") != [row["gba_id"], row["gba_var"]]
                    or abs(row["height_m"] - record.get("h", record.get("height_m", -1))) > .01):
                errors.append(f"Missing or inconsistent ML height/variance evidence: {row['osm_id']}")
    if (sum(bool(b.get("core")) for b in buildings) != city["tower_geometry"]["schematic_cores"]
            or any(b.get("core") and (b["roof_style"] != "flat" or b.get("h", b.get("height_m")) < 18)
                   for b in buildings)):
        errors.append("Schematic rooftop cores do not agree with the released tower inventory")
    city_h = np.array([b.get("h", b.get("height_m")) for b in buildings])
    distribution = city["height_distribution"]["after"]
    if (distribution["n"] != len(city_h)
            or distribution["at_least_m"] != {str(h): int((city_h >= h).sum()) for h in (15, 25, 35)}
            or abs(distribution["median_m"] - float(np.median(city_h))) > .001
            or sum(city["orthophoto_roof_color_counts"].values()) != len(city_h)):
        errors.append("Released heights or roof-classification coverage disagree with displayed metadata")
    study = city["atlas_study"]
    experiment = json.loads(GBA_TOTALS.read_bytes())
    private = OUT_DATA == ROOT / "pipeline" / "work" / "gba-noncommercial" / "viewer" / "data"
    if (study["experiment"] != experiment or study["private_build"] != private
            or experiment["source_sha256"] != LOD1["sha256"] or experiment["geometry_sha256"] != ODBL["sha256"]
            or study["direct_id_check"] != json.loads((FOOTPRINTS.parent.parent / "direct-id-counts.json").read_bytes())
            or (private and not (OUT_DATA.parent / "NONCOMMERCIAL.txt").is_file())
            or sum(b["height_source"] == "gba_lod1_ml" for b in buildings) != (experiment["eligible_ml"] if private else 0)):
        errors.append("GlobalBuildingAtlas research evidence/usage does not match this release profile")
    if private and (distribution != experiment["research_distribution"]
                    or experiment["research_city_first"] != {k: c["city_first"] for k,c in
                                                              city["top_sightline_blockers_scope"]["cohorts"].items()}):
        errors.append("Private research profile differs from the independently rebuilt ML trial")
    if (city["bbox_swne"] != [32.735, 34.946, 32.770, 34.988] or not city["route_4_segments"]
            or not city["green_areas"].get("park") or not city["green_areas"].get("pitch")):
        errors.append("Incomplete city coverage: expanded bbox, Route 4, parks or pitches missing")
    trees = json.loads((OUT_DATA / "carmel-trees.json").read_text(encoding="utf-8"))
    plants = validate_vegetation(trees, OUT_DATA, ROOT / "pipeline" / "work")
    errors.extend(plants["errors"])
    surface = trimesh.load(OUT_DATA / "terrain-site-proposed.glb", force="mesh", process=False).vertices
    xs, ns = np.unique(surface[:, 0]), np.unique(-surface[:, 2])
    heights = np.full((len(ns), len(xs)), np.nan)
    heights[np.searchsorted(ns, -surface[:, 2]), np.searchsorted(xs, surface[:, 0])] = surface[:, 1]

    def ground(x, n):
        # Match the SW-to-NE diagonal of the two rendered triangles, not a bilinear patch.
        col = np.clip(np.searchsorted(xs, x) - 1, 0, len(xs)-2)
        row = np.clip(np.searchsorted(ns, n) - 1, 0, len(ns)-2)
        a = (x-xs[col]) / (xs[col+1]-xs[col])
        b = (n-ns[row]) / (ns[row+1]-ns[row])
        return (heights[row, col]*(1-max(a, b)) + heights[row+1, col+1]*min(a, b)
                + heights[row, col+1]*max(0, a-b) + heights[row+1, col]*max(0, b-a))

    errors.extend(validate_context(OUT_DATA, meta, ground))
    garage_walls = wall_footprint(trimesh.load(OUT_DATA / "retaining-walls.glb", force="mesh", process=False))
    garage_roads, garage_frontage, crossings = plan_masks(audit_cells(ROOT / "pipeline" / "work"))
    garage_fixtures = fixture_mask(OUT_DATA, crossings)
    garage_measures = []
    area_margins = []
    # 1. Validate BOTH Base 2019 (90u) and Sheves +19% (107u) Project 1961 datasets!
    expected_base = {"1": 12, "3": 8, "4": 10, "5": 12, "6": 12, "7": 12, "8": 10, "16": 14}
    expected_sheves = {"1": 14, "3": 10, "4": 12, "5": 14, "6": 14, "7": 14, "8": 12, "16": 17}

    def validate_p1961_variant(tag: str, plots_list: list[dict], expected_map: dict[str, int], expected_total: int):
        found = {}
        apts_total = 0
        sqm_total = 0
        for p in plots_list:
            pid = p["plot"]
            found[pid] = len(p["apartments"])
            apts_total += len(p["apartments"])
            sqm_total += p["statutory"]["total_sqm"]

            statutory_map = expected_base if tag.startswith("1961") else expected_1960_base
            if p["statutory"]["units"] != statutory_map[pid]:
                errors.append(f"[{tag}] Plot {pid}: base statutory rights changed")

            apts = {a["id"]: a for a in p["apartments"]}
            slab_ids = [v["slot_id"] for b in p["buildings"] for v in b["volumes"] if v["kind"] == "unit_slab"]
            if len(apts) != len(p["apartments"]) or Counter(slab_ids) != Counter(apts.keys()):
                errors.append(f"[{tag}] Plot {pid}: a standing position does not map to exactly one physical slab")
            for b in p["buildings"]:
                fixed = garage_fixtures.union(apartment_neighbors(p["buildings"],b)) if len(p["buildings"]) > 1 else garage_fixtures
                issues, measured = check_garage(b, pid, ground, garage_roads, garage_walls,
                                                allowed=garage_frontage[pid],fixtures=fixed)
                errors.extend(f"[{tag}] Plot {pid} bldg {b['code']}: {issue}" for issue in issues)
                if measured:
                    garage_measures.append(measured)
                if b["height_above_datum_m"] > p["statutory"]["max_height_m"] + 0.01:
                    errors.append(
                        f"[{tag}] Plot {pid} bldg {b['code']}: height {b['height_above_datum_m']}m > max {p['statutory']['max_height_m']}m"
                    )
                if b["floors"] > p["statutory"]["max_floors"]:
                    errors.append(f"[{tag}] Plot {pid} bldg {b['code']}: floors {b['floors']} > max {p['statutory']['max_floors']}")

                cx, cn = b["center_local"]
                ang = b["angle_rad"]
                ca, sa = math.cos(ang), math.sin(ang)
                solid_vols = [v for v in b["volumes"] if v["kind"] in ("foundation", "parking", "unit_slab", "core")]
                supports = [part for v in solid_vols for part in physical_parts(v)]
                for vol in solid_vols:
                    if vol["kind"] not in ("unit_slab", "parking"):
                        continue
                    y_need = vol["y0"]
                    if vol["kind"] == "unit_slab":
                        if vol["slot_id"] not in apts:
                            continue  # Reported above as an unmatched slab.
                        apt = apts[vol["slot_id"]]
                        area = (vol["u1"]-vol["u0"]) * (vol["v1"]-vol["v0"])
                        cut = vol.get("garage_recess")
                        if cut:
                            # Count the entire projected recess as lost, even where it only takes headroom.
                            area -= math.prod(max(0, min(vol[k+"1"], cut[k+"1"])-max(vol[k+"0"], cut[k+"0"]))
                                              for k in ("u", "v"))
                        margin = area - float(apt["est_net_sqm_band"].split("–")[0])
                        area_margins.append(margin)
                        if margin < 0:
                            errors.append(f"{apt['id']}: remaining floor footprint below estimated area band by {-margin:.2f} m2")
                        x, y, z = apt["balcony_world_3js"]
                        u = (x-cx)*ca + (-z-cn)*sa
                        v = -(x-cx)*sa + (-z-cn)*ca
                        if not (vol["balcony_u0"] + 0.5 < u < vol["balcony_u1"] - 0.5
                                and vol["v0"] < v < vol["v1"] and abs(y-y_need-1.6) < 0.01
                                and y > ground(x, -z)):
                            errors.append(f"{apt['id']}: balcony eye outside walkable deck or underground")
                        for other in solid_vols:
                            if other is vol:
                                continue
                            if any(all(min(a[k+"1"], o[k+"1"]) > max(a[k+"0"], o[k+"0"]) for k in "uvy")
                                   for a in physical_parts(vol) for o in physical_parts(other)):
                                errors.append(f"{apt['id']}: interior overlaps {other['kind']}")
                            if other["u0"] < u < other["u1"] and other["v0"] < v < other["v1"] and other["y0"] < y < other["y1"]:
                                errors.append(f"{apt['id']}: balcony eye inside {other['kind']}")
                    for part, fu, fv in ((s, u, v) for s in physical_parts(vol)
                                         for u in (0.02, 0.5, 0.98) for v in (0.02, 0.5, 0.98)):
                        y_need = part["y0"]
                        u_chk = part["u0"] + fu*(part["u1"]-part["u0"])
                        v_chk = part["v0"] + fv*(part["v1"]-part["v0"])
                        wx = cx + u_chk * ca - v_chk * sa
                        wn = cn + u_chk * sa + v_chk * ca
                        gz = ground(wx, wn)
                        if y_need <= gz + 0.03:
                            continue
                        intervals = [
                            (sv["y0"], sv["y1"])
                            for sv in supports
                            if sv["u0"] - 0.02 <= u_chk <= sv["u1"] + 0.02 and sv["v0"] - 0.02 <= v_chk <= sv["v1"] + 0.02
                        ]
                        intervals.sort()
                        covered_hi = gz
                        for a, b_hi in intervals:
                            if a <= covered_hi + 0.03:
                                covered_hi = max(covered_hi, b_hi)
                        if covered_hi < y_need - 0.03:
                            errors.append(
                                f"[{tag}] Plot {pid} bldg {b['code']} {vol['kind']} (u={u_chk:.1f}, y0={y_need:.1f}m): "
                                f"FLOATING GAP! Supported only up to {covered_hi:.1f}m (ground={gz:.1f}m)"
                            )
        if found != expected_map:
            errors.append(f"[{tag}] plot/unit mismatch: got {found}, expected {expected_map}")
        if apts_total != expected_total:
            errors.append(f"[{tag}] total slots {apts_total} != {expected_total}")
        return found, apts_total, sqm_total

    found_1961, total_apts, total_1961_sqm = validate_p1961_variant("1961_BASE_2019", p1961["plots"], expected_base, 90)
    _, sheves_apts, _ = validate_p1961_variant("1961_SHEVES_2026", p1961["sheves_scenario"]["plots"], expected_sheves, 107)
    if total_1961_sqm != 24960:
        errors.append(f"Total Project 1961 statutory sqm: {total_1961_sqm} != 24960")

    # 2. Validate BOTH Base 2019 (160u / 8fl) and Certified SI 5281 (190u / 9fl) Project 1960 interactive datasets!
    expected_1960_base = {str(n): (32 if n == 33 else 16) for n in range(29, 38)}
    expected_1960_si = {str(n): (38 if n == 33 else 19) for n in range(29, 38)}
    found_1960, base_1960_apts, total_1960_sqm = validate_p1961_variant("1960_BASE_2019", p1960["plots"], expected_1960_base, 160)
    _, si_1960_apts, _ = validate_p1961_variant("1960_SI5281_2026", p1960["sheves_scenario"]["plots"], expected_1960_si, 190)
    if total_1960_sqm != 45550:
        errors.append(f"Total Project 1960 statutory sqm: {total_1960_sqm} != 45550")
    for p in p1960["sheves_scenario"]["plots"]:
        for b in p["buildings"]:
            if b["floors"] != 9:
                errors.append(f"[1960_SI5281] Plot {p['plot']} bldg {b['code']}: floors={b['floors']} != certified 9")

    p1960_plots = {c["plot"]: c["units"] for c in meta["context_buildings"] if c["group"] == "lottery_1960"}
    if p1960_plots != expected_1960_base:
        errors.append(f"Project 1960 metadata summary mismatch: got {p1960_plots}, expected {expected_1960_base}")

    # 3. Validate georeferencing residuals (< 1.0 m)
    for sheet_key in ("sheet_1", "sheet_2"):
        s = meta["georeferencing"][sheet_key]
        if s["rms_e_m"] > 1.0 or s["rms_n_m"] > 1.0:
            errors.append(f"Georef {sheet_key} RMS too high: E={s['rms_e_m']}m, N={s['rms_n_m']}m")

    # 4. Validate coastline elevation sanity
    terrain_checks = validate_terrain(OUT_DATA, ROOT / "pipeline" / "work")
    print_terrain_report(terrain_checks)
    errors.extend(terrain_checks["errors"])
    errors.extend(validate_crest(OUT_DATA, meta, ROOT / "pipeline" / "work"))
    errors.extend(validate_elevation(OUT_DATA, meta["terrain"], ROOT / "pipeline" / "work"))
    if terrain_checks.get("marine"):
        print("Mediterranean seabed and shoreline:", terrain_checks["marine"])

    # Validate what ships, not just the intermediate elevation metadata.
    crowns = meta["terrain"]["proposed_stats"]["section_road_crowns"]
    if not np.isfinite(heights).all() or len(crowns) != 7:
        errors.append("Incomplete site elevation grid or section road controls")
    for c in crowns:
        residual = ground(c["x"], c["n"]) - c["elevation_m"]
        if abs(residual) > 0.06:
            errors.append(f"Road {c['cell']} section {c['section']}: crown residual {residual:.2f} m")
    islands = trimesh.load(OUT_DATA / "roundabouts.glb", force="mesh", process=False).split(only_watertight=False)
    if len(islands) != 8:
        errors.append("Expected four curbs and four planted island tops")
    for part in islands:
        dx, dy, dz = part.extents
        x, _, z = part.bounds.mean(axis=0)
        clearance = part.bounds[1, 1] - ground(x, -z)
        if not (dy < 0.3 and abs(dx-dz) < 0.05 and dx > 8 and 0.12 < clearance < 0.28):
            errors.append(f"Island ({x:.1f}, {-z:.1f}): wrong orientation or road clearance")

    # Inspect the exported texture as well as the GLB: a connected GIS polygon
    # alone cannot catch a stripe painted across a junction at a parcel seam.
    x0, n0, x1, n1 = meta["terrain"]["site_bounds_local"]
    # Compare independently decoded WebPs at the physical mesh boundary.
    # Permit loss from WebP compression and bilinear resampling, not a palette step.
    base = np.asarray(Image.open(OUT_DATA / "ground-existing.webp").convert("RGB"), dtype=np.int16)
    regional_rgb = Image.open(OUT_DATA / "terrain-regional.webp").convert("RGB")
    rx0, rn0, rx1, rn1 = meta["terrain"]["regional_bounds_local"]
    w, h = base.shape[1], base.shape[0]
    px = np.concatenate([np.arange(w), np.arange(w), np.zeros(h), np.full(h, w-1)]).astype(int)
    py = np.concatenate([np.zeros(w), np.full(w, h-1), np.arange(h), np.arange(h)]).astype(int)
    sx = (x0 + px*(x1-x0)/(w-1) - rx0)/(rx1-rx0)*(regional_rgb.width-1)
    sy = (rn1 - n1 + py*(n1-n0)/(h-1))/(rn1-rn0)*(regional_rgb.height-1)
    rgb = np.asarray(regional_rgb, dtype=np.float32)
    compare = np.stack([map_coordinates(rgb[:, :, ch], [sy, sx], order=1) for ch in range(3)], axis=-1)
    seam_error = float(np.mean(np.abs(base[py, px] - compare)))
    if seam_error > 4:
        errors.append(f"Site/regional ground boundary mean channel error {seam_error:.2f} > 4/255")
    bearings = APPROACH_BEARINGS
    overlay = Image.open(OUT_DATA / "roads-overlay.webp")
    descriptor = meta["terrain"]["roads_overlay"]
    ox0, on0, ox1, on1 = descriptor["bounds_local"]
    if overlay.mode != "RGBA" or list(overlay.size) != descriptor["size_px"]:
        errors.append("Road overlay must preserve alpha and registered pixel dimensions")
    if not np.allclose([(ox1-ox0)/overlay.width, (on1-on0)/overlay.height], 0.3):
        errors.append("Road overlay pixel size is not 0.30 m in both axes")
    rgba = np.asarray(overlay.convert("RGBA"))
    if not 0.03 < np.mean(rgba[:, :, 3] != 0) < 0.2:
        errors.append("Aerial overlay missing paving or covers surrounding ground")
    plan_path = ROOT / "pipeline" / "work" / "plan-cells-local.json"
    if plan_path.exists():
        cells = json.loads(plan_path.read_text(encoding="utf-8"))["cells"]
        corridor, _, _ = road_surfaces([shape(c["geometry_local"]) for c in cells if c["group"] == "road"])
        allowed = unary_union([corridor, *(shape(c["geometry_local"]) for c in cells if c["group"] == "parking")])
        row, col = np.where(rgba[:, :, 3] != 0)
        if not contains_xy(allowed.buffer(.4), ox0+(col+.5)*.3, on1-(row+.5)*.3).all():
            errors.append("Aerial road paint outside proposed streets and parking (including antialiased edge)")
    stations = [(x+(r+9)*np.cos(np.radians(d)), n+(r+9)*np.sin(np.radians(d)), d)
                for i, ((x, n, r, _), dirs) in enumerate(zip(ROUNDABOUTS_LOCAL, bearings))
                for d in dirs if (i, d) != (3, 260)]
    stations += [(-47, 133, 103), (23, -72, 87)]
    def check_crossings(pixels, bounds, label):
        xmin, nmin, xmax, nmax = bounds
        h, w = pixels.shape[:2]
        for x, n, deg in stations:
            s = np.arange(-12, 12, 0.1)
            a = np.radians(deg)
            col = ((x-s*np.sin(a)-xmin)/(xmax-xmin)*w).astype(int)
            row = ((nmax-n-s*np.cos(a))/(nmax-nmin)*h).astype(int)
            sample = pixels[row, col, :3]
            white = sample.min(axis=1) > 160
            bars = (white[1:] & ~white[:-1]).sum()
            if bars < 5:
                errors.append(f"{label}: no readable zebra crossing near ({x:.0f},{n:.0f})")
    check_crossings(rgba, descriptor["bounds_local"], "aerial overlay")
    for filename in ("ground-proposed.webp", "terrain-site-proposed.webp"):
        pixels = np.asarray(Image.open(OUT_DATA / filename).convert("RGB"), dtype=float)
        check_crossings(pixels, meta["terrain"]["site_bounds_local"], filename)
        def paved(x, n):
            rgb = pixels[np.rint((n1-n)/(n1-n0)*(pixels.shape[0]-1)).astype(int),
                         np.rint((x-x0)/(x1-x0)*(pixels.shape[1]-1)).astype(int)]
            return (rgb.max(axis=-1) < 112) & (np.ptp(rgb, axis=-1) < 20)
        for (x, n, outer, island), approaches in zip(ROUNDABOUTS_LOCAL, bearings):
            middle = (island + CURB + outer)/2
            a = np.radians(np.arange(360))
            if not paved(x+middle*np.cos(a), n+middle*np.sin(a)).all():
                errors.append(f"{filename}: asphalt broken around island {x, n}")
            for a in np.radians(approaches):
                radius = np.linspace(middle, outer+4, 25)
                if not paved(x+radius*np.cos(a), n+radius*np.sin(a)).all():
                    errors.append(f"{filename}: disconnected approach at {x, n}")
        if paved(-4.6 + 20, -417.6):
            errors.append(f"{filename}: south roundabout has an unmapped east asphalt spur")

    # 5. Audit the entire data tree, including all tile textures.
    nearby = validate_wayfinding(OUT_DATA, meta)
    errors.extend(nearby["errors"])
    print("Nearby wayfinding:", {k: v for k, v in nearby.items() if k != "errors"})
    infra = validate_infrastructure(OUT_DATA, ROOT / "pipeline" / "work")
    errors.extend(infra["errors"])
    print("Proposed infrastructure:", {k: v for k, v in infra.items() if k != "errors"})
    total_raw_kb = 0.0
    total_gz_kb = 0.0
    print("=== PUBLIC/DATA ASSET BUDGET AUDIT ===")
    for p in sorted(OUT_DATA.rglob("*")):
        if not p.is_file():
            continue
        raw_bytes = p.read_bytes()
        gz_bytes = gzip.compress(raw_bytes, compresslevel=6)
        rkb = len(raw_bytes) / 1024
        gkb = len(gz_bytes) / 1024
        total_raw_kb += rkb
        total_gz_kb += gkb
        print(f"  {p.name:<34} raw={rkb:7.1f} KB   gzip={gkb:7.1f} KB")
    print(f"  {'TOTAL':<34} raw={total_raw_kb:7.1f} KB   gzip={total_gz_kb:7.1f} KB")

    reference_dir = OUT_DATA.parent / "photo-references"
    references = [reference_dir/name for name in ("choresh-2.webp", "nahal-galim.webp", "CREDITS.txt")]
    if not all(p.is_file() for p in references):
        errors.append("Missing offline reference photo or license credits")
    reference_bytes = sum(len(gzip.compress(p.read_bytes(), compresslevel=6))
                          for p in reference_dir.rglob("*") if p.is_file())
    other_bytes = sum(len(gzip.compress(p.read_bytes(), compresslevel=6))
                      for p in OUT_DATA.parent.rglob("*") if p.is_file()
                      and OUT_DATA not in p.parents and reference_dir not in p.parents)
    combined_bytes = round(total_gz_kb * 1024) + reference_bytes + other_bytes
    print(f"  Optional photographic references: {reference_bytes:,} gzip bytes; other public files: {other_bytes:,}; "
          f"all delivered assets: {combined_bytes:,} bytes")
    if combined_bytes > 5_200_000:
        errors.append(f"Combined scene and reference payload ({combined_bytes:,} gzip bytes) exceeds 5.2 MB target")

    print("\n=== VALIDATION SUMMARY ===")
    print(f"  Project 1961: {len(found_1961)} plots, Base={total_apts}u / Sheves+19%={sheves_apts}u, {total_1961_sqm:,} m2 statutory rights")
    print(f"  Project 1960: {len(found_1960)} plots, Base={base_1960_apts}u (8fl) / SI 5281={si_1960_apts}u (9fl), {total_1960_sqm:,} m2 statutory rights")
    slots = total_apts + sheves_apts + base_1960_apts + si_1960_apts
    print(f"  Apartment grounding: {slots} standing positions and at least {9*slots} slab support probes across all variants")
    if area_margins:
        print(f"  Apartment area: {len(area_margins)} physical floor footprints; minimum margin above band floor {min(area_margins):.2f} m2")
    if len(garage_measures) != 38:
        errors.append(f"Expected 38 measured garages across four variants, got {len(garage_measures)}")
    if garage_measures:
        centers, edges, extents, terminals = zip(*garage_measures)
        print(f"  Garage thresholds: {len(centers)}; max center {max(centers):.3f} m / edge {max(edges):.3f} m; "
              f"max terminal paving {max(terminals):.3f} m ({5*len(terminals)} probes); "
              f"illustrative approaches {dict(Counter(extents))}")
    print(f"  Context: {len(buildings)} mapped buildings ({len(polygons)} polygon footprints); vegetation {plants['by_species']}")
    print(f"  Crown-clearance violations: {plants['violations']} (full source masks: {plants['full_source_masks']})")
    print(f"  Georef RMS: sheet1=({meta['georeferencing']['sheet_1']['rms_e_m']}m, {meta['georeferencing']['sheet_1']['rms_n_m']}m), "
          f"sheet2=({meta['georeferencing']['sheet_2']['rms_e_m']}m, {meta['georeferencing']['sheet_2']['rms_n_m']}m)")
    print(f"  Roads: {len(crowns)} section controls, {len(islands)//2} rings, {sum(map(len, bearings))} approaches; ground seam MAE {seam_error:.2f}/255")
    print(f"  Aerial overlay: {len(stations)} readable zebra crossings at {descriptor['pixel_size_m']:.2f} m/px")

    for w in warnings:
        print(f"  WARN: {w}")
    if errors:
        for e in errors:
            print(f"  ERROR: {e}")
        return 1

    print("  ALL CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-gba", action="store_true", help="validate the isolated local research viewer, not public/data")
    if parser.parse_args().private_gba:
        OUT_DATA = ROOT / "pipeline" / "work" / "gba-noncommercial" / "viewer" / "data"
    sys.exit(main())
