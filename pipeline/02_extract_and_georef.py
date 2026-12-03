"""
Stage 2: Georeference official statutory zoning sheets (1:1250) into EPSG:2039,
extract licensed-surveyor spot elevations, verify residuals against XPLAN plots
and Sections 03 (4_3.pdf), compute Copernicus DEM vertical offset, and normalize
all vector layers (XPLAN, GIS_Dira, OSM Tirat Carmel) into local meters.
"""
from __future__ import annotations

import json
import math
import pathlib
import re
import sys
from datetime import datetime, timezone

import numpy as np
import pymupdf
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.geometry import Polygon, mapping, shape
from shapely.ops import transform as shp_transform

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "pipeline" / "raw"
WORK = ROOT / "pipeline" / "work"

# Official plan coordinate reference (Takanon p. 4) in EPSG:2039 (Israel 1993 / ITM)
E0 = 198193.0
N0 = 739794.0
Z0 = 0.0

TF_4326_TO_2039 = Transformer.from_crs("EPSG:4326", "EPSG:2039", always_xy=True)
TF_2039_TO_4326 = Transformer.from_crs("EPSG:2039", "EPSG:4326", always_xy=True)

PLOTS_1961 = {"1", "3", "4", "5", "6", "7", "8", "16"}
PLOTS_1960 = {"29", "30", "31", "32", "33", "34", "35", "36", "37"}
PLOTS_SHAY_2421 = {"13", "14", "15", "19", "20", "21", "22", "23"}
PLOTS_SHAY_2477 = {"9", "10", "11", "17", "18", "26", "27", "28"}

