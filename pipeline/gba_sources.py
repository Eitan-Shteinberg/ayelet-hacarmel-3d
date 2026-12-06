"""Rebuild the bounded GlobalBuildingAtlas evidence; never download a tile to disk.

    python pipeline/gba_sources.py                   # ODbL geometry only
    python pipeline/gba_sources.py --noncommercial   # also acquire NC estimates in ignored work/

Each pinned object is SHA-256 verified end to end, in byte order. Only ODbL
geometries intersecting the ROI, and their EXACT LoD1 dictionary keys, survive.
The separate, much larger GBA.Polygon (non-ODbL geometry) is not requested.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import io
import json
import math
from pathlib import Path
import re
import time

from pyproj import Transformer
import requests
from shapely import set_precision, to_wkb, transform
from shapely.geometry import box, shape


HERE = Path(__file__).resolve().parent
ROI = [34.938, 32.733, 34.990, 32.772]
TILE = "africa/e030_n35_e035_n30"
HF = "https://huggingface.co/datasets/zhu-xlab/"
ODBL = dict(dataset="GBA.ODbLPolygon", revision="ddf775455af217f9909593c090a52e67be887e7a",
            path=f"{TILE}.geojson", sha256="2c43c0ec69d5fe499617501bec4fdfb6fd50ea1bc505a7bd3a3900daefa4cd79",
            bytes=975402604, license="ODbL-1.0",
            license_url="https://opendatacommons.org/licenses/odbl/1-0/")
LOD1 = dict(dataset="GBA.LoD1", revision="9da24b3a8dce436a7420d5c3589de718d7ba14d6",
            path=f"LoD1/{TILE}.json", sha256="2e0e591f0f5be3cde0f3929235811a89439bd03ac2e290f77c699b24c766d5e2",
            bytes=1221252349, license="CC-BY-NC-4.0",
            license_url="https://creativecommons.org/licenses/by-nc/4.0/")
FOOTPRINTS = HERE / "gba-evidence" / "odbl" / "footprints-itm-cm.json.gz"
HEIGHTS = HERE / "work" / "gba-noncommercial" / "heights.json.gz"
ROI_SHA = {"GBA.ODbLPolygon": "6f9fb40ca4bd6d84f770c119eb35f79dc8e1763fb92816a4dde7c890e5204798",
           "GBA.LoD1": "66995a44d84cd9ac5d74ed14d669d392622c02a8b18be05ceac12509ca11f149"}
DOI = "https://doi.org/10.5194/essd-17-6647-2025"
CREDIT = "GlobalBuildingAtlas, X. X. Zhu, S. Chen, F. Zhang, Y. Shi and Y. Wang (2025)"
PAGE = 16 * 1024**2
MAX_RECORD = 4 * 1024**2


def url(spec):
    return f"{HF}{spec['dataset']}/resolve/{spec['revision']}/{spec['path']}"


def source(spec):
    return {**spec, "url": url(spec), "license_card": f"{HF}{spec['dataset']}/blob/{spec['revision']}/README.md",
            "citation": CREDIT, "doi": DOI}


def byte_ranges(spec):
    """At most two in-flight ranges, two attempts per range, 12 minutes per tile."""
    n, start = spec["bytes"], time.monotonic()
    digest = hashlib.sha256()

    def get(offset):
        end = min(offset + PAGE, n) - 1
        span = f"{offset}-{end}"
        for attempt in range(2):
            if time.monotonic() - start > 720:
                raise TimeoutError("GBA acquisition time budget exhausted")
            try:
                with requests.get(url(spec), params={"range": span}, headers={
                        "Range": f"bytes={span}", "Accept-Encoding": "identity"
                }, timeout=(9, 30), stream=True) as r:
                    r.raise_for_status()
                    if (r.status_code != 206 or r.headers.get("Content-Range") != f"bytes {span}/{n}"
                            or r.headers.get("Content-Encoding", "identity") != "identity"):
                        raise ValueError("GBA server did not return the requested identity range")
                    body = bytearray()
                    for block in r.iter_content(256*1024):
                        body.extend(block)
                        if len(body) > end-offset+1:
                            raise ValueError("Oversized response range")
                        if time.monotonic() - start > 720:
                            raise TimeoutError("GBA acquisition time budget exhausted")
                    if len(body) != end-offset+1:
                        raise ValueError("Truncated response range")
                    return body
            except requests.RequestException as exc:
                if attempt or exc.response is not None and exc.response.status_code < 500 and exc.response.status_code != 429:
                    raise
                time.sleep(1)

    offsets = iter(range(0, n, PAGE))
    with ThreadPoolExecutor(max_workers=2) as pool:
        queue = [pool.submit(get, offset) for _, offset in zip(range(2), offsets)]
        while queue:
            block = queue.pop(0).result()
            offset = next(offsets, None)
            if offset is not None:
                queue.append(pool.submit(get, offset))
            digest.update(block)
            yield block
    if digest.hexdigest() != spec["sha256"]:
        raise ValueError(f"Wrong SHA-256 for {spec['dataset']} pinned tile")


def lines(blocks):
    tail = b""
    for data in blocks:
        chunk = data.split(b"\n")
        chunk[0] = tail + chunk[0]
        tail = chunk.pop()
        if len(tail) > MAX_RECORD:
            raise ValueError("Unbounded GBA polygon record")
        yield from chunk
    if tail:
        yield tail


def footprint_subset(blocks):
    roi = box(*Transformer.from_crs(4326, 3857, always_xy=True).transform_bounds(*ROI))
    project = Transformer.from_crs(3857, 2039, always_xy=True)
    w, s, e, n = roi.bounds
    rows, seen, header = [], set(), []
    features = invalid = 0
    inside = closed = False
    for line in lines(blocks):
        line = line.strip()
        if not inside:
            if b'"features": [' == line:
                if b"urn:ogc:def:crs:EPSG::3857" not in b"".join(header):
                    raise ValueError("Wrong GBA source CRS")
                inside = True
            else:
                header.append(line)
                if len(header) > 12:
                    raise ValueError("Unexpected GBA GeoJSON header")
            continue
        if line == b"]":
            closed = True
            continue
        if closed and line in (b"}", b""):
            continue
        feat = json.loads(line.removesuffix(b","))
        features += 1
        geom = feat["geometry"]
        if geom["type"] not in ("Polygon", "MultiPolygon"):
            raise ValueError("Unexpected non-polygon GBA geometry")
        outer = (r[0] for r in geom["coordinates"]) if geom["type"] == "MultiPolygon" else [geom["coordinates"][0]]
        # Test the full extent, not just the first vertex/centroid or an ISO region tag.
        if not any(max(pt[0] for pt in ring) >= w and min(pt[0] for pt in ring) <= e
                   and max(pt[1] for pt in ring) >= s and min(pt[1] for pt in ring) <= n for ring in outer):
            continue
        p = shape(geom)
        if not p.intersects(roi):
            continue
        if not p.is_valid:
            invalid += 1
            continue
        q = set_precision(transform(p, project.transform, interleaved=False), .01)
        if q.is_empty or not q.is_valid or q.geom_type != p.geom_type:
            invalid += 1
            continue
        props = feat["properties"]
        origin, native, region = (str(props[k]) for k in ("source", "id", "region"))
        key = origin + native + region
        if key in seen:
            raise ValueError("Duplicate ROI footprint join key")
        seen.add(key)
        rows.append([origin, native, region, to_wkb(q.normalize(), hex=True, byte_order=1, output_dimension=2)])
    if not closed or not features:
        raise ValueError("Incomplete polygon stream")
    return dict(schema=1, source=source(ODBL), bbox_wsen=ROI, crs="EPSG:2039", precision_m=.01,
                tile_features=features, invalid_or_collapsed_roi=invalid,
                attribution="© OpenStreetMap contributors; Microsoft Global ML Building Footprints; " + CREDIT,
                columns=["source", "id", "region", "itm_wkb_hex"], records=sorted(rows))


# The pinned dictionary contains flat {"height": ..., "var": ...} objects.
# Iterate one entry at a time. Validate separators, including across ranges;
# only decode the tiny subset of values whose keys occur in the ROI polygons.
ENTRY = re.compile(rb'\s*"([^"\\]+)"\s*:\s*(\{[^{}]{1,256}\})\s*([,}])')


def height_subset(blocks, keys):
    wanted = {k.encode() for k in keys}
    found, tail, count, started, ended = {}, b"", 0, False, False
    for block in blocks:
        data = tail + block
        pos = 0
        if not started:
            if not data.startswith(b"{"):
                raise ValueError("Invalid LoD1 dictionary")
            pos, started = 1, True
        while not ended:
            m = ENTRY.match(data, pos)
            if not m:
                break
            pos = m.end()
            key = m[1]
            if key in wanted:
                if key in found:
                    raise ValueError("Duplicate ROI LoD1 dictionary key")
                row = json.loads(m[2])
                if set(row) != {"height", "var"}:
                    raise ValueError("Unexpected LoD1 values")
                found[key] = [v if isinstance(v, (float, int)) and math.isfinite(v) else None
                              for v in (row["height"], row["var"])]
            count += 1
            ended = m[3] == b"}"
        tail = data[pos:]
        if len(tail) > 2048 or ended and tail.strip():
            raise ValueError("Invalid or oversized LoD1 entry")
    if not ended or tail.strip():
        raise ValueError("Truncated LoD1 dictionary")
    return dict(schema=1, source=source(LOD1), bbox_wsen=ROI, tile_entries=count,
                roi_keys_requested=len(wanted), missing_roi_keys=len(wanted)-len(found),
                columns=["source+id+region", "height_m", "var_m2"], records=[
                    [key.decode(), *found[key]] for key in sorted(found)])


def cache_write(path, payload):
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    if hashlib.sha256(raw).hexdigest() != ROI_SHA[payload["source"]["dataset"]]:
        raise ValueError("ROI digest changed; inspect the pinned inputs/geometry software before replacing evidence")
    path.parent.mkdir(parents=True, exist_ok=True)
    packed = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=packed, mtime=0) as out:
        out.write(raw)
    pending = path.with_suffix(".pending")
    try:
        pending.write_bytes(packed.getvalue())
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)
    print(f"{path.name}: {len(payload['records'])} ROI records, {path.stat().st_size:,} bytes, "
          f"decoded sha256 {hashlib.sha256(raw).hexdigest()}", flush=True)


def cache_read(path, spec):
    with gzip.open(path, "rb") as f:
        raw = f.read(16*1024**2 + 1)
    if len(raw) > 16*1024**2:
        raise ValueError("Unexpectedly large ROI cache")
    if hashlib.sha256(raw).hexdigest() != ROI_SHA[spec["dataset"]]:
        raise ValueError("Corrupt or stale GBA ROI subset")
    data = json.loads(raw)
    if data["schema"] != 1 or data["source"] != source(spec) or data["bbox_wsen"] != ROI:
        raise ValueError("Wrong GBA product, revision, rights or bounds")
    return data


def direct_id_check():
    # A dictionary key alone is never spatial evidence. Check the full pinned
    # LoD1 tile, not just records previously selected by Microsoft ROI polygons.
    rows = json.loads((HERE / "work" / "osm-context-local.json").read_bytes())["buildings"]
    ways = sorted({r["osm_ref"][1:] for r in rows if r.get("osm_ref", "").startswith("w")})
    keys = {f"osm{prefix}{i}ISR" for i in ways for prefix in ("", "w")}
    result = height_subset(byte_ranges(LOD1), keys)
    aggregate = dict(tile_sha256=LOD1["sha256"], all_tile_keys=result["tile_entries"], city_way_ids=len(ways),
                     osm_way_list_sha256=hashlib.sha256(",".join(ways).encode()).hexdigest(),
                     tested_forms=["osm<way-number>ISR", "osmw<way-number>ISR"],
                     matching_native_ids=len({r[0][3:-3].removeprefix("w") for r in result["records"]}))
    # Counts only: no NC height, variance, identifier mapping or joined records.
    (FOOTPRINTS.parent.parent / "direct-id-counts.json").write_text(json.dumps(aggregate, indent=2)+"\n", encoding="utf8")
    print(aggregate, flush=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--noncommercial", action="store_true", help="explicit CC BY-NC 4.0 private research use")
    cli.add_argument("--refresh", action="store_true", help="stream pinned sources even when compact caches exist")
    cli.add_argument("--check-direct-ids", action="store_true", help="count exact direct OSM key hits in a full LoD1 tile pass; store no joined values")
    args = cli.parse_args()
    if args.check_direct_ids:
        if not args.noncommercial:
            cli.error("--check-direct-ids requires --noncommercial for LoD1 use")
        direct_id_check()
        return
    if args.refresh or not FOOTPRINTS.is_file():
        cache_write(FOOTPRINTS, footprint_subset(byte_ranges(ODBL)))
    polygons = cache_read(FOOTPRINTS, ODBL)
    if args.noncommercial:
        if args.refresh or not HEIGHTS.is_file():
            keys = [o+i+r for o, i, r, _ in polygons["records"]]
            cache_write(HEIGHTS, height_subset(byte_ranges(LOD1), keys))
        cache_read(HEIGHTS, LOD1)


if __name__ == "__main__":
    main()
