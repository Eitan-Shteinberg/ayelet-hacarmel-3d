"""
Stage 1: Fetch and verify authoritative GIS, DEM, OSM, and planning PDF sources
for Ayelet HaCarmel (Plan 355-0578310, Lotteries 1961 & 1960).
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import subprocess
import sys
import time
import urllib.parse
import zipfile
import zlib
from datetime import datetime, timezone

import numpy as np
import requests
import tifffile
from city_height_checks import fetch_checks
from overture import fetch_overture
from worldcover import fetch_worldcover

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "pipeline" / "raw"
WORK_DIR = ROOT / "pipeline" / "work"
RAW_DIR.mkdir(parents=True, exist_ok=True)
WORK_DIR.mkdir(parents=True, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
}


def download_url(url: str, out_path: pathlib.Path, timeout: int = 120) -> None:
    try:
        with requests.get(url, headers=HEADERS, stream=True, timeout=timeout) as r:
            r.raise_for_status()
            with out_path.open("wb") as f:
                for chunk in r.iter_content(chunk_size=131072):
                    if chunk:
                        f.write(chunk)
        return
    except Exception:
        pass
    # Fallback to system curl.exe (uses Windows Schannel TLS for gov.il servers)
    cmd = [
        "curl.exe",
        "-fSL",
        "--max-time",
        str(timeout),
        "-A",
        HEADERS["User-Agent"],
        "-o",
        str(out_path),
        url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"curl failed ({res.returncode}): {res.stderr.strip()}")

ARC_BASE = "https://services6.arcgis.com/I08Ekaykft5ELucH/arcgis/rest/services/GIS_Dira/FeatureServer"
XPLAN_BASE = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer"
LOT_IDS = "354622,354566,354567,354568,354569,354570,354620,354592,354579,354578,354577,354576,354575,354574,354573,354572,354571"

VECTOR_SOURCES = {
    "lottery-plots.geojson": (
        f"{ARC_BASE}/1/query",
        {
            "objectIds": LOT_IDS,
            "outFields": "OBJECTID,MIS_MIGRSH",
            "outSR": "4326",
            "returnGeometry": "true",
            "f": "geojson",
        },
        17,
    ),
    "lottery-complexes.geojson": (
        f"{ARC_BASE}/2/query",
        {
            "where": "ActiveProjectId IN (71087,71088)",
            "outFields": "ActiveProjectId,ProjectName,LotteryId",
            "outSR": "4326",
            "returnGeometry": "true",
            "f": "geojson",
        },
        2,
    ),
    "plan-355-0578310.geojson": (
        f"{XPLAN_BASE}/1/query",
        {
            "where": "pl_number='355-0578310'",
            "outFields": "pl_number,pl_name,mp_id,pl_id,pl_url,station_desc,pl_date_8,pl_tasrit_prn_version",
            "outSR": "4326",
            "returnGeometry": "true",
            "f": "geojson",
        },
        1,
    ),
    "plan-land-use.geojson": (
        f"{XPLAN_BASE}/4/query",
        {
            "where": "mp_id=3000902207",
            "outFields": "num,mavat_name,pl_number,pl_tasrit_prn_version",
            "outSR": "4326",
            "returnGeometry": "true",
            "f": "geojson",
        },
        88,
    ),
}

PDF_AND_FILE_SOURCES = {
    "takanon-3050783.pdf": "https://apps.land.gov.il/IturTabotData/takanonim/haifa/3050783.pdf",
    "building-layout-01.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_1.pdf",
    "building-layout-02.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_2.pdf",
    "sections-03.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf",
    "zoning-sheet-1.pdf": "https://apps.land.gov.il/IturTabotData/tabot/haifa/3050783/%D7%AA%D7%A9%D7%A8%D7%99%D7%98%20%D7%9E%D7%A6%D7%91%20%D7%9E%D7%95%D7%A6%D7%A2-%D7%92%D7%99%D7%9C%D7%99%D7%95%D7%9F%201.pdf",
    "zoning-sheet-2.pdf": "https://apps.land.gov.il/IturTabotData/tabot/haifa/3050783/%D7%AA%D7%A9%D7%A8%D7%99%D7%98%20%D7%9E%D7%A6%D7%91%20%D7%9E%D7%95%D7%A6%D7%A2-%D7%92%D7%99%D7%9C%D7%99%D7%95%D7%9F%202.pdf",
    "roads-appendix.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/100/%D7%A0%D7%A1%D7%A4%D7%97%20%D7%9B%D7%91%D7%99%D7%A9%D7%99%D7%9D.pdf",
    "transport.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/38.pdf",
    "tree-survey-map.pdf": "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/58.pdf",
    "rmi-gis-3050783.zip": "https://apps.land.gov.il/IturTabotData/download/haifa/3050783.zip",
    "knafo-klimor-concept.jpg": "https://pic1.calcalist.co.il/PicServer3/2019/08/13/927185/4_l.jpg",
}

COPERNICUS_COG_URL = (
    "https://copernicus-dem-30m.s3.amazonaws.com/"
    "Copernicus_DSM_COG_10_N32_00_E034_00_DEM/"
    "Copernicus_DSM_COG_10_N32_00_E034_00_DEM.tif"
)
WBM_URL = COPERNICUS_COG_URL.rsplit("/", 1)[0] + "/AUXFILES/Copernicus_DSM_COG_10_N32_00_E034_00_WBM.tif"
# Expanded box reaching Mediterranean coastline (~34.945E) and Mt. Carmel ridge (~35.010E)
DEM_BOUNDS_4326 = (34.935, 32.728, 35.012, 32.775)


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch_vectors(provenance: dict) -> None:
    for filename, (url, params, expected_count) in VECTOR_SOURCES.items():
        out_path = RAW_DIR / filename
        full_url = f"{url}?{urllib.parse.urlencode(params)}"
        print(f"[GIS] Fetching {filename}...")
        download_url(full_url, out_path, timeout=90)
        data = json.loads(out_path.read_text(encoding="utf-8"))
        if "error" in data:
            raise RuntimeError(f"ArcGIS error for {filename}: {data['error']}")
        features = data.get("features", [])
        if len(features) != expected_count:
            print(f"  WARN: expected {expected_count} features, got {len(features)}")
        else:
            print(f"  OK: {len(features)} features verified")
        out_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        provenance["sources"][filename] = {
            "url": full_url,
            "acquired_utc": datetime.now(timezone.utc).isoformat(),
            "feature_count": len(features),
            "bytes": out_path.stat().st_size,
            "sha256": sha256_file(out_path),
            "status": "ok",
        }


def fetch_files(provenance: dict) -> None:
    for filename, url in PDF_AND_FILE_SOURCES.items():
        out_path = RAW_DIR / filename
        if out_path.exists() and out_path.stat().st_size > 1000:
            print(f"[FILE] Cached {filename} ({out_path.stat().st_size:,} bytes)")
            status = "ok"
        else:
            print(f"[FILE] Downloading {filename}...")
            try:
                download_url(url, out_path, timeout=120)
                status = "ok"
                print(f"  OK: {out_path.stat().st_size:,} bytes")
            except Exception as exc:
                print(f"  WARN: failed to fetch {filename}: {exc}")
                provenance["sources"][filename] = {
                    "url": url,
                    "acquired_utc": datetime.now(timezone.utc).isoformat(),
                    "status": f"failed: {exc}",
                }
                continue

        extra = {}
        if filename.endswith(".zip"):
            try:
                with zipfile.ZipFile(out_path, "r") as zf:
                    bad = zf.testzip()
                    extra["zip_valid"] = bad is None
                    extra["zip_entries"] = zf.namelist()[:50]
                    print(f"  ZIP integrity: valid={bad is None}, entries={len(zf.namelist())}")
            except Exception as exc:
                extra["zip_valid"] = False
                extra["zip_error"] = str(exc)
                print(f"  ZIP integrity check failed: {exc}")
        elif filename.endswith(".pdf"):
            with out_path.open("rb") as f:
                head = f.read(8)
            extra["pdf_header_ok"] = head.startswith(b"%PDF")
            if not extra["pdf_header_ok"]:
                print(f"  WARN: {filename} does not start with %PDF")

        provenance["sources"][filename] = {
            "url": url,
            "acquired_utc": datetime.now(timezone.utc).isoformat(),
            "bytes": out_path.stat().st_size,
            "sha256": sha256_file(out_path),
            "status": status,
            **extra,
        }


def read_float32_geotiff_pure(tif_path: pathlib.Path, bounds_4326: tuple[float, float, float, float]):
    """Read a clipped window from a tiled/stripped Deflate+FP-Predictor-3 float32 GeoTIFF without imagecodecs."""
    west, south, east, north = bounds_4326
    with tifffile.TiffFile(tif_path) as tif:
        page = tif.pages[0]
        tags = page.tags
        sx, sy, _ = tags[33550].value
        tp = tags[33922].value
        origin_lon, origin_lat = tp[3] - tp[0] * sx, tp[4] + tp[1] * sy
        img_h, img_w = page.shape[:2]
        is_tiled = page.is_tiled
        tile_h = page.tilelength if is_tiled else page.rowsperstrip
        tile_w = page.tilewidth if is_tiled else img_w
        offsets = page.dataoffsets
        bytecounts = page.databytecounts
        predictor = page.predictor
        compression = page.compression
        byteorder = tif.byteorder  # '<' or '>'

        col0 = max(0, int(np.floor((west - origin_lon) / sx)) - 1)
        col1 = min(img_w, int(np.ceil((east - origin_lon) / sx)) + 2)
        row0 = max(0, int(np.floor((origin_lat - north) / sy)) - 1)
        row1 = min(img_h, int(np.ceil((origin_lat - south) / sy)) + 2)

        sub = np.full((row1 - row0, col1 - col0), np.nan, dtype=np.float32)
        tiles_across = (img_w + tile_w - 1) // tile_w

        tr0, tr1 = row0 // tile_h, (row1 - 1) // tile_h
        tc0, tc1 = col0 // tile_w, (col1 - 1) // tile_w

        with tif_path.open("rb") as fh:
            for tr in range(tr0, tr1 + 1):
                for tc in range(tc0, tc1 + 1):
                    idx = tr * tiles_across + tc
                    off = offsets[idx]
                    cnt = bytecounts[idx]
                    if cnt == 0:
                        continue
                    fh.seek(off)
                    raw = fh.read(cnt)
                    # Deflate (8 or 32946)
                    if compression in (8, 32946):
                        raw = zlib.decompress(raw)
                    rows_in_tile = tile_h if is_tiled else min(tile_h, img_h - tr * tile_h)
                    cols_in_tile = tile_w
                    if predictor == 3:
                        # Adobe TIFF Technical Note 3: Floating point horizontal differencing
                        buf = np.frombuffer(raw, dtype=np.uint8).reshape(rows_in_tile, cols_in_tile * 4)
                        buf = np.cumsum(buf, axis=1, dtype=np.uint8)
                        # Unshuffle byte planes: big-endian byte planes [b3..b0]
                        planes = buf.reshape(rows_in_tile, 4, cols_in_tile)
                        interleaved = np.transpose(planes, (0, 2, 1)).copy()
                        # TIFF FP predictor stores MSB plane first -> big-endian float32
                        tile_arr = interleaved.view(">f4").reshape(rows_in_tile, cols_in_tile).astype(np.float32)
                    else:
                        dt = f"{byteorder}f4"
                        tile_arr = np.frombuffer(raw, dtype=dt).reshape(rows_in_tile, cols_in_tile).astype(np.float32)

                    r_start = tr * tile_h
                    c_start = tc * tile_w
                    r_a = max(row0, r_start)
                    r_b = min(row1, r_start + rows_in_tile)
                    c_a = max(col0, c_start)
                    c_b = min(col1, c_start + cols_in_tile)
                    sub[r_a - row0 : r_b - row0, c_a - col0 : c_b - col0] = tile_arr[
                        r_a - r_start : r_b - r_start, c_a - c_start : c_b - c_start
                    ]

        # This GLO-30 product is RasterPixelIsPoint: tiepoints locate sample centers.
        lons = origin_lon + np.arange(col0, col1) * sx
        lats = origin_lat - np.arange(row0, row1) * sy
        return sub, lons, lats, float(sx), float(sy)


def fetch_copernicus_dem(provenance: dict) -> None:
    wbm = RAW_DIR / "water-mask.tif"
    if not wbm.exists():
        download_url(WBM_URL, wbm)
    provenance["sources"][wbm.name] = {"url": WBM_URL, "sha256": sha256_file(wbm)}
    full_path = RAW_DIR / "copernicus-glo30-n32-e034.tif"
    clip_npz = WORK_DIR / "copernicus-glo30-clip.npz"
    if not full_path.exists() or full_path.stat().st_size < 10000:
        print("[DEM] Downloading Copernicus GLO-30 COG tile N32_E034...")
        download_url(COPERNICUS_COG_URL, full_path, timeout=180)
        print(f"  OK: downloaded {full_path.stat().st_size:,} bytes")
    else:
        print(f"[DEM] Cached {full_path.name} ({full_path.stat().st_size:,} bytes)")

    sub, lons, lats, sx, sy = read_float32_geotiff_pure(full_path, DEM_BOUNDS_4326)
    west, south, east, north = DEM_BOUNDS_4326

    np.savez_compressed(
        clip_npz,
        elev=sub,
        lons=lons,
        lats=lats,
        sx=np.float64(sx),
        sy=np.float64(sy),
        bounds=np.array([west, south, east, north], dtype=np.float64),
    )
    print(
        f"  Clipped DEM: shape={sub.shape}, lon=[{lons[0]:.4f},{lons[-1]:.4f}], "
        f"lat=[{lats[-1]:.4f},{lats[0]:.4f}], min={float(np.nanmin(sub)):.1f}m, "
        f"max={float(np.nanmax(sub)):.1f}m"
    )
    provenance["sources"]["copernicus-glo30-n32-e034.tif"] = {
        "url": COPERNICUS_COG_URL,
        "acquired_utc": datetime.now(timezone.utc).isoformat(),
        "bounds_wgs84": list(DEM_BOUNDS_4326),
        "clip_shape": list(sub.shape),
        "pixel_deg": [float(sx), float(sy)],
        "min_elev_m": round(float(np.nanmin(sub)), 2),
        "max_elev_m": round(float(np.nanmax(sub)), 2),
        "vertical_datum": "EGM2008",
        "bytes": full_path.stat().st_size,
        "sha256": sha256_file(full_path),
        "status": "ok",
    }


OSM_BBOX = [32.735, 34.946, 32.770, 34.988]  # south, west, north, east


def fetch_osm_context(provenance: dict) -> None:
    out = RAW_DIR / "osm-tirat-carmel.json"
    south, west, north, east = OSM_BBOX
    bounds = {"minlat": south, "minlon": west, "maxlat": north, "maxlon": east}

    def record(data):
        provenance["sources"][out.name] = {
            **data["city_source"], "element_count": len(data["elements"]),
            "license": "ODbL 1.0 (OpenStreetMap contributors)",
            "sha256": sha256_file(out), "bytes": out.stat().st_size, "status": "ok",
        }

    if out.exists():
        cached = json.loads(out.read_text(encoding="utf-8"))
        if (cached.get("bounds") == bounds and cached.get("city_source", {}).get("schema") == 3
                and cached["city_source"].get("bbox_swne") == OSM_BBOX):
            record(cached)
            print(f"[OSM] Cached expanded extract: {len(cached['elements']):,} elements")
            return

    # Map API returns all feature classes (including Route 4, parks, pitches and woods).
    # Overpass fallback requests the same thematic classes, with relation members and nodes.
    bbox = ",".join(map(str, OSM_BBOX))
    query = f"""[out:json][timeout:60];(
      nwr[building]({bbox});way[highway]({bbox});nwr[leisure]({bbox});nwr[landuse]({bbox});
      nwr[natural]({bbox});nwr[amenity=parking]({bbox});
    );(._;>>;);out body qt;"""
    endpoints = [
        f"https://api.openstreetmap.org/api/0.6/map.json?bbox={west},{south},{east},{north}",
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
    ]
    headers = {"User-Agent": "AyeletHaCarmel3D/1.0 (+https://github.com/Eitan-Shteinberg/ayelet-hacarmel-3d)"}
    for ep in endpoints:
        try:
            r = (requests.get(ep, headers=headers, timeout=(10, 70)) if "map.json?" in ep
                 else requests.post(ep, data={"data": query}, headers=headers, timeout=(10, 70)))
            r.raise_for_status()
            data = r.json()
            tags = [el.get("tags", {}) for el in data.get("elements", [])]
            if (data.get("remark") or not any(t.get("building") for t in tags)
                    or not any(t.get("highway") and t.get("ref") == "4" for t in tags)):
                raise ValueError("Incomplete OSM response: expected buildings and mapped Route 4")
            # /map includes intersecting ways in full, but only references to other
            # members of multipolygons. Complete thematic rings, never entire route
            # networks / administrative boundaries; stage 02 clips the resulting areas.
            indexed = {(el["type"], el["id"]): el for el in data["elements"]}
            relation_urls = []
            for el in data["elements"]:
                tags = el.get("tags", {})
                if (tags.get("type") != "multipolygon" or not
                        ({"building", "leisure", "landuse", "natural"} & tags.keys() or tags.get("amenity") == "parking")):
                    continue
                if all(("way", m["ref"]) in indexed for m in el["members"] if m["type"] == "way"):
                    continue
                url = f"https://api.openstreetmap.org/api/0.6/relation/{el['id']}/full.json"
                full = requests.get(url, headers=headers, timeout=(10, 45))
                full.raise_for_status()
                for member in full.json()["elements"]:
                    indexed[member["type"], member["id"]] = member
                relation_urls.append(url)
            data["elements"] = list(indexed.values())
            data["bounds"] = bounds
            data["city_source"] = {"schema": 3, "url": ep, "bbox_swne": OSM_BBOX,
                                   "completed_relations": relation_urls,
                                   "acquired_utc": datetime.now(timezone.utc).isoformat()}
            pending = out.with_suffix(".pending")
            pending.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
            pending.replace(out)
            record(data)
            print(f"[OSM] {len(data['elements']):,} elements from {ep}")
            return
        except (requests.RequestException, ValueError) as exc:
            print(f"  WARN: {ep} failed: {exc}")
    raise RuntimeError("Unable to acquire expanded OSM context; the previous cache was not replaced")


def main() -> int:
    provenance = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "plan_number": "355-0578310",
        "plan_mp_id": 3000902207,
        "lotteries": {"1961": 71087, "1960": 71088},
        "sources": {},
    }
    fetch_vectors(provenance)
    fetch_files(provenance)
    fetch_copernicus_dem(provenance)
    fetch_worldcover(WORK_DIR, provenance)
    fetch_osm_context(provenance)
    fetch_overture(RAW_DIR, provenance)
    fetch_checks(RAW_DIR, provenance)

    prov_path = WORK_DIR / "provenance-raw.json"
    prov_path.write_text(json.dumps(provenance, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved raw provenance to {prov_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
