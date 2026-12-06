"""Refresh the small, source-pinned elevation evidence. Not run by the build.

    python pipeline/elevation_sources.py

Only the derived, gzip-compressed segment table belongs in version control.
The official geoid grid is SHA-verified in pipeline/work (never a web asset).
"""
import argparse
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import math
from pathlib import Path
import re
import time
from zipfile import ZipFile

import numpy as np
from pyproj import Transformer, datadir, network
import requests

from worldcover import MAP_URL, sample_cog


HERE = Path(__file__).resolve().parent
CACHE = HERE / "elevation-atl08-v007.json.gz"
CMR = "https://cmr.earthdata.nasa.gov/search/granules.json"
COLLECTION = "C3565574177-NSIDC_CPRD"
OA = "https://openaltimetry.earthdatacloud.nasa.gov/data/api/icesat2/atl08"
BBOX = (34.935, 32.720, 35.060, 32.785)
# Fixed acquisition window. Query every intersecting V007 granule, including
# passes whose bounding rectangle intersects but contains no ground segments.
WINDOW = "2026-01-01T00:00:00Z,2026-12-06T00:00:00Z"
YEARS = ("2026",)
GRID = "us_nga_egm08_25.tif"
GRID_URL = f"https://cdn.proj.org/{GRID}"
GRID_SHA = "4191d471eefebf24091b56dbc604353cb3b8cf8cc70e448bb9ae56a272bef17a"
DOI = "https://doi.org/10.5067/ATLAS/ATL08.007"
DICTIONARY = "https://nsidc.org/sites/default/files/documents/technical-reference/icesat2_atl08_data_dict_v007.pdf"
FIELDS = ("segment_id_beg", "segment_id_end", "longitude", "latitude", "h_te_best_fit",
          "h_te_uncertainty", "h_canopy", "h_canopy_uncertainty", "track_id", "beam", "file_name")
COLUMNS = [*FIELDS[:8], "beam", "geoid_undulation_m", "worldcover_2021"]


def get(url, attempts=3, **kwargs):
    for attempt in range(attempts):
        try:
            response = requests.get(url, timeout=(15, 75), **kwargs)
            response.raise_for_status()
            return response
        except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError,
                requests.HTTPError) as exc:
            if attempt + 1 == attempts or (exc.response is not None and 400 <= exc.response.status_code < 500
                                and exc.response.status_code != 429):
                raise
            time.sleep(1 + attempt)


def geoid_transform(work):
    path = work / GRID
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        with get(GRID_URL, stream=True) as response:
            partial = path.with_suffix(".part")
            try:
                with partial.open("wb") as f:
                    for chunk in response.iter_content(1024**2):
                        f.write(chunk)
                        if f.tell() > 80585622:
                            raise ValueError("Oversized EGM2008 grid")
                if hashlib.sha256(partial.read_bytes()).hexdigest() != GRID_SHA:
                    raise ValueError("Unexpected NGA grid SHA-256")
                partial.replace(path)
            finally:
                partial.unlink(missing_ok=True)
    if hashlib.sha256(path.read_bytes()).hexdigest() != GRID_SHA:
        raise ValueError(f"Invalid NGA grid: {path}")
    # Resolve the grid from THIS verified directory, not a network or user
    # grid of the same name. No optional grid (@), null grid or fallback.
    network.set_network_enabled(False)
    datadir.append_data_dir(str(work.resolve()))
    transform = Transformer.from_crs(4979, "EPSG:4326+3855", always_xy=True,
                                     allow_ballpark=False, only_best=True)
    transform.transform(35., 32.75, 0., errcheck=True)
    if f"grids={GRID}" not in transform.definition or "vgridshift" not in transform.definition:
        raise ValueError(f"Not the required NGA operation: {transform.definition}")
    definition = transform.definition
    exact = Transformer.from_pipeline(definition.replace(f"grids={GRID}", f'grids="{path.resolve()}"'))
    return exact, definition


def numeric(value):
    if value is None:
        raise ValueError("Truncated ATL08 record")
    if value.strip().lower() in {"", "null", "nan"}:
        return None
    number = float(value)
    # INVALID_R4B (positive float32 maximum). Missing canopy is NOT zero.
    return number if math.isfinite(number) and number < 3e38 else None


def parse_csv(text, filename, rgt, cmr_title=None):
    data = csv.DictReader(io.StringIO(text), skipinitialspace=True)
    if tuple(data.fieldnames or ()) != FIELDS:
        raise ValueError(f"Unknown NASA ATL08 CSV schema: {data.fieldnames}")
    rows, keys = [], set()
    for r in data:
        if (r["file_name"] not in {filename, cmr_title} or int(r["track_id"]) != rgt or
                not re.fullmatch(r"gt[123][lr]", r["beam"])):
            raise ValueError("OpenAltimetry returned a different product/version/beam/track")
        i, j, lon, lat = int(r["segment_id_beg"]), int(r["segment_id_end"]), float(r["longitude"]), float(r["latitude"])
        key = (r["beam"], i, j)
        if not (0 < i <= j and BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]) or key in keys:
            raise ValueError("Invalid spatial/segment identity")
        keys.add(key)
        rows.append([i, j, lon, lat, *(numeric(r[f]) for f in FIELDS[4:8]), r["beam"]])
    return sorted(rows, key=lambda r: (r[8], r[0], r[1]))


