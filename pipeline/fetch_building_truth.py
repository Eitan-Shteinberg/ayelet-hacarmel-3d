"""Refresh the pinned municipal evidence, not public assets. No editor, personal or access fields are saved."""
from datetime import datetime, timezone
import gzip
import hashlib
import json
from collections import defaultdict
from math import isfinite
from pathlib import Path

from pyproj import Transformer
import requests
from shapely import from_wkt
from shapely.geometry import LineString, Point, Polygon, box

from building_truth import EVIDENCE, FINAL, MUNICIPALITY, registry_url, street_key
from city_context import area_rel, nonstanding, tagged_height, valid_polygons
from overture import ROI
from standing_refresh import CACHE, disused


ADDRESS_LAYER = "https://services9.arcgis.com/YHLZihrmjYRMHnll/arcgis/rest/services/כתובות/FeatureServer/0"
GOVMAP = "https://www.govmap.gov.il/api/search-service/autocomplete"
PARCEL_LAYER = "https://services8.arcgis.com/JcXY3lLZni6BK4El/arcgis/rest/services/חלקות/FeatureServer/0"
MAP_URL = "https://api.openstreetmap.org/api/0.6/map.json?bbox=" + ",".join(map(str, ROI))
CORE = "_id project_id building_id designation_id certification_status".split()
BUILDING = ("X Y building_street building_address_number floors_above_ground building_area building_count "
            "designation_count project_halted gush helka building_migrash residential_units main_use_name "
            "building_info_last_update designation_info_last_update").split()
FILING = ("building_info_last_update designation_info_last_update project_general_last_update residential_units "
          "building_area floors_above_ground building_migrash").split()
CERTS = {"שלב א": "a", FINAL: "b", "שלב מקדמי": "pre"}


def get(url, params=None):
    response = requests.get(url, params=params, timeout=(10, 45), headers={"User-Agent": "AyeletHaCarmel3D/1.0"})
    response.raise_for_status()
    return response.json()


def has_location(row):
    return all(isinstance(row.get(k), (int, float)) and isfinite(row[k]) for k in ("X", "Y"))


def harduf_number_check(r):
    """Test absence against positive controls in both public indices; a parcel hit is not an address."""
    if (r["_id"], r["project_id"], r["building_id"], r["designation_id"], r["building_street"],
            r["building_address_number"], r["gush"], r["helka"]) != (2005, 2746, 3277, 3978, "הרדוף", "2", "10686", "29"):
        raise ValueError("Harduf registry row changed; review the identity again")
    a = get(ADDRESS_LAYER + "/query", {"f": "json", "where": "SETL_CODE=2100 AND STR_NAME LIKE '%רדוף%'",
             "outFields": "OBJECTID,HOUSE_NUM,STR_NAME", "returnGeometry": "false"})
    if a.get("error") or a.get("exceededTransferLimit") or not a["features"]:
        raise ValueError("Incomplete Harduf public address inventory")
    labels = [f["attributes"] for f in a["features"] if street_key(f["attributes"]["STR_NAME"]) == street_key(r["building_street"])]

    def govmap(query):
        res = requests.post(GOVMAP, json={"searchText": query, "language": "he", "maxResults": 60}, timeout=(10, 30))
        res.raise_for_status()
        data = res.json()
        if data["resultsCount"] != len(data["results"]):
            raise ValueError("Incomplete Harduf GovMap response")
        return data["results"]

    def ids(rows, kind, title):
        return sorted(v["id"] for v in rows if v["type"] == kind and v["text"] == title)

    target = "הרדוף 2 טירת כרמל"
    street_rows = govmap("הרדוף טירת כרמל")
    return dict(checked_utc=datetime.now(timezone.utc).date().isoformat(),
                registry_ids=[r["_id"],r["project_id"],r["building_id"],r["designation_id"]],
                parcel=[int(r["gush"]),int(r["helka"])], layer_label_count=len(labels),
                layer_target_ids=sorted(v["OBJECTID"] for v in labels if v["HOUSE_NUM"] == 2),
                layer_control_8_ids=sorted(v["OBJECTID"] for v in labels if v["HOUSE_NUM"] == 8),
                govmap_street_results=len(street_rows), govmap_street_target_ids=ids(street_rows,"address",target),
                govmap_exact_ids=ids(govmap(target),"address",target),
                govmap_control_8_ids=ids(govmap("הרדוף 8 טירת כרמל"),"address","הרדוף 8 טירת כרמל"),
                govmap_parcel_ids=ids(govmap("10686 29"),"parcel","גוש 10686 חלקה 29"))


