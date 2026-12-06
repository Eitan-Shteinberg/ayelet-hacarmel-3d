"""Refresh the pinned municipal evidence, not public assets. No editor, personal or access fields are saved."""
from datetime import datetime, timezone
import json

from pyproj import Transformer
import requests
from shapely.geometry import LineString, Point, Polygon, box

from building_truth import EVIDENCE, FINAL, MUNICIPALITY, registry_url
from city_context import area_rel, nonstanding, tagged_height, valid_polygons
from overture import ROI


ADDRESS_LAYER = "https://services9.arcgis.com/YHLZihrmjYRMHnll/arcgis/rest/services/כתובות/FeatureServer/0"
MAP_URL = "https://api.openstreetmap.org/api/0.6/map.json?bbox=" + ",".join(map(str, ROI))
CORE = "_id project_id building_id designation_id certification_status".split()
BUILDING = ("X Y building_street building_address_number floors_above_ground building_area building_count "
            "designation_count project_halted").split()
FILING = ("building_info_last_update designation_info_last_update project_general_last_update residential_units "
          "building_area floors_above_ground building_migrash").split()
CERTS = {"שלב א": "a", FINAL: "b", "שלב מקדמי": "pre"}


def get(url, params=None):
    response = requests.get(url, params=params, timeout=(10, 45), headers={"User-Agent": "AyeletHaCarmel3D/1.0"})
    response.raise_for_status()
    return response.json()


def registry():
    fields = {*CORE, *BUILDING, *FILING, "municipality_name",
              *(f"certificate_{k}_{s}" for k in ("date", "energy") for s in CERTS.values())}
    url = registry_url(municipality_name=MUNICIPALITY)
    data = get(url, {"fields": ",".join(sorted(fields)), "sort": "_id asc", "limit": 500})
    if not data["success"] or not data["result"]["records"]:
        raise ValueError("No verified municipal response")
    rows = []
    for r in data["result"]["records"]:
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
        if stage in CERTS:
            row["certificate_date"] = r["certificate_date_" + CERTS[stage]]
            if r["project_id"] in (5745, 8391):
                row["energy"] = r["certificate_energy_" + CERTS[stage]]
        rows.append(row)
    if len(rows) != data["result"]["total"] or len({r["_id"] for r in rows}) != len(rows):
        raise ValueError("Truncated or duplicate registry rows")
    return url, rows


def addresses(rows):
    """Ordinary public address labels only, not geometry of approaches, unit/entrance letters, etc."""
    checks = {"layer": ADDRESS_LAYER, "item": "https://www.arcgis.com/home/item.html?id=ddad09d2325c4043b2f07f734308dafa",
              "publisher": "Israel Land Enforcement Authority", "matches": [], "no_exact_address": []}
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
    return checks


def osm_check(rows):
    data = get(MAP_URL)
    els = data["elements"]
    tf = Transformer.from_crs(4326, 2039, always_xy=True)
    nodes = {e["id"]: tf.transform(e["lon"], e["lat"]) for e in els if e["type"] == "node"}
    window = Polygon([tf.transform(*p) for p in box(*ROI).exterior.coords])
    points = [Point(r["X"], r["Y"]) for r in rows if r["X"] is not None and r["Y"] is not None]
    lines = {e["id"]: LineString([nodes[n] for n in e["nodes"]]) for e in els
             if e["type"] == "way" and len(e["nodes"]) >= 2}
    check = {"checked_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "url": MAP_URL, "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors",
             "attribution_url": "https://www.openstreetmap.org/copyright", "building_count": 0,
             "height_count": 0, "levels_count": 0, "roof_shape_count": 0, "construction_areas": 0,
             "entrance_tag_count": sum(e.get("tags", {}).get("entrance") not in (None, "no") for e in els),
             "checked_footprints": [], "exclusions": [], "standing_refs": []}
    for e in els:
        t = e.get("tags", {})
        if not t or e["type"] == "node":
            continue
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
            if line is None or not line.is_ring:
                continue
            geom = Polygon(line.coords)
        if not geom.intersects(window):
            continue
        status = "nonstanding_tag" if nonstanding(t) else "construction_area" if construction else None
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
            if not status and (not t.get("building") or not (tagged_height(t)[0] or t.get("roof:shape") or near_certificate)):
                continue
            entry = {"ref": ref, "version": e["version"], "timestamp": e["timestamp"],
                     "ring_itm": [[round(x, 2), round(y, 2)] for x, y in p.exterior.coords]}
            if p.interiors:
                entry["holes_itm"] = [[[round(x, 2), round(y, 2)] for x, y in ring.coords] for ring in p.interiors]
            if status:
                check["exclusions"].append({**entry, "reason": status})
            else:
                allowed = ["building", "height", "building:levels", "roof:shape"]
                if near_certificate:
                    allowed += ["addr:street", "addr:housenumber"]
                check["checked_footprints"].append({**entry, "tags": {k: t[k] for k in allowed if k in t}})
    return check


def main():
    url, rows = registry()
    completed = [r for r in rows if r["certification_status"] == FINAL]
    # Section/page references were checked against the original PDF (not inferred from the model).
    evidence = {"schema": 1, "acquired_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "source_url": url, "total": len(rows), "records": rows,
                "address_check": addresses(completed), "osm": osm_check(completed),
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
    EVIDENCE.write_text(json.dumps(evidence, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Pinned {len(rows)} municipal records; {len(completed)} at Stage B.")


if __name__ == "__main__":
    main()