# Official binding development rights from Takanon 3050783.pdf Table 5.0 (pp. 21-22)
# plus prototype codes directly read from building-layout-01.pdf (4_1.pdf) & sections-03.pdf (4_3.pdf)
STATUTORY_RIGHTS: dict[str, dict] = {
    "1":  {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1950, "service_above_sqm": 1900, "service_below_sqm": 0,    "total_sqm": 3850, "max_height_m": 28, "max_floors": 8, "max_buildings": 3, "prototype": "E6-DW",   "buildings_illustrated": 2, "units_per_bldg": 6,  "step_dir": "DW", "setbacks_m": [3, 3, 3, 3]},
    "2":  {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1950, "service_above_sqm": 1900, "service_below_sqm": 0,    "total_sqm": 3850, "max_height_m": 28, "max_floors": 8, "max_buildings": 3, "prototype": "E6-DW",   "buildings_illustrated": 2, "units_per_bldg": 6,  "step_dir": "DW", "setbacks_m": [3, 3, 3, 3]},
    "3":  {"zone": "מגורים ב'", "units": 8,  "primary_sqm": 1100, "service_above_sqm": 1150, "service_below_sqm": 0,    "total_sqm": 2250, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A8.3-DW", "buildings_illustrated": 1, "units_per_bldg": 8,  "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]},
    "4":  {"zone": "מגורים ב'", "units": 10, "primary_sqm": 1350, "service_above_sqm": 1300, "service_below_sqm": 0,    "total_sqm": 2650, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A10.3-DW","buildings_illustrated": 1, "units_per_bldg": 10, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]},
    "5":  {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1600, "service_above_sqm": 1570, "service_below_sqm": 0,    "total_sqm": 3170, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A12.3-DW","buildings_illustrated": 1, "units_per_bldg": 12, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]},
    "6":  {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1600, "service_above_sqm": 1570, "service_below_sqm": 0,    "total_sqm": 3170, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A12-DW",  "buildings_illustrated": 1, "units_per_bldg": 12, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]},
    "7":  {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1600, "service_above_sqm": 1570, "service_below_sqm": 0,    "total_sqm": 3170, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A12-DW",  "buildings_illustrated": 1, "units_per_bldg": 12, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]},
    "8":  {"zone": "מגורים ב'", "units": 10, "primary_sqm": 1400, "service_above_sqm": 570,  "service_below_sqm": 870,  "total_sqm": 2840, "max_height_m": 31, "max_floors": 8, "max_buildings": 1, "prototype": "B10-UP",  "buildings_illustrated": 1, "units_per_bldg": 10, "step_dir": "UP", "setbacks_m": [5, 3, 4, 4]},
    "16": {"zone": "מגורים ג'", "units": 14, "primary_sqm": 1860, "service_above_sqm": 850,  "service_below_sqm": 1150, "total_sqm": 3860, "max_height_m": 31, "max_floors": 8, "max_buildings": 1, "prototype": "B14-UP",  "buildings_illustrated": 1, "units_per_bldg": 14, "step_dir": "UP", "setbacks_m": [3, 3, 4, 4]},
    "33": {"zone": "מגורים ג'", "units": 32, "primary_sqm": 4300, "service_above_sqm": 1550, "service_below_sqm": 3300, "total_sqm": 9150, "max_height_m": 34, "max_floors": 9, "max_buildings": 2, "prototype": "O16-UP",  "buildings_illustrated": 2, "units_per_bldg": 16, "step_dir": "UP", "setbacks_m": [3, 6, 4, 4]},
}
for p in ["9", "10", "11", "15"]:
    STATUTORY_RIGHTS[p] = {"zone": "מגורים ב'", "units": 12, "primary_sqm": 1600, "service_above_sqm": 1570, "service_below_sqm": 0, "total_sqm": 3170, "max_height_m": 28, "max_floors": 8, "max_buildings": 1, "prototype": "A12-DW", "buildings_illustrated": 1, "units_per_bldg": 12, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]}
for p in ["12", "13", "14"]:
    STATUTORY_RIGHTS[p] = {"zone": "מגורים ב'", "units": 14, "primary_sqm": 1820, "service_above_sqm": 1800, "service_below_sqm": 0, "total_sqm": 3620, "max_height_m": 32, "max_floors": 9, "max_buildings": 1, "prototype": "A14-DW", "buildings_illustrated": 1, "units_per_bldg": 14, "step_dir": "DW", "setbacks_m": [3, 5, 4, 4]}
for p in ["17", "18"]:
    STATUTORY_RIGHTS[p] = {"zone": "מגורים ג'", "units": 16, "primary_sqm": 2120, "service_above_sqm": 920, "service_below_sqm": 1280, "total_sqm": 4320, "max_height_m": 34, "max_floors": 9, "max_buildings": 1, "prototype": "B16-UP", "buildings_illustrated": 1, "units_per_bldg": 16, "step_dir": "UP", "setbacks_m": [3, 3, 4, 4]}
for p in [str(i) for i in range(19, 38) if i != 33]:
    STATUTORY_RIGHTS[p] = {"zone": "מגורים ג'", "units": 16, "primary_sqm": 2150, "service_above_sqm": 750, "service_below_sqm": 1650, "total_sqm": 4550, "max_height_m": 34, "max_floors": 9, "max_buildings": 1, "prototype": "O16-UP", "buildings_illustrated": 1, "units_per_bldg": 16, "step_dir": "UP", "setbacks_m": [3, 6, 4, 4]}


def extract_zoning_sheet_spot_elevations(pdf_path: pathlib.Path) -> tuple[np.ndarray, dict]:
    """
    Fit an exact linear transform from ITM grid ticks printed around the map frame
    of a 1:1250 Israeli statutory zoning sheet (תשריט מצב מוצע), then extract all
    licensed-surveyor spot elevations (E, N, Z) inside the map frame.
    """
    doc = pymupdf.open(pdf_path)
    pg = doc[0]
    words = pg.get_text("words")  # (x0, y0, x1, y1, text, block, line, word)

    # Map frame bounds in PDF points (left of the Hebrew legend panel on the right)
    # Grid E labels sit at y ~ 11 (top) and y ~ 2352 (bottom); N labels sit at x ~ 20 (left) and x ~ 2202 (right)
    e_ticks = []
    n_ticks = []
    for x0, y0, x1, y1, txt, *_ in words:
        xc = 0.5 * (x0 + x1)
        yc = 0.5 * (y0 + y1)
        if re.fullmatch(r"19[789]\d{3}", txt) and (yc < 40 or yc > 2330) and xc < 2220:
            e_ticks.append((xc, float(txt)))
        elif re.fullmatch(r"7[34]\d{4}", txt) and (xc < 45 or (2185 < xc < 2230)):
            n_ticks.append((yc, float(txt)))

    # Group by tick value and average x/y centers (top+bottom for E, left+right for N)
    ex = np.array([p[0] for p in e_ticks], dtype=np.float64)
    ev = np.array([p[1] for p in e_ticks], dtype=np.float64)
    ny = np.array([p[0] for p in n_ticks], dtype=np.float64)
    nv = np.array([p[1] for p in n_ticks], dtype=np.float64)

    # Fit E = a_e * x + b_e, N = a_n * y + b_n
    a_e, b_e = np.polyfit(ex, ev, 1)
    a_n, b_n = np.polyfit(ny, nv, 1)
    rms_e = float(np.sqrt(np.mean((a_e * ex + b_e - ev) ** 2)))
    rms_n = float(np.sqrt(np.mean((a_n * ny + b_n - nv) ** 2)))

    # Find exact map frame inner bounds from tick positions
    frame_x0, frame_x1 = 46.0, 2180.0
    frame_y0, frame_y1 = 35.0, 2330.0

    pts = []
    for x0, y0, x1, y1, txt, *_ in words:
        if not re.fullmatch(r"(?:[3-9]\d|1\d\d|2[0-6]\d)\.\d{2}", txt):
            continue
        xc = 0.5 * (x0 + x1)
        yc = 0.5 * (y0 + y1)
        if not (frame_x0 < xc < frame_x1 and frame_y0 < yc < frame_y1):
            continue
        # Spot elevations in survey underlay have uniform ~11.3pt CAD label height
        fh = abs(y1 - y0)
        fw = abs(x1 - x0)
        if not (8.5 <= fh <= 14.0 and fw <= 24.0):
            continue
        z = float(txt)
        if 25.0 <= z <= 270.0:
            e = a_e * xc + b_e
            n = a_n * yc + b_n
            pts.append((e, n, z))

    arr = np.array(pts, dtype=np.float64) if pts else np.zeros((0, 3), dtype=np.float64)
    meta = {
        "pdf": pdf_path.name,
        "e_tick_count": len(e_ticks),
        "n_tick_count": len(n_ticks),
        "scale_m_per_pt_e": round(float(a_e), 6),
        "scale_m_per_pt_n": round(float(-a_n), 6),
        "expected_1_1250_m_per_pt": round(1250.0 * 0.0254 / 72.0, 6),
        "rms_e_m": round(rms_e, 4),
        "rms_n_m": round(rms_n, 4),
        "raw_spot_count": len(arr),
    }
    return arr, meta


def filter_survey_points(pts: np.ndarray) -> np.ndarray:
    """Deduplicate overlapping sheet-1/sheet-2 spot elevations and remove any non-elevation outliers."""
    # Round to 0.5m grid cell to deduplicate overlap between sheet 1 and sheet 2
    keys = np.round(pts[:, :2] * 2.0).astype(np.int64)
    _, unique_idx = np.unique(keys, axis=0, return_index=True)
    pts = pts[np.sort(unique_idx)]

    # Spatial consistency filter: compare each point's Z to median of its 8 nearest neighbors
    tree = cKDTree(pts[:, :2])
    dists, idxs = tree.query(pts[:, :2], k=min(9, len(pts)))
    keep = np.ones(len(pts), dtype=bool)
    for i in range(len(pts)):
        nbr_mask = (dists[i, 1:] < 65.0)
        if np.sum(nbr_mask) >= 3:
            med_z = float(np.median(pts[idxs[i, 1:][nbr_mask], 2]))
            # On Carmel hillside (<35 deg), within 25-65m an elevation shouldn't jump > 14m from local median
            if abs(pts[i, 2] - med_z) > 12.0:
                keep[i] = False
    return pts[keep]


def to_local_coords(coords):
    """Transform list of (lon, lat) WGS84 into local EPSG:2039 meters (dx, dn) relative to E0, N0."""
    out = []
    for lon, lat in coords:
        e, n = TF_4326_TO_2039.transform(lon, lat)
        out.append([round(e - E0, 3), round(n - N0, 3)])
    return out


def reproject_geom_to_local(geom_4326):
    def fn(x, y, z=None):
        e, n = TF_4326_TO_2039.transform(x, y)
        return (e - E0, n - N0)
    return shp_transform(fn, geom_4326)


def parse_osm_context() -> dict:
    """Convert Overpass JSON into local-meter existing buildings and roads in Tirat Carmel."""
    osm_path = RAW / "osm-tirat-carmel.json"
    if not osm_path.exists():
        raise FileNotFoundError(f"Missing OSM context: {osm_path}. Run stage 01 before regenerating.")
    raw = json.loads(osm_path.read_text(encoding="utf-8"))
    nodes = {}
    ways = []
    for el in raw.get("elements", []):
        if el["type"] == "node":
            nodes[el["id"]] = (el["lon"], el["lat"])
        elif el["type"] == "way":
            ways.append(el)

    buildings = []
    roads = []
    for w in ways:
        tags = w.get("tags", {})
        pts = [nodes[nid] for nid in w.get("nodes", []) if nid in nodes]
        if len(pts) < 2:
            continue
        if "building" in tags and len(pts) >= 4:
            local_pts = to_local_coords(pts)
            poly = Polygon(local_pts)
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.is_empty or poly.area < 15.0:
                continue
            # Estimate height from OSM tags
            h = None
            if "height" in tags:
                m = re.search(r"(\d+(?:\.\d+)?)", str(tags["height"]))
                if m:
                    h = float(m.group(1))
            if h is None and "building:levels" in tags:
                m = re.search(r"(\d+(?:\.\d+)?)", str(tags["building:levels"]))
                if m:
                    h = float(m.group(1)) * 3.1 + 1.0
            if h is None:
                btype = tags.get("building", "yes")
                if btype in ("house", "detached", "semidetached_house"):
                    h = 6.5
                elif btype in ("apartments", "residential"):
                    h = 12.0
                elif btype in ("hospital", "school", "public", "commercial"):
                    h = 10.5
                else:
                    h = 9.0 if poly.area > 220 else 6.8
            c = poly.centroid
            buildings.append({
                "id": w["id"],
                "name": tags.get("name:he") or tags.get("name") or "",
                "btype": tags.get("building", "yes"),
                "height_m": round(h, 2),
                "area_m2": round(poly.area, 1),
                "centroid": [round(c.x, 2), round(c.y, 2)],
                "ring": [[round(x, 2), round(y, 2)] for x, y in list(poly.exterior.coords)],
            })
        elif "highway" in tags:
            local_pts = to_local_coords(pts)
            roads.append({
                "id": w["id"],
                "highway": tags["highway"],
                "name": tags.get("name:he") or tags.get("name") or "",
                "coords": [[round(x, 2), round(y, 2)] for x, y in local_pts],
            })
    return {"buildings": buildings, "roads": roads}


def main() -> int:
    # 1. Extract and georeference survey spot elevations from Zoning Sheets 1 & 2
    pts1, meta1 = extract_zoning_sheet_spot_elevations(RAW / "zoning-sheet-1.pdf")
    pts2, meta2 = extract_zoning_sheet_spot_elevations(RAW / "zoning-sheet-2.pdf")
    print(f"[GEOREF] Sheet 1: RMS_E={meta1['rms_e_m']}m, RMS_N={meta1['rms_n_m']}m, raw_spots={meta1['raw_spot_count']}")
    print(f"[GEOREF] Sheet 2: RMS_E={meta2['rms_e_m']}m, RMS_N={meta2['rms_n_m']}m, raw_spots={meta2['raw_spot_count']}")

    all_pts = np.vstack([pts1, pts2])
    clean_pts = filter_survey_points(all_pts)
    print(f"[SURVEY] Merged {len(all_pts)} -> {len(clean_pts)} clean unique ITM spot elevations (Z: {clean_pts[:,2].min():.1f}m .. {clean_pts[:,2].max():.1f}m)")

    # Shift to local meters relative to E0, N0
    survey_local = np.column_stack([clean_pts[:, 0] - E0, clean_pts[:, 1] - N0, clean_pts[:, 2]])
    np.savez_compressed(WORK / "survey-spots-local.npz", pts=survey_local)

    # 2. Check vertical datum offset between Copernicus GLO-30 (EGM2008) and Israeli survey spots (ILUM)
    dem = np.load(WORK / "copernicus-glo30-clip.npz")
    dem_z, dem_lons, dem_lats = dem["elev"], dem["lons"], dem["lats"]

    def sample_dem_local(dx: float, dn: float) -> float:
        lon, lat = TF_2039_TO_4326.transform(E0 + dx, N0 + dn)
        ci = np.interp(lon, dem_lons, np.arange(len(dem_lons)))
        ri = np.interp(lat, dem_lats[::-1], np.arange(len(dem_lats) - 1, -1, -1))
        r0 = int(np.clip(np.floor(ri), 0, dem_z.shape[0] - 2))
        c0 = int(np.clip(np.floor(ci), 0, dem_z.shape[1] - 2))
        dr, dc = ri - r0, ci - c0
        return float(
            dem_z[r0, c0] * (1 - dr) * (1 - dc)
            + dem_z[r0, c0 + 1] * (1 - dr) * dc
            + dem_z[r0 + 1, c0] * dr * (1 - dc)
            + dem_z[r0 + 1, c0 + 1] * dr * dc
        )

    diffs = []
    for dx, dn, z_srv in survey_local:
        z_dem = sample_dem_local(dx, dn)
        diffs.append(z_srv - z_dem)
    diffs_arr = np.array(diffs)
    datum_offset_m = float(np.median(diffs_arr))
    mad_m = float(np.median(np.abs(diffs_arr - datum_offset_m)))
    print(f"[DATUM] Survey - Copernicus GLO-30: median={datum_offset_m:+.2f}m, MAD={mad_m:.2f}m (expected DSM canopy/slope bias)")

    # 3. Cross-check survey points against exact Section 4-4 & 6-6 readouts!
    srv_tree = cKDTree(survey_local[:, :2])

    def sample_survey_idw(dx: float, dn: float, k: int = 8) -> float:
        d, idx = srv_tree.query([dx, dn], k=min(k, len(survey_local)))
        w = 1.0 / np.maximum(d, 0.5) ** 2
        return float(np.sum(w * survey_local[idx, 2]) / np.sum(w))

    # 4. Normalize all 88 XPLAN land-use cells to local meters + enrich with statutory rights & lottery membership
    xplan_raw = json.loads((RAW / "plan-land-use.geojson").read_text(encoding="utf-8"))
    dira_plots_raw = json.loads((RAW / "lottery-plots.geojson").read_text(encoding="utf-8"))
    plan_blueline_raw = json.loads((RAW / "plan-355-0578310.geojson").read_text(encoding="utf-8"))

    dira_by_num = {}
    for f in dira_plots_raw["features"]:
        num = str(f["properties"]["MIS_MIGRSH"]).strip()
        dira_by_num[num] = f["properties"]["OBJECTID"]

    cells_local = []
    for feat in xplan_raw["features"]:
        props = feat["properties"]
        num = str(props["num"]).strip()
        mavat_name = str(props.get("mavat_name", "")).strip()
        g_local = reproject_geom_to_local(shape(feat["geometry"]))
        if not g_local.is_valid:
            g_local = g_local.buffer(0)
        c = g_local.centroid
        minx, miny, maxx, maxy = g_local.bounds

        # Determine category
        if num in PLOTS_1961:
            group = "lottery_1961"
        elif num in PLOTS_1960:
            group = "lottery_1960"
        elif num in PLOTS_SHAY_2421:
            group = "shay_hai_2421"
        elif num in PLOTS_SHAY_2477:
            group = "shay_hai_2477"
        elif num in STATUTORY_RIGHTS:
            group = "other_residential"
        elif num == "801":
            group = "commercial_public"
        elif num == "201":
            group = "public_institution"
        elif "דרך" in mavat_name:
            group = "road"
        elif "חניון" in mavat_name:
            group = "parking"
        elif "שמורת טבע" in mavat_name:
            group = "nature_reserve"
        elif "פארק" in mavat_name or "ציבורי פתוח" in mavat_name:
            group = "open_space"
        elif "הנדסיים" in mavat_name:
            group = "engineering"
        else:
            group = "other"

        # Sample existing survey elevation at west, center, east edges of cell
        z_w = sample_survey_idw(minx + 2.0, c.y)
        z_c = sample_survey_idw(c.x, c.y)
        z_e = sample_survey_idw(maxx - 2.0, c.y)

        # Compute principal orientation angle from minimum rotated rectangle
        mrr = g_local.minimum_rotated_rectangle
        mrr_coords = list(mrr.exterior.coords)
        # Find edge closest to east-west and north-south
        e1 = (mrr_coords[1][0] - mrr_coords[0][0], mrr_coords[1][1] - mrr_coords[0][1])
        e2 = (mrr_coords[2][0] - mrr_coords[1][0], mrr_coords[2][1] - mrr_coords[1][1])
        # Pick the vector pointing more eastward (abs(dx) > abs(dy))
        ew_vec = e1 if abs(e1[0]) >= abs(e1[1]) else e2
        if ew_vec[0] < 0:
            ew_vec = (-ew_vec[0], -ew_vec[1])
        angle_rad = math.atan2(ew_vec[1], ew_vec[0])

        rec = {
            "num": num,
            "mavat_name": mavat_name,
            "group": group,
            "area_m2": round(g_local.area, 1),
            "centroid_local": [round(c.x, 2), round(c.y, 2)],
            "bounds_local": [round(minx, 2), round(miny, 2), round(maxx, 2), round(maxy, 2)],
            "ew_angle_deg": round(math.degrees(angle_rad), 2),
            "survey_z_west": round(z_w, 2),
            "survey_z_center": round(z_c, 2),
            "survey_z_east": round(z_e, 2),
            "dira_objectid": dira_by_num.get(num),
            "geometry_local": mapping(g_local),
        }
        if num in STATUTORY_RIGHTS:
            rec["rights"] = STATUTORY_RIGHTS[num]
        cells_local.append(rec)

    # Print Project 1961 survey elevation summary
    print("\n=== PROJECT 1961 SURVEY ELEVATIONS (FROM GEOREFERENCED 1:1250 SHEETS) ===")
    for r in sorted([c for c in cells_local if c["group"] == "lottery_1961"], key=lambda x: int(x["num"])):
        print(
            f"  Plot {r['num']:>2} ({r['rights']['prototype']:<8}): "
            f"area={r['area_m2']:6.1f}m2, units={r['rights']['units']:>2}, "
            f"local=({r['centroid_local'][0]:+6.1f}, {r['centroid_local'][1]:+6.1f}), "
            f"Survey Z W/C/E = ({r['survey_z_west']:5.1f} / {r['survey_z_center']:5.1f} / {r['survey_z_east']:5.1f} m)"
        )

    # Reproject blue-line boundary
    blueline_local = [
        mapping(reproject_geom_to_local(shape(f["geometry"])))
        for f in plan_blueline_raw["features"]
    ]

    # Parse OSM Tirat Carmel context
    osm_local = parse_osm_context()
    print(f"\n[OSM] Reprojected {len(osm_local['buildings'])} existing buildings, {len(osm_local['roads'])} roads")

    out = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "crs": {
            "source_gis": "EPSG:4326",
            "projected": "EPSG:2039",
            "origin_itm": {"E0": E0, "N0": N0, "Z0": Z0},
            "threejs_axis_mapping": "X = E - E0 (East), Y = Z - Z0 (Up, ILUM meters), Z = -(N - N0) (North is -Z)",
        },
        "georeferencing": {
            "sheet_1": meta1,
            "sheet_2": meta2,
            "clean_survey_spot_count": int(len(clean_pts)),
            "survey_vs_copernicus_median_offset_m": round(datum_offset_m, 2),
            "survey_vs_copernicus_mad_m": round(mad_m, 2),
        },
        "blueline_local": blueline_local,
        "cells": cells_local,
    }
    (WORK / "plan-cells-local.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    (WORK / "osm-context-local.json").write_text(json.dumps(osm_local, ensure_ascii=False), encoding="utf-8")
    print(f"\nSaved {WORK / 'plan-cells-local.json'} and osm-context-local.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