def registry():
    fields = {*CORE, *BUILDING, *FILING, "municipality_name",
              *(f"certificate_{k}_{s}" for k in ("date", "energy") for s in CERTS.values())}
    url = registry_url(municipality_name=MUNICIPALITY)
    data = get(url, {"fields": ",".join(sorted(fields)), "sort": "_id asc", "limit": 500})
    if not data["success"] or not data["result"]["records"]:
        raise ValueError("No verified municipal response")
    rows = []
    raw = data["result"]["records"]
    for r in raw:
        stage = r["certification_status"]
        if r["municipality_name"] != MUNICIPALITY:
            raise ValueError("Incorrect municipality")
        keys = set(CORE)
        if stage == FINAL:
            keys.update(BUILDING)
        if stage == "שלב א" and r["building_street"] and r["building_address_number"]:
            keys.update(("building_street", "building_address_number", "floors_above_ground"))
        if r["project_id"] in (5745, 8391):
            keys.update(FILING)
        row = {k: r[k] for k in sorted(keys)}
        if stage == FINAL and has_location(r):
            row["other_registry_ids_within_1m"] = sorted({s["building_id"] for s in raw if s["building_id"] != r["building_id"]
                and has_location(s) and (s["X"]-r["X"])**2 + (s["Y"]-r["Y"])**2 <= 1})
        if stage in CERTS:
            row["certificate_date"] = r["certificate_date_" + CERTS[stage]]
            if r["project_id"] in (5745, 8391):
                row["energy"] = r["certificate_energy_" + CERTS[stage]]
        rows.append(row)
    if len(rows) != data["result"]["total"] or len({r["_id"] for r in rows}) != len(rows):
        raise ValueError("Truncated or duplicate registry rows")
    return url, rows


def addresses(rows, footprints):
    """Ordinary public address labels only, not geometry of approaches, unit/entrance letters, etc."""
    checks = {"layer": ADDRESS_LAYER, "item": "https://www.arcgis.com/home/item.html?id=ddad09d2325c4043b2f07f734308dafa",
              "publisher": "Israel Land Enforcement Authority", "matches": [], "no_exact_address": [],
              "data_last_edit_ms": get(ADDRESS_LAYER, {"f": "json"})["editingInfo"]["dataLastEditDate"],
              "govmap_url": GOVMAP, "govmap": {}, "onsite_address_conflicts": {}}
    tf = Transformer.from_crs(3857, 2039, always_xy=True)
    for r in rows:
        name, num = r["building_street"], r["building_address_number"]
        if not name or not num or not num.isdecimal():
            checks["no_exact_address"].append(r["building_id"])
            continue
        # Allow the Hebrew definite article on the registry/label, not a fuzzy street search.
        spellings = (name, name[1:] if name.startswith("ה") else "ה" + name)
        names = ", ".join("'" + s.replace("'", "''") + "'" for s in spellings)
        data = get(ADDRESS_LAYER + "/query", {"f": "json",
            "where": f"SETL_CODE = 2100 AND HOUSE_NUM = {int(num)} AND STR_NAME IN ({names})",
            "outFields": "OBJECTID,STR_NAME,HOUSE_NUM,ADRPT_EAST,ADRPT_NRTH,DATA_YEAR", "returnGeometry": "false"})
        if data.get("error") or data.get("exceededTransferLimit"):
            raise ValueError("Incomplete public address query")
        found = [f["attributes"] for f in data["features"]]
        if not found:
            checks["no_exact_address"].append(r["building_id"])
        for a in found:
            checks["matches"].append({"building_id": r["building_id"], "objectid": a["OBJECTID"],
                                      "street": a["STR_NAME"], "number": a["HOUSE_NUM"], "year": a["DATA_YEAR"],
                                      "point_itm": [round(a["ADRPT_EAST"], 2), round(a["ADRPT_NRTH"], 2)]})
        # GovMap's ordinary public search. A suggestion, street centroid or fuzzy
        # result is deliberately NOT a number. Save no unrelated search results.
        query = f"{name} {num} {MUNICIPALITY}"
        response = requests.post(GOVMAP, json={"searchText": query, "language": "he", "maxResults": 8},
                                 timeout=(10, 30), headers={"User-Agent": "AyeletHaCarmel3D/1.0"})
        response.raise_for_status()
        matches = []
        reply = response.json()
        if reply["resultsCount"] > len(reply["results"]):
            raise ValueError("Truncated GovMap exact-address lookup")
        for result in reply["results"]:
            if (result.get("type") != "address" or not result["id"].startswith("address|ADDR|") or
                    street_key(result["text"]) != street_key(query)):
                continue
            pt = from_wkt(result["shape"])
            if pt.geom_type != "Point":
                raise ValueError("Unrecognized GovMap address geometry")
            matches.append({"id": result["id"], "point_itm": [round(v, 2) for v in tf.transform(pt.x, pt.y)]})
        checks["govmap"][str(r["building_id"])] = matches
        if not has_location(r):
            continue
        pt = Point(r["X"], r["Y"])
        near = [(f["ref"], Polygon(f["ring_itm"], f.get("holes_itm"))) for f in footprints]
        near = [(ref, p) for ref, p in near if p.distance(pt) <= 20]
        if not near:
            continue
        # Address layer is line geometry; use its authoritative ADRPT point
        # fields, not the centroid/extent of a label's text baseline.
        w, s = (min(p.bounds[i] for ref, p in near)-5 for i in (0, 1))
        e, n = (max(p.bounds[i] for ref, p in near)+5 for i in (2, 3))
        result = get(ADDRESS_LAYER + "/query", {"f": "json", "where": "SETL_CODE = 2100",
            "geometry": f"{w},{s},{e},{n}", "geometryType": "esriGeometryEnvelope", "inSR": 2039,
            "spatialRel": "esriSpatialRelIntersects", "returnGeometry": "false",
            "outFields": "OBJECTID,STR_NAME,HOUSE_NUM,ADRPT_EAST,ADRPT_NRTH"})
        if result.get("error") or result.get("exceededTransferLimit"):
            raise ValueError("Incomplete address contradiction check")
        conflict = defaultdict(list)
        for feature in result["features"]:
            a = feature["attributes"]
            if street_key(a["STR_NAME"]) == street_key(name) and str(a["HOUSE_NUM"]) == num:
                continue
            for ref, p in near:
                if p.covers(Point(a["ADRPT_EAST"], a["ADRPT_NRTH"])):
                    conflict[ref].append(a["OBJECTID"])
        checks["onsite_address_conflicts"][str(r["building_id"])] = dict(conflict)
    checks["number_rechecks"] = {str(r["building_id"]): harduf_number_check(r) for r in rows if r["building_id"] == 3277}
    return checks


