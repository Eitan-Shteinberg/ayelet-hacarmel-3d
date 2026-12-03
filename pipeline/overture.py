"""Acquire just the city ROI from the pinned Overture buildings release (stage 01)."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

import duckdb
import requests


RELEASE = "2026-11-18.0"
STAC = f"https://stac.overturemaps.org/{RELEASE}/buildings/building/collection.json"
ROI = [34.938, 32.733, 34.990, 32.772]  # west, south, east, north
CACHE = f"overture-buildings-{RELEASE}-roi.json"
ATTRIBUTION = "https://docs.overturemaps.org/attribution/#buildings"
SCAN_LIMIT = 32 * 1024**2
ROOF_FIELDS = ("roof_shape", "roof_height", "roof_orientation", "roof_direction")


def intersects_roi(bounds):
    w, s, e, n = bounds
    return w <= ROI[2] and e >= ROI[0] and s <= ROI[3] and n >= ROI[1]


def partitions(collection_url=STAC):
    def get(url):
        response = requests.get(url, timeout=(10, 30))
        response.raise_for_status()
        return response.json()

    collection = get(collection_url)
    links = [l["href"] for l in collection["links"] if l["rel"] == "item"]
    # Extent zero is the world union, not a file. Verify the one-to-one
    # partition extent count, then cross-check the actual linked item bboxes.
    extents = collection["extent"]["spatial"]["bbox"]
    # A single global file has only one bbox, serving as both union and item.
    if len(links) != 1 or len(extents) != 1:
        extents = extents[1:]
    if len(links) != len(extents) or len(links) != collection["partition:file_count"]:
        raise ValueError("Incomplete Overture STAC partition extent inventory")
    hits = [i for i, bounds in enumerate(extents) if intersects_roi(bounds)]
    verify = {j for i in hits for j in (i - 1, i, i + 1) if 0 <= j < len(links)}
    checked, assets = [], []
    for i in sorted(verify):
        item = get(links[i])
        if item["bbox"] != extents[i]:
            raise ValueError(f"STAC extent disagrees with item {links[i]}")
        checked.append({"url": links[i], "bbox": item["bbox"], "intersects": i in hits})
        if i in hits:
            asset = item["assets"]["aws"]
            assets.append((asset["href"], asset["file:size"], item["properties"]["num_row_groups"]))
    return assets, {"collection": collection_url, "release": RELEASE, "bbox_wsen": ROI,
                    "license": collection["license"], "attribution_url": ATTRIBUTION,
                    "partition_extents_checked": len(extents), "items_verified": checked}


def scan_partition(url, file_size, group_count, *, building_part=False):
    with duckdb.connect() as con:
        con.execute("""
            INSTALL httpfs;
            LOAD httpfs;
            SET auto_fallback_to_full_download=false;
            SET force_download=false;
            SET force_download_threshold=0;
            SET disable_parquet_prefetching=true;
            SET enable_geoparquet_conversion=false;
            SET threads=1;
            CALL enable_logging('HTTP');
        """)
        # Inspect only the footer first. Explicit file-row ranges give the
        # scanner an independent pruning key, even with nested bbox columns.
        groups = con.execute("""
            SELECT row_group_id, max(row_group_num_rows), sum(total_compressed_size),
                max(stats_min_value) FILTER (WHERE path_in_schema='bbox, xmin'),
                max(stats_min_value) FILTER (WHERE path_in_schema='bbox, ymin'),
                max(stats_max_value) FILTER (WHERE path_in_schema='bbox, xmax'),
                max(stats_max_value) FILTER (WHERE path_in_schema='bbox, ymax')
            FROM parquet_metadata(?) GROUP BY row_group_id ORDER BY row_group_id
        """, [url]).fetchall()
        if len(groups) != group_count:
            raise ValueError("Parquet row-group count differs from STAC")
        selected, ranges, offset, budget = [], [], 0, 0
        for i, count, size, *bounds in groups:
            if None in bounds:
                raise ValueError("Cannot bound Overture scan: missing row-group bbox statistics")
            if intersects_roi(list(map(float, bounds))):
                selected.append(i)
                ranges.append(f"file_row_number BETWEEN {offset} AND {offset + count - 1}")
                budget += size
            offset += count
        if budget > SCAN_LIMIT or budget >= file_size:
            raise ValueError(f"Refusing unbounded Overture scan ({budget:,} candidate bytes)")
        schema = {row[0] for row in con.execute("DESCRIBE SELECT * FROM read_parquet(?)", [url]).fetchall()}
        roof_fields = [f for f in ROOF_FIELDS if f in schema]
        records = []
        if ranges:
            w, s, e, n = ROI
            attributes = "NULL, NULL, building_id" if building_part else "class, subtype, NULL"
            rows = con.execute(f"""
                SELECT id, hex(geometry), height, num_floors, {attributes},
                       is_underground, names."primary", sources {''.join(', ' + f for f in roof_fields)}
                FROM read_parquet(?, file_row_number=true)
                WHERE ({" OR ".join(ranges)})
                  AND bbox.xmin <= ? AND bbox.xmax >= ? AND bbox.ymin <= ? AND bbox.ymax >= ?
                ORDER BY id
            """, [url, e, w, n, s]).fetchall()
            for oid, wkb, height, floors, cls, subtype, parent, underground, name, sources, *roof in rows:
                records.append({"id": oid, "wkb": wkb, "height": height, "num_floors": floors,
                                "class": cls, "subtype": subtype, "is_underground": underground, "name": name,
                                **dict(zip(roof_fields, roof)),
                                "sources": [{k: v for k, v in src.items() if v is not None} for src in sources or []]})
                if building_part:
                    records[-1]["building_id"] = parent
        logs = con.execute("""
            SELECT request.type, response.status, response.headers['Content-Length']
            FROM duckdb_logs_parsed('HTTP') WHERE request.url=?
        """, [url]).fetchall()
        gets = [(status, length) for method, status, length in logs if method == "GET"]
        if not gets or any(status != "PartialContent_206" or length is None for status, length in gets):
            raise ValueError("Could not verify range-only HTTPFS responses")
        return records, {"url": url, "file_bytes": file_size, "row_groups": len(groups),
                         "roof_columns_present_and_selected": roof_fields,
                         "candidate_row_groups": selected, "candidate_compressed_bytes_all_columns": budget,
                         "http_range_gets": len(gets), "http_body_bytes": sum(int(n) for _, n in gets)}


def read_roi(raw_dir):
    path = raw_dir / CACHE
    if not path.exists():
        raise FileNotFoundError(f"Missing Overture ROI. Run pipeline/overture.py or stage 01: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    src = data["source"]
    if (src["collection"] != STAC or src["release"] != RELEASE or src["bbox_wsen"] != ROI
            or src["status"] != ("ok" if data["records"] else "verified_empty")
            or "field_availability" not in src
            or src["bbox_rows"] != len(data["records"])
            or len(data["records"]) != len({r["id"] for r in data["records"]})):
        raise ValueError("Invalid Overture ROI cache; remove it and rerun acquisition")
    for field in ("class", *ROOF_FIELDS):
        availability = src["field_availability"][field]
        selected = [r[field] for r in data["records"] if field in r]
        count = sum(v is not None for v in selected) if availability["column_present"] else None
        if len(selected) != availability["rows_queried"] or count != availability["nonnull"]:
            raise ValueError(f"Cached Overture {field} disagrees with its projected-field inventory")
    return data


def fetch_overture(raw_dir, provenance):
    path = raw_dir / CACHE
    cached = json.loads(path.read_text(encoding="utf-8"))["source"] if path.exists() else None
    if not cached or "field_availability" not in cached:
        if cached and cached.get("collection") == STAC and cached.get("bbox_wsen") == ROI:
            # The pinned release is immutable. A projection upgrade can reuse
            # its already verified STAC inventory, not stale attribute values.
            prefix = f"https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/{RELEASE}/theme=buildings/type=building/part-"
            assets = [(p["url"], p["file_bytes"], p["row_groups"]) for p in cached["partitions"]]
            if any(not u.startswith(prefix) or not u.endswith(".parquet") for u, _, _ in assets):
                raise ValueError("Unexpected URL in cached Overture inventory")
            source = {k: cached[k] for k in ("collection", "release", "bbox_wsen", "license", "attribution_url",
                                             "partition_extents_checked", "items_verified")}
        else:
            assets, source = partitions()
        records, scans = [], []
        for asset in assets:
            rows, stats = scan_partition(*asset)
            records.extend(rows)
            scans.append(stats)
        if len(records) != len({r["id"] for r in records}):
            raise ValueError("Duplicate Overture feature IDs across ROI partitions")
        datasets = Counter()
        licenses = Counter()
        for row in records:
            datasets.update({x.get("dataset", "(unspecified)") for x in row["sources"]})
            licenses.update({x.get("license", "(unspecified)") for x in row["sources"]})
        availability = {}
        for field in ("class", *ROOF_FIELDS):
            present = [r[field] for r in records if field in r]
            in_schema = any(field == "class" or field in s["roof_columns_present_and_selected"] for s in scans)
            availability[field] = {"column_present": in_schema, "rows_queried": len(present),
                                   "nonnull": sum(v is not None for v in present) if in_schema else None}
        source.update(acquired_utc=datetime.now(timezone.utc).isoformat(), duckdb=duckdb.__version__,
                      partitions=scans, bbox_rows=len(records), status="ok" if records else "verified_empty",
                      field_availability=availability,
                      nonnull_height=sum(r["height"] is not None for r in records),
                      nonnull_num_floors=sum(r["num_floors"] is not None for r in records),
                      positive_height=sum((r["height"] or 0) > 0 for r in records),
                      positive_num_floors=sum((r["num_floors"] or 0) > 0 for r in records),
                      rows_by_upstream_dataset=dict(sorted(datasets.items())),
                      rows_by_upstream_license=dict(sorted(licenses.items())))
        raw_dir.mkdir(parents=True, exist_ok=True)
        pending = path.with_suffix(".pending")
        pending.write_text(json.dumps({"source": source, "records": records}, separators=(",", ":"),
                                      ensure_ascii=False, allow_nan=False), encoding="utf-8")
        pending.replace(path)
    src = read_roi(raw_dir)["source"]
    provenance["sources"][path.name] = {**src, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    print(f"[Overture {RELEASE}] {src['bbox_rows']:,} ROI rows; "
          f"{src['nonnull_height']} non-null heights, {src['nonnull_num_floors']} non-null floor counts")


if __name__ == "__main__":
    fetch_overture(Path(__file__).parent / "raw", {"sources": {}})
