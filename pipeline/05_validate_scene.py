"""
Stage 5: Automated geospatial, architectural, statutory, and mobile-budget validation
of all compiled 3D assets in public/data/.
"""
from __future__ import annotations

import gzip
import json
import math
import pathlib
import sys

import numpy as np
import trimesh

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DATA = ROOT / "public" / "data"


def main() -> int:
    errors = []
    warnings = []

    meta = json.loads((OUT_DATA / "scene-metadata.json").read_text(encoding="utf-8"))
    p1961 = json.loads((OUT_DATA / "project1961-architecture.json").read_text(encoding="utf-8"))
    p1960 = json.loads((OUT_DATA / "project1960-architecture.json").read_text(encoding="utf-8"))
    osm = json.loads((OUT_DATA / "osm-buildings.json").read_text(encoding="utf-8"))
    trees = json.loads((OUT_DATA / "carmel-trees.json").read_text(encoding="utf-8"))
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

            for b in p["buildings"]:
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
                apts = {a["id"]: a for a in p["apartments"]}
                for vol in solid_vols:
                    if vol["kind"] not in ("unit_slab", "parking"):
                        continue
                    y_need = vol["y0"]
                    if vol["kind"] == "unit_slab":
                        apt = apts[vol["slot_id"]]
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
                            if all(min(vol[k+"1"], other[k+"1"]) > max(vol[k+"0"], other[k+"0"]) for k in "uvy"):
                                errors.append(f"{apt['id']}: interior overlaps {other['kind']}")
                            if other["u0"] < u < other["u1"] and other["v0"] < v < other["v1"] and other["y0"] < y < other["y1"]:
                                errors.append(f"{apt['id']}: balcony eye inside {other['kind']}")
                    for fu, fv in ((u, v) for u in (0.02, 0.5, 0.98) for v in (0.02, 0.5, 0.98)):
                        u_chk = vol["u0"] + fu*(vol["u1"]-vol["u0"])
                        v_chk = vol["v0"] + fv*(vol["v1"]-vol["v0"])
                        wx = cx + u_chk * ca - v_chk * sa
                        wn = cn + u_chk * sa + v_chk * ca
                        gz = ground(wx, wn)
                        if y_need <= gz + 0.03:
                            continue
                        intervals = [
                            (sv["y0"], sv["y1"])
                            for sv in solid_vols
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
    regional = trimesh.load(OUT_DATA / "terrain-regional.glb", force="mesh", process=False).vertices
    west_sea_z = float(regional[regional[:, 0] == regional[:, 0].min(), 1].mean())
    if west_sea_z > 0.5:
        errors.append(f"Western regional edge should reach sea level (~0m), got {west_sea_z:.2f}m")

    # Validate what ships, not just the intermediate elevation metadata.
    crowns = meta["terrain"]["proposed_stats"]["section_road_crowns"]
    if not np.isfinite(heights).all() or len(crowns) != 7:
        errors.append("Incomplete site elevation grid or section road controls")
    for c in crowns:
        residual = ground(c["x"], c["n"]) - c["elevation_m"]
        if abs(residual) > 0.1:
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

    # 5. Audit public/data/ payload sizes (raw & gzipped for GitHub Pages)
    total_raw_kb = 0.0
    total_gz_kb = 0.0
    print("=== PUBLIC/DATA ASSET BUDGET AUDIT ===")
    for p in sorted(OUT_DATA.iterdir()):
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

    if total_gz_kb > 4500:
        warnings.append(f"Gzipped asset payload ({total_gz_kb:.0f} KB) exceeds 4.5 MB mobile target")

    print("\n=== VALIDATION SUMMARY ===")
    print(f"  Project 1961: {len(found_1961)} plots, Base={total_apts}u / Sheves+19%={sheves_apts}u, {total_1961_sqm:,} m2 statutory rights")
    print(f"  Project 1960: {len(found_1960)} plots, Base={base_1960_apts}u (8fl) / SI 5281={si_1960_apts}u (9fl), {total_1960_sqm:,} m2 statutory rights")
    print(f"  Context: {len(osm)} existing Tirat Carmel OSM buildings, {len(trees)} Carmel trees")
    print(f"  Georef RMS: sheet1=({meta['georeferencing']['sheet_1']['rms_e_m']}m, {meta['georeferencing']['sheet_1']['rms_n_m']}m), "
          f"sheet2=({meta['georeferencing']['sheet_2']['rms_e_m']}m, {meta['georeferencing']['sheet_2']['rms_n_m']}m)")
    print(f"  West horizon elevation: {west_sea_z:.2f} m (Mediterranean Sea)")

    for w in warnings:
        print(f"  WARN: {w}")
    if errors:
        for e in errors:
            print(f"  ERROR: {e}")
        return 1

    print("  ALL CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