def parcels(rows):
    """Query parcel containing the registry point, NOT the given block/parcel as a filter."""
    meta = get(PARCEL_LAYER, {"f": "json"})
    result = {"layer": PARCEL_LAYER, "item": "https://www.arcgis.com/home/item.html?id=0248030b7ba3474eae0f7d21b12c172f",
              "attribution": "Survey of Israel; IsraelData ArcGIS service", "data_last_edit_ms":
              meta["editingInfo"]["dataLastEditDate"], "features": {}, "point_hits": {}}
    fields = "OBJECTID,GUSH_NUM,PARCEL,LOCALITY_N,LEGAL_AREA,SYS_DATE"
    for r in rows:
        if not has_location(r):
            continue
        data = get(PARCEL_LAYER + "/query", {"f": "json", "geometry": f"{r['X']},{r['Y']}",
            "geometryType": "esriGeometryPoint", "inSR": 2039, "outSR": 2039, "outFields": fields,
            "returnGeometry": "true", "spatialRel": "esriSpatialRelIntersects"})
        if data.get("error") or data.get("exceededTransferLimit") or data["spatialReference"]["wkid"] != 2039:
            raise ValueError("Incomplete ITM cadastre query")
        hits = []
        for f in data["features"]:
            a = f["attributes"]
            oid = str(a["OBJECTID"])
            hits.append(oid)
            # The six current points touch single exterior rings. Never silently
            # convert an Esri hole/multipart response into a filled parcel.
            rings = f["geometry"]["rings"]
            if len(rings) == 1:
                result["features"][oid] = {**a, "ring_itm": [[round(x, 2), round(y, 2)] for x, y in rings[0]]}
        result["point_hits"][str(r["building_id"])] = hits
    return result


