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
from scipy.interpolate import RegularGridInterpolator

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / "pipeline" / "work"
OUT_DATA = ROOT / "public" / "data"


def main() -> int:
    errors = []
    warnings = []

    meta = json.loads((OUT_DATA / "scene-metadata.json").read_text(encoding="utf-8"))
    p1961 = json.loads((OUT_DATA / "project1961-architecture.json").read_text(encoding="utf-8"))
    osm = json.loads((OUT_DATA / "osm-buildings.json").read_text(encoding="utf-8"))
    trees = json.loads((OUT_DATA / "carmel-trees.json").read_text(encoding="utf-8"))
    grids = dict(np.load(WORK / "terrain-grids.npz"))

    itp_prop = RegularGridInterpolator(
        (grids["ns_site"], grids["xs_site"]), grids["z_site_proposed"], bounds_error=False, fill_value=None
    )

    # 1. Validate Project 1961 statutory membership, unit counts, heights, and floors
    expected_1961 = {"1": 12, "3": 8, "4": 10, "5": 12, "6": 12, "7": 12, "8": 10, "16": 14}
    found_1961 = {}
    total_apts = 0
    total_1961_sqm = 0

    for p in p1961["plots"]:
        pid = p["plot"]
        found_1961[pid] = p["statutory"]["units"]
        total_apts += len(p["apartments"])
        total_1961_sqm += p["statutory"]["total_sqm"]

        if len(p["apartments"]) != p["statutory"]["units"]:
            errors.append(f"Plot {pid}: apartment slots ({len(p['apartments'])}) != statutory units ({p['statutory']['units']})")

        for b in p["buildings"]:
            if b["height_above_datum_m"] > p["statutory"]["max_height_m"] + 0.01:
                errors.append(
                    f"Plot {pid} bldg {b['code']}: height {b['height_above_datum_m']}m exceeds max {p['statutory']['max_height_m']}m"
                )
            if b["floors"] > p["statutory"]["max_floors"]:
                errors.append(f"Plot {pid} bldg {b['code']}: floors {b['floors']} > max {p['statutory']['max_floors']}")

            # Check foundation anchoring against proposed terrain at all 4 corners (zero floating!)
            cx, cn = b["center_local"]
            ang = b["angle_rad"]
            ca, sa = math.cos(ang), math.sin(ang)
            fnd = next((v for v in b["volumes"] if v["kind"] == "foundation"), None)
            if fnd is None:
                errors.append(f"Plot {pid} bldg {b['code']}: missing foundation volume")
            else:
                for u in (fnd["u0"], fnd["u1"]):
                    for v in (fnd["v0"], fnd["v1"]):
                        wx = cx + u * ca - v * sa
                        wn = cn + u * sa + v * ca
                        gz = float(itp_prop([[wn, wx]])[0])
                        if fnd["y0"] > gz - 0.5:
                            errors.append(
                                f"Plot {pid} bldg {b['code']}: foundation bottom {fnd['y0']}m above terrain {gz:.2f}m at ({wx:.1f},{wn:.1f})"
                            )

    if found_1961 != expected_1961:
        errors.append(f"Project 1961 plot/unit mismatch: got {found_1961}, expected {expected_1961}")
    if total_apts != 90:
        errors.append(f"Total Project 1961 apartment slots: {total_apts} != 90")
    if total_1961_sqm != 24960:
        errors.append(f"Total Project 1961 statutory sqm: {total_1961_sqm} != 24960")

    # 2. Validate Project 1960 context
    p1960_plots = {c["plot"]: c["units"] for c in meta["context_buildings"] if c["group"] == "lottery_1960"}
    expected_1960 = {str(n): (32 if n == 33 else 16) for n in range(29, 38)}
    if p1960_plots != expected_1960:
        errors.append(f"Project 1960 context mismatch: got {p1960_plots}, expected {expected_1960}")

    # 3. Validate georeferencing residuals (< 1.0 m)
    for sheet_key in ("sheet_1", "sheet_2"):
        s = meta["georeferencing"][sheet_key]
        if s["rms_e_m"] > 1.0 or s["rms_n_m"] > 1.0:
            errors.append(f"Georef {sheet_key} RMS too high: E={s['rms_e_m']}m, N={s['rms_n_m']}m")

    # 4. Validate coastline elevation sanity
    west_sea_z = float(grids["z_reg"][:, 0].mean())
    if west_sea_z > 0.5:
        errors.append(f"Western regional edge should reach sea level (~0m), got {west_sea_z:.2f}m")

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
    print(f"  Project 1961: {len(found_1961)} plots, {total_apts} apartment slots, {total_1961_sqm:,} m2 statutory rights")
    print(f"  Project 1960: {len(p1960_plots)} plots, {sum(p1960_plots.values())} units")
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
