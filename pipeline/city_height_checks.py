"""Bounded supplementary checks: Overture building parts and OSM tags in the full city ROI."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path

import requests
from shapely import from_wkb
from shapely.geometry import LineString, Point, Polygon, box

from city_context import tagged_height
from overture import RELEASE, ROI, STAC, partitions, read_roi, scan_partition


PART_STAC = STAC.replace("/building/", "/building_part/")
CHECK_CACHE = f"city-height-checks-{RELEASE}.json"
MAP = "https://api.openstreetmap.org/api/0.6/map.json"
MAX_MAP_BYTES = 12 * 1024**2  # uncompressed across all new requests, never a regional planet extract


def check_parts(buildings):
    assets, src = partitions(PART_STAC)
    rows, scans = [], []
    for asset in assets:
        selected, scan = scan_partition(*asset, building_part=True)
        rows.extend(selected)
        scans.append(scan)
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Duplicate Overture building_part IDs")
    roi = box(*ROI)
    parents = {r["id"] for r in buildings}
    within = [r for r in rows if from_wkb(r["wkb"]).intersects(roi)]
    numeric = [r for r in within if (r["height"] or 0) > 0 or (r["num_floors"] or 0) > 0]
    return {**src, "partitions": scans, "bbox_rows": len(rows), "exact_roi_rows": len(within),
            "nonnull_height": sum(r["height"] is not None for r in within),
            "nonnull_num_floors": sum(r["num_floors"] is not None for r in within),
            "features_with_positive_height_or_floors": len(numeric),
            "numeric_parts_with_roi_parent_id": sum(r["building_id"] in parents for r in numeric),
            "status": "ok" if within else "verified_empty",
            "height_scope": "A part height describes that part, not the height of its entire parent footprint."}, numeric


def map_strips(inner):
    w, s, e, n = ROI
    sw, ww, nn, ee = inner  # cached OSM bbox is S,W,N,E
    if not (w <= ww < ee <= e and s <= sw < nn <= n):
        raise ValueError("Expected the cached OSM map bbox inside the full Overture ROI")
    return [b for b in [(w, s, ww, n), (ee, s, e, n), (ww, s, ee, sw), (ww, nn, ee, n)]
            if b[0] < b[2] and b[1] < b[3]]


def check_osm(raw, buildings):
    roi = box(*ROI)
    cached = raw["city_source"]
    inner = cached["bbox_swne"]
    strips = map_strips(inner)
    # Stage 01's /map cache includes parts, whereas its Overpass fallback
    # queries building=* only. Never count that fallback as complete coverage.
    indexed = {}
    reused = cached["url"].startswith(MAP + "?")
    if reused:
        indexed.update(((e["type"], e["id"]), e) for e in raw["elements"])
    else:
        s, w, n, e = inner
        strips.append((w, s, e, n))
    pulls, total = [], 0
    for bounds in strips:
        with requests.get(MAP, params={"bbox": ",".join(map(str, bounds))}, stream=True,
                          timeout=(10, 45), headers={"User-Agent": "AyeletHaCarmel3D/1.0"}) as response:
            response.raise_for_status()
            body = bytearray()
            for chunk in response.iter_content(64 * 1024):
                total += len(chunk)
                if total > MAX_MAP_BYTES:
                    raise ValueError("Refusing to exceed the supplementary OSM map byte budget")
                body.extend(chunk)
            for el in json.loads(body)["elements"]:
                key = (el["type"], el["id"])
                if el["version"] >= indexed.get(key, {}).get("version", 0):
                    indexed[key] = el
            pulls.append({"url": response.url, "bbox_wsen": bounds, "decoded_bytes": len(body)})

    nodes = {i: (el["lon"], el["lat"]) for (typ, i), el in indexed.items() if typ == "node"}
    refs = {s["record_id"].split("@")[0]: r for r in buildings for s in r["sources"]
            if s.get("dataset") == "OpenStreetMap" and not s.get("property") and s.get("record_id")}
    records, kinds, unresolved = [], Counter(), []
    for (typ, i), el in indexed.items():
        tags = el.get("tags", {})
        h, hs = tagged_height(tags)
        if h is None:
            continue
        ref = typ[0] + str(i)
        if typ == "node":
            inside = roi.covers(Point(*nodes[i]))
        elif typ == "way" and len(el["nodes"]) > 1 and all(n in nodes for n in el["nodes"]):
            line = LineString([nodes[n] for n in el["nodes"]])
            inside = (Polygon(line.coords) if line.is_ring else line).intersects(roi)
        elif ref in refs:
            inside = from_wkb(refs[ref]["wkb"]).intersects(roi)
        else:
            unresolved.append(ref)
            continue
        if not inside:
            continue
        kind = ("part" if tags.get("building:part") not in (None, "no") else
                "building" if tags.get("building") not in (None, "no") else "other")
        kinds[kind] += 1
        if kind == "other":
            continue
        records.append({"ref": ref, "kind": kind, "version": el["version"], "timestamp": el["timestamp"],
                        "height": tags.get("height"), "building:levels": tags.get("building:levels"),
                        "height_m": h, "height_source": hs, "matched_overture_id": refs.get(ref, {}).get("id")})
    summary = {"bbox_wsen": ROI, "osm_license": "ODbL-1.0", "coverage": "OSM map API node/way window semantics",
               "cached_full_map_reused": reused, "cached_bbox_swne": inner if reused else None,
               "supplementary_map_requests": pulls, "supplementary_decoded_bytes": total,
               "positive_numeric_by_feature_kind": dict(kinds), "unresolved_roi_membership_refs": unresolved,
               "building_and_part_records": len(records)}
    return summary, records


def read_checks(raw_dir):
    path = raw_dir / CHECK_CACHE
    if not path.exists():
        raise FileNotFoundError(f"Missing supplementary ROI evidence: run pipeline/city_height_checks.py ({path})")
    data = json.loads(path.read_text(encoding="utf-8"))
    if data["source"]["building_part"]["collection"] != PART_STAC or data["source"]["osm"]["bbox_wsen"] != ROI:
        raise ValueError("Invalid supplementary city height cache")
    return data


def describe_checks(check, buildings, raw):
    tagged = check["osm_tags"]
    native = {el["type"][0] + str(el["id"]): el.get("tags", {}) for el in raw["elements"]}
    release = {r["id"]: r for r in buildings}
    same = [r for r in tagged if tagged_height(native.get(r["ref"], {})) == (r["height_m"], r["height_source"])]
    copied = [r for r in tagged if r["matched_overture_id"] in release and
              any(s.get("record_id") == f"{r['ref']}@{r['version']}" for s in release[r["matched_overture_id"]]["sources"])]
    return {**check["source"], "osm": {**check["source"]["osm"],
            "stage_02_direct_osm_acquired_utc": raw["city_source"]["acquired_utc"],
            "positive_numeric_by_feature_kind": {k: check["source"]["osm"]["positive_numeric_by_feature_kind"].get(k, 0)
                                                 for k in ("building", "part", "other")},
            "same_numeric_evidence_in_direct_osm": len(same), "same_osm_version_in_release": len(copied),
            "new_or_changed_numeric_osm_refs": sorted(r["ref"] for r in tagged if r not in same),
            "interpretation": "The same OSM way/version in Overture is not independent height evidence."}}


def fetch_checks(raw_dir, provenance):
    path = raw_dir / CHECK_CACHE
    if not path.exists():
        buildings = read_roi(raw_dir)["records"]
        part, parts = check_parts(buildings)
        osm, tags = check_osm(json.loads((raw_dir / "osm-tirat-carmel.json").read_text(encoding="utf-8")), buildings)
        source = {"acquired_utc": datetime.now(timezone.utc).isoformat(), "building_part": part, "osm": osm}
        pending = path.with_suffix(".pending")
        pending.write_text(json.dumps({"source": source, "parts": parts, "osm_tags": tags}, allow_nan=False,
                                      ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        pending.replace(path)
    data = read_checks(raw_dir)
    provenance["sources"][path.name] = data["source"]
    print(f"[Supplementary height checks] {data['source']['building_part']['exact_roi_rows']} Overture parts, "
          f"{len(data['osm_tags'])} OSM buildings/parts with numeric tags in the full ROI")


if __name__ == "__main__":
    fetch_checks(Path(__file__).parent / "raw", {"sources": {}})