def osm_check(rows):
    response = requests.get(MAP_URL, timeout=(10, 60), headers={"User-Agent": "AyeletHaCarmel3D/1.0"})
    response.raise_for_status()
    data = response.json()
    els = data["elements"]
    tf = Transformer.from_crs(4326, 2039, always_xy=True)
    nodes = {e["id"]: tf.transform(e["lon"], e["lat"]) for e in els if e["type"] == "node"}
    window = Polygon([tf.transform(*p) for p in box(*ROI).exterior.coords])
    points = [Point(r["X"], r["Y"]) for r in rows if has_location(r)]
    lines = {e["id"]: LineString([nodes[n] for n in e["nodes"]]) for e in els
             if e["type"] == "way" and len(e["nodes"]) >= 2}
    check = {"checked_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"), "bbox_wsen": ROI,
             "response_sha256": hashlib.sha256(response.content).hexdigest(), "http_date": response.headers.get("Date"),
             "url": MAP_URL, "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors",
             "attribution_url": "https://www.openstreetmap.org/copyright", "building_count": 0,
             "height_count": 0, "levels_count": 0, "roof_shape_count": 0, "construction_areas": 0,
             "entrance_tag_count": sum(e.get("tags", {}).get("entrance") not in (None, "no") for e in els),
             "checked_footprints": [], "exclusions": [], "standing_refs": []}
    all_footprints, named_roads = [], []
    outer_members = {m["ref"] for e in els if e["type"] == "relation"
                     and e.get("tags", {}).get("type") == "multipolygon" and e["tags"].get("building")
                     for m in e["members"] if m["type"] == "way" and m["role"] in ("", "outer")}
    for e in els:
        t = e.get("tags", {})
        if not t or e["type"] == "node":
            continue
        if (e["type"] == "way" and t.get("highway") and t.get("name:he", t.get("name"))
                and e["id"] in lines and not t.get("area") == "yes"):
            named_roads.append((t.get("name:he", t.get("name")), e, lines[e["id"]]))
        construction = "construction" in t.get("landuse", "").split(";")
        if not (construction or t.get("building") or any(k.endswith(":building") for k in t)):
            continue
        ref = e["type"][0] + str(e["id"])
        if e["type"] == "relation":
            if t.get("type") != "multipolygon":
                continue
            geom = area_rel(e, lines)
            if geom is None:
                raise ValueError(f"Incomplete thematic multipolygon {ref}")
        else:
            line = lines.get(e["id"])
            if line is None or not line.is_ring or e["id"] in outer_members and not construction:
                continue
            geom = Polygon(line.coords)
        if not geom.intersects(window):
            continue
        status = ("nonstanding_tag" if nonstanding(t) or disused(t) else "construction_area" if construction else None)
        polys = valid_polygons(geom)
        if construction:
            check["construction_areas"] += 1
        if t.get("building") and not status:
            check["standing_refs"].append(ref)
            check["building_count"] += 1
            check["height_count"] += tagged_height({"height": t.get("height")})[1] == "osm_height"
            check["levels_count"] += tagged_height({"building:levels": t.get("building:levels")})[1] == "osm_levels"
            check["roof_shape_count"] += bool(t.get("roof:shape"))
        for p in polys:
            near_certificate = any(p.distance(pt) <= 12 for pt in points)
            if not status and not t.get("building"):
                continue
            entry = {"ref": ref, "version": e["version"], "timestamp": e["timestamp"],
                     "ring_itm": [[round(x, 2), round(y, 2)] for x, y in p.exterior.coords]}
            if p.interiors:
                entry["holes_itm"] = [[[round(x, 2), round(y, 2)] for x, y in ring.coords] for ring in p.interiors]
            if status:
                check["exclusions"].append({**entry, "reason": status})
            else:
                allowed = ["building", "building:use", "height", "building:levels", "roof:shape"]
                if near_certificate:
                    allowed += ["addr:street", "addr:housenumber"]
                entry.update(tags={k: t[k] for k in allowed if k in t}, wholly_in_roi=window.covers(p),
                             incompatible_use=any(t.get(k) not in (None, "", "no") for k in
                                 ("amenity", "shop", "office", "craft", "industrial", "military", "man_made",
                                  "tourism", "historic", "railway", "power", "building:part", "underground"))
                                 or t.get("location") == "underground")
                all_footprints.append(entry)
                if near_certificate or tagged_height(t)[0] or t.get("roof:shape"):
                    check["checked_footprints"].append(entry)
    frontages = {}
    for r in rows:
        if not has_location(r):
            continue
        pt = Point(r["X"], r["Y"])
        names = {}
        for name, road, g in named_roads:
            d = g.distance(pt)
            key = street_key(name)
            if key not in names or names[key]["distance_m"] > d:
                names[key] = {"name": name, "distance_m": round(d, 2), "ref": "w"+str(road["id"]),
                              "version": road["version"], "timestamp": road["timestamp"]}
        frontages[str(r["building_id"])] = sorted(names.values(), key=lambda n: n["distance_m"])[:2]
    snapshot = {"schema": 1, "source": {k: v for k, v in check.items()
                 if k not in ("exclusions", "checked_footprints", "standing_refs")},
                "exclusions": check["exclusions"], "footprints": all_footprints}
    return check, snapshot, frontages


