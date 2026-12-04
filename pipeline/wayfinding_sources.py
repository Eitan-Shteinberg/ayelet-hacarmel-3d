"""Refresh the small, attributed evidence subset used by the offline Nearby exporter.

Run deliberately after stage 01, review changes, then run wayfinding.py. Never
refresh public data from the viewer or regular build. A failed request leaves
the last snapshot untouched. No OSM contributor/user metadata is retained.
"""
import gzip
import json
from datetime import datetime, timezone
from pathlib import Path

import requests


HERE = Path(__file__).resolve().parent
SNAPSHOT = HERE / "wayfinding-evidence.json.gz"
API = "https://api.openstreetmap.org/api/0.6"
CKAN = "https://data.gov.il/api/3/action/datastore_search"
SIGNALS = "77c61c20-8bcb-45d9-98b3-5623375e5b33"
STOPS = "e873e6a2-66c1-494f-a677-f5e77348edb0"
NORTH = "34.960,32.769,34.965,32.795"
LANDMARK_IDS = {309210383, 288834436, 231009456, 370440345, 1198666564,
                183581531, 1553679220, 1001011075, 309053387, 1000904203, 638294876}
DESTINATION_NODES = (1803063002, 6088409368, 1802982247, 2923878193)
TAG_KEYS = {"highway", "ref", "name", "name:en", "name:he", "area", "oneway",
            "service", "vehicle", "motor_vehicle", "motorcar", "access", "construction",
            "proposed", "building", "amenity", "shop", "tourism", "public_transport",
            "railway", "object:street", "gtfs:stop_code:IL-MOT"}


def compact_tags(e):
    return {k: v for k, v in sorted(e.get("tags", {}).items())
            if k in TAG_KEYS or k.endswith(":conditional") or k.startswith("construction:")}


def get(url, params=None):
    r = requests.get(url, params=params, timeout=(6, 25), headers={
        "User-Agent": "AyeletHaCarmel3D/1.0 (bounded public wayfinding evidence)"})
    r.raise_for_status()
    return r.json()


def refresh():
    raw = json.loads((HERE / "raw" / "osm-tirat-carmel.json").read_bytes())
    local = {e["id"]: e for e in raw["elements"] if e["type"] == "way" and
             (e.get("tags", {}).get("highway") or e["id"] in LANDMARK_IDS)}
    nodes = {e["id"]: e for e in raw["elements"] if e["type"] == "node"}
    # One road corridor north of the local extract, not an extract of Haifa's POIs.
    north = get(API + "/map.json", {"bbox": NORTH})["elements"]
    extra = {e["id"]: e for e in north if e["type"] == "way" and
             (e.get("tags", {}).get("ref") == "4" and e["tags"].get("highway") == "trunk"
              or e.get("tags", {}).get("name:en") == "Herzl" and e["tags"].get("highway") == "tertiary")}
    for e in north:
        if e["type"] == "node":
            nodes.setdefault(e["id"], e)
    ways = {**extra, **local}
    ids = {i for w in ways.values() for i in w["nodes"]}
    arrivals = []
    for i in DESTINATION_NODES:
        n, = get(f"{API}/node/{i}.json")["elements"]
        if n["type"] != "node" or n["id"] != i:
            raise ValueError(f"Unexpected public stop lookup for {i}")
        nodes[i] = n
        ids.add(i)
        arrivals.append([i, n["version"], compact_tags(n)])

    def records(resource, filters, fields):
        data = get(CKAN, {"resource_id": resource, "filters": json.dumps(filters),
                          "fields": ",".join(fields), "limit": 16})["result"]["records"]
        return [{k: row[k] for k in fields} for row in data]

    signals = records(SIGNALS, {"CITYCODE": 2100}, ("JUNCTION", "STREETROAD", "X", "Y"))
    stops = records(STOPS, {"StationId": [42656, 49985, 46216]}, ("StationId", "Lat", "Long"))
    if len(stops) != 3 or len(signals) < 4 or not LANDMARK_IDS <= local.keys():
        raise ValueError("Incomplete OSM/MoT evidence; keeping the last snapshot")
    evidence = {
        "attribution": "© OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright",
        "verified_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "local_source": raw["city_source"], "north_source": f"{API}/map.json?bbox={NORTH}",
        "north_way_ids": sorted(extra), "local_way_ids": sorted(local),
        "ways": [[i, ways[i]["version"], ways[i]["nodes"], compact_tags(ways[i])] for i in sorted(ways)],
        "nodes": [[i, nodes[i]["lon"], nodes[i]["lat"]] for i in sorted(ids)],
        "arrival_tags": arrivals, "mot_signals": sorted(signals, key=lambda x: x["Y"]),
        "mot_stops": sorted(stops, key=lambda x: x["StationId"]),
        "mot_resources": {"signals": SIGNALS, "stops": STOPS},
    }
    new = gzip.compress(json.dumps(evidence, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
    pending = SNAPSHOT.with_suffix(".pending")
    pending.write_bytes(new)
    pending.replace(SNAPSHOT)
    print(f"Captured {len(ways)} ways, {len(ids)} nodes; {len(new):,} bytes")


if __name__ == "__main__":
    try:
        refresh()
    except (OSError, KeyError, ValueError, requests.RequestException) as exc:
        raise SystemExit(f"Wayfinding evidence not refreshed; last snapshot preserved: {exc}") from exc