def fetch_granule(granule, resume=False):
    filename = granule["producer_granule_id"]
    m = re.fullmatch(r"ATL08_(\d{8})\d{6}_(\d{4})\d{4}_007_\d{2}\.h5", filename)
    if not m or granule["collection_concept_id"] != COLLECTION:
        raise ValueError(f"Unexpected V007 granule: {filename}")
    date = datetime.strptime(m[1], "%Y%m%d").date().isoformat()
    rgt = int(m[2])
    params = dict(zip(("minx", "miny", "maxx", "maxy"), BBOX), date=date, trackId=rgt, outputFormat="csv")
    path = HERE / "work" / "atl08-v007-bbox" / f"{filename}.csv"
    query = requests.Request("GET", OA, params=params).prepare().url
    if resume and path.is_file():
        rows = parse_csv(path.read_text(encoding="utf-8"), filename, rgt, granule["title"])
    else:
        # NASA serves the same named CSV in the ZIP representation. It can
        # remain responsive when the streaming CSV endpoint times out.
        try:
            packed = get(OA, params={**params, "outputFormat": "zip"}, attempts=1).content
            with ZipFile(io.BytesIO(packed)) as z:
                tables = [f for f in z.infolist() if f.filename.endswith(".csv")]
                if len(tables) != 1 or tables[0].file_size > 4_000_000:
                    raise ValueError("Unexpected NASA ZIP table")
                text = z.read(tables[0]).decode("utf-8")
        except requests.RequestException:
            text = get(query).text
        rows = parse_csv(text, filename, rgt, granule["title"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    print(f"{filename}: {len(rows)} segments", flush=True)
    return dict(file=filename, cmr_id=granule["id"], cmr_title=granule["title"],
                rgt=rgt, date=date, query=query, rows=rows)


def refresh(resume=False):
    params = dict(short_name="ATL08", collection_concept_id=COLLECTION, bounding_box=",".join(map(str, BBOX)),
                  temporal=WINDOW, page_size=200)
    response = get(CMR, params=params)
    granules = response.json()["feed"]["entry"]
    if not 0 < len(granules) == int(response.headers["CMR-Hits"]) <= params["page_size"]:
        raise ValueError("Empty or incomplete CMR selection")
    cohort = [g for g in granules if g["time_start"][:4] in YEARS]
    with ThreadPoolExecutor(max_workers=3) as pool:
        passes = sorted(pool.map(lambda g: fetch_granule(g, resume), cohort), key=lambda g: g["file"])
    rows = [r for g in passes for r in g["rows"]]
    lon, lat = np.asarray([r[2:4] for r in rows]).T
    transform, definition = geoid_transform(HERE / "work")
    # With ellipsoidal h=0 the resulting orthometric H=-N. Store N for
    # every actual observation so offline builds need neither grid nor PROJ network.
    _, _, neg_n = transform.transform(lon, lat, np.zeros_like(lon), errcheck=True)
    if not np.isfinite(neg_n).all() or np.ptp(neg_n) <= 0:
        raise ValueError("Missing or constant geoid conversion")
    with requests.Session() as session:
        cover, cover_info = sample_cog(session, MAP_URL, lon, lat, 1)
    for row, n, code in zip(rows, neg_n, cover[:, 0], strict=True):
        row.extend([round(-float(n), 6), int(code)])
    result = dict(schema=1, accessed_utc=datetime.now(timezone.utc).date().isoformat(), bbox_wsen=BBOX,
                  cmr_query=response.url, window=WINDOW, sampled_years=YEARS,
                  discovered_files=sorted(g["producer_granule_id"] for g in granules),
                  collection=COLLECTION, doi=DOI, dictionary=DICTIONARY,
                  citation="Neuenschwander, A. L., K. L. Pitts, B. P. Jelley, J. Robbins, J. Markel, "
                           "S. C. Popescu, R. F. Nelson, D. Harding, D. Pederson, B. Klotz and R. Sheridan (2025). "
                           "ATLAS/ICESat-2 L3A Land and Vegetation Height, Version 7. NASA NSIDC DAAC. "
                           "Bounding box, acquisition dates, UTC access date and granule subset identified here.",
                  citation_policy="https://nsidc.org/about/data-use-and-copyright",
                  geoid=dict(source="US NGA EGM2008 2.5 arc-minute grid, distributed by PROJ",
                             license_url="https://cdn.proj.org/us_nga_README.txt",
                             url=GRID_URL, sha256=GRID_SHA, operation=definition),
                  cover=cover_info, columns=COLUMNS, granules=passes)
    blob = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    CACHE.write_bytes(gzip.compress(blob, compresslevel=9, mtime=0))
    print(f"{len(rows)} segments; {len(granules)} footprint hits; {CACHE.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resume", action="store_true", help="reuse already validated local V007 bbox CSVs")
    refresh(parser.parse_args().resume)