def check_absent_original_refs(snapshot):
    """A map bbox uses node semantics. Never describe an omitted way as deleted without checking it."""
    local = Path(__file__).parent / "work" / "osm-context-local.json"
    city = json.loads(local.read_bytes())
    originals = {r for b in city["buildings"] for r in [b.get("osm_ref"), *b.get("upstream_osm_refs", [])] if r}
    seen = {f["ref"] for f in snapshot["footprints"] + snapshot["exclusions"]}
    missing = sorted(originals-seen)
    if len(missing) > 100:
        raise ValueError("Large original/ref discrepancy; review map window or release before querying history")
    checks = []
    for ref in missing:
        typ = "way" if ref[0] == "w" else "relation"
        url = f"https://api.openstreetmap.org/api/0.6/{typ}/{int(ref[1:])}"
        response = requests.get(url + ".json", timeout=(10, 30), headers={"User-Agent": "AyeletHaCarmel3D/1.0"})
        if response.status_code not in (200, 404, 410):
            response.raise_for_status()
        row = {"ref": ref, "current_url": url + ".json", "http_status": response.status_code,
               "checked_utc": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        if response.status_code != 404:
            versions = get(url + "/history.json")["elements"]
            last = max((v for v in versions if v["type"] == typ and v["id"] == int(ref[1:])), key=lambda v: v["version"])
            visible = last.get("visible", True)
            if visible != (response.status_code == 200):
                raise ValueError("OSM current response disagrees with latest object history")
            row.update(version=last["version"], timestamp=last["timestamp"], visible=visible,
                       history_url=url + "/history.json")
        checks.append(row)
    return {"original_city_source_utc": city["source"]["acquired_utc"], "original_unique_refs": len(originals),
            "overture_release": city["source"]["overture"]["release"], "absent_original_refs": checks}


def main():
    url, rows = registry()
    completed = [r for r in rows if r["certification_status"] == FINAL]
    # Section/page references were checked against the original PDF (not inferred from the model).
    osm, snapshot, frontages = osm_check(completed)
    snapshot["original_ref_check"] = check_absent_original_refs(snapshot)
    evidence = {"schema": 2, "acquired_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "source_url": url, "total": len(rows), "records": rows,
                "address_check": addresses(completed, osm["checked_footprints"]), "osm": osm,
                "parcel_check": parcels(completed), "named_streets": frontages,
                "plan": {"url": "https://apps.land.gov.il/IturTabotData/takanonim/haifa/3050783.pdf",
                         "pages": [6, 12, 13, 14, 24],
                         "scope": "Residential B/C, §§4.1–4.2: 0.00 is the lowest dwelling floor. A pedestrian "
                                  "approach is to be planned, not an observed entrance. Tile cladding covers 50% "
                                  "of roof plan area or an approved equivalent; flat portions may be paved, gravel "
                                  "or green. No as-built roof pitch, material or doorway follows. Appendices 01–03 "
                                  "are guiding, not completed-building evidence."},
                "reviewed_pdfs_sha256": {
                    "takanonim/haifa/3050783.pdf": "2bb0ab9c22aa7df36121e431f76e0f540a3ebc2487603e2773ef4573b338a7f2",
                    "nispachim/haifa/3050783/4_1.pdf": "fdf01775fa3a8ce05fad191b350caf765869da8eaaca221e10ff8a8d24c71ee2",
                    "nispachim/haifa/3050783/4_2.pdf": "d200d6fcdd1f4f5ad45cdd4b8be2578893f162ef50eff3e2fb36349064ac9852",
                    "nispachim/haifa/3050783/4_3.pdf": "43673cf7cacebcabc5d298d626c3968a8030a4057b4abadb872a99cbe5f67300"}}
    CACHE.write_bytes(gzip.compress(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"),
                                              allow_nan=False).encode(), mtime=0))
    EVIDENCE.write_text(json.dumps(evidence, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    print(f"Pinned {len(rows)} municipal records; {len(completed)} at Stage B.")


if __name__ == "__main__":
    main()
