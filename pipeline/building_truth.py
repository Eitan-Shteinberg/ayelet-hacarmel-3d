"""Bounded, offline building evidence. Certification describes floors, not a roof elevation."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import json
from math import isfinite
from pathlib import Path
from urllib.parse import quote

from shapely import STRtree
from shapely.geometry import Point, Polygon
from city_context import nonstanding, tagged_height


EVIDENCE = Path(__file__).with_name("building-truth-evidence.json")
API = "https://data.gov.il/api/3/action/datastore_search?resource_id=7f467a30-58cd-44b5-86f0-d570cc7d25ad"
MUNICIPALITY = "טירת כרמל"
FINAL = "שלב ב"
M_PER_FLOOR = 3.1


def registry_url(**filters):
    return API + "&filters=" + quote(json.dumps(filters, ensure_ascii=False, separators=(",", ":")))


def read_evidence():
    evidence = json.loads(EVIDENCE.read_text(encoding="utf-8"))
    rows = evidence["records"]
    if (evidence["source_url"] != registry_url(municipality_name=MUNICIPALITY)
            or len({r["_id"] for r in rows}) != len(rows) or len(rows) != evidence["total"]):
        raise ValueError("Incomplete or incorrect municipal SI 5281 evidence")
    return evidence


def permit_fields(evidence, pid):
    row, = [r for r in evidence["records"] if r["project_id"] == pid]
    return {"si5281_pid": pid, "reported_floors": row["floors_above_ground"],
            "reported_units": row["residential_units"], "reported_area_sqm": row["building_area"],
            "filing_stage": row["certification_status"], "certificate_date": row["certificate_date"],
            "energy_rating": row["energy"],
            "updated": row["project_general_last_update"],
            "building_updated": row["building_info_last_update"],
            "designation_updated": row["designation_info_last_update"],
            "source_url": registry_url(project_id=pid)}


def street(s):
    return "".join(c for c in (s or "") if c.isalnum())


def dated_certificate(value):
    try:
        return datetime.strptime(value, "%d/%m/%Y").year > 1
    except (TypeError, ValueError):
        return False


def apply_building_truth(osm, origin, evidence):
    """Join *original* polygons before either box fitting or GLB triangulation (Stage 04).

    Only the current map's versioned footprints/explicit addresses or independent
    government address labels count. Nearby streets and interpolated numbers do not.
    """
    e0, n0 = origin["E0"], origin["N0"]

    def poly(feature):
        def ring(coords):
            return [(x-e0, y-n0) for x, y in coords]
        return Polygon(ring(feature["ring_itm"]), [ring(h) for h in feature.get("holes_itm", [])])

    def point(x, y):
        return Point(x-e0, y-n0)

    source = evidence["osm"]
    areas = [poly(a) for a in source["exclusions"]]
    area_tree = STRtree(areas)
    excluded_refs = {a["ref"] for a in source["exclusions"]}
    standing = set(source["standing_refs"])
    observed = defaultdict(list)
    for f in source["checked_footprints"]:
        observed[f["ref"]].append((f, poly(f)))
    kept, polys, mapped = [], [], []
    withheld, existence, numeric = Counter(), Counter(), Counter()
    for b in osm["buildings"]:
        p = Polygon(b["ring"], b.get("holes"))
        refs = {b.get("osm_ref"), *b.get("upstream_osm_refs", [])}
        refs.discard(None)
        reason = ("nonstanding_tag" if refs & excluded_refs or nonstanding({"building": b.get("btype", "")}) else
                  next((source["exclusions"][i]["reason"] for i in area_tree.query(p, predicate="intersects")
                        if p.intersection(areas[i]).area / p.area >= .5), None))
        if reason:
            withheld[reason] += 1
            continue
        kept.append(b)
        polys.append(p)
        if refs:
            existence["confirmed_osm_ref" if refs <= standing else "unresolved_osm_ref"] += 1
        current = [f for ref in refs for f, shape in observed[ref]
                   if p.intersection(shape).area / p.union(shape).area >= .95]
        f = current[0] if len(refs) == len(current) == 1 else None
        mapped.append(f)
        if not f:
            continue
        tags = f["tags"]
        height, source_tag = tagged_height(tags)
        if height is not None:
            # Do not displace an independently mapped metric height with floors.
            if source_tag == "osm_height" or b["height_source"] not in ("osm_height", "overture_height"):
                same = b["height_source"] == source_tag and abs(b["height_m"]-height) < .01
                numeric["confirmed" if same else "updated"] += 1
                b.update(height_m=height, height_source=source_tag,
                         osm_evidence={k: tags[k] for k in ("height", "building:levels") if k in tags})
        if tags.get("roof:shape"):
            b.update(roof_shape=tags["roof:shape"], roof_shape_source="osm")
    osm["buildings"] = kept
    index = STRtree(polys)
    completed, claims = [], defaultdict(list)
    for r in evidence["records"]:
        if r["certification_status"] != FINAL:
            continue
        pid, bid = r["project_id"], r["building_id"]
        floors = r["floors_above_ground"]
        audit = {"project_id": pid, "building_id": bid, "floors": floors, "source_url": registry_url(building_id=bid)}
        completed.append(audit)
        if (not dated_certificate(r.get("certificate_date")) or r.get("project_halted") != "הבדיקה בוצעה"
                or any(not isinstance(v, (int, float)) or not isfinite(v)
                       for v in (floors, r.get("building_area"), r.get("X"), r.get("Y")))
                or floors <= 0 or r["building_area"] <= 0 or r.get("designation_count") != 1):
            audit["decision"] = "incomplete_or_multi_designation"
            continue
        pt = point(r["X"], r["Y"])
        # Metre-rounded ITM registry points can fall just outside a mapped wall.
        # Reject even a second nearby candidate rather than ranking by centroid.
        hits = index.query(pt, predicate="dwithin", distance=2)
        if len(hits) != 1:
            audit["decision"] = "ambiguous_footprint" if len(hits) else "outside_footprint_tolerance"
            continue
        i = hits[0]
        b, p = kept[i], polys[i]
        refs = [ref for ref in [b.get("osm_ref"), *b.get("upstream_osm_refs", [])] if ref]
        current = mapped[i]
        if refs and not current:
            audit["decision"] = "current_footprint_not_verified"
            continue
        tags = current["tags"] if current else {}
        number, name = r["building_address_number"], street(r["building_street"])
        exact_osm = number == tags.get("addr:housenumber") and name == street(tags.get("addr:street", ""))
        address_points = [a for a in evidence["address_check"]["matches"] if a["building_id"] == bid]
        address = address_points[0] if len(address_points) == 1 else None
        exact_gov = (address is not None and str(address["number"]) == number
                     and street(address["street"]).removeprefix("ה") == name.removeprefix("ה")
                     and p.covers(point(*address["point_itm"])))
        if (not name or not number or not (exact_osm or exact_gov) or address_points and not exact_gov
                or tags.get("addr:housenumber") and tags["addr:housenumber"] != number
                or tags.get("addr:street") and street(tags["addr:street"]).removeprefix("ה") != name.removeprefix("ה")):
            audit["decision"] = "no_exact_address"
            continue
        # Gross building area is not footprint area. Screen for obviously
        # incompatible floor plates, not identical plates or a scale factor.
        ratio = r["building_area"] / (floors * p.area)
        if not .60 <= ratio <= 1.40:
            audit["decision"] = "floor_area_inconsistent"
            continue
        audit.update(edge_distance_m=round(p.distance(pt), 1), floor_area_ratio=round(ratio, 2))
        if current:
            ref = current["ref"]
            typ = "way" if ref.startswith("w") else "relation"
            audit["osm_url"] = f"https://www.openstreetmap.org/{typ}/{ref[1:]}"
        if exact_gov:
            audit["address_objectid"] = address_points[0]["objectid"]
        claims[i].append((audit, r, tags))

    for i, rows in claims.items():
        b = kept[i]
        for audit, r, tags in rows:
            if len(rows) != 1:
                audit["decision"] = "duplicate_identity"
                continue
            floors = r["floors_above_ground"]
            estimate = round(floors * M_PER_FLOOR, 2)
            hs = b["height_source"]
            audit["osm_id"] = b["id"]
            if tags.get("building:levels"):
                audit["mapped_levels"] = tags["building:levels"]
            if hs in ("osm_height", "overture_height"):
                audit.update(decision="direct_height_retained", height_minus_estimate_m=round(b["height_m"]-estimate, 2))
            elif hs in ("osm_levels", "overture_floors") and abs(b["height_m"] - estimate) > .01:
                audit["decision"] = "mapped_floors_conflict"
            else:
                audit["decision"] = "corroborated_floors" if hs in ("osm_levels", "overture_floors") else "fitted_floors"
                b.update(height_m=estimate, height_source="si5281_floors")
            b["si5281_building_id"] = r["building_id"]
    summary = {"acquired_utc": evidence["acquired_utc"], "source_url": evidence["source_url"],
               "address_layer_url": evidence["address_check"]["layer"],
               "row_count": len(evidence["records"]), "stage_counts": dict(Counter(
                   r["certification_status"] or "unreported" for r in evidence["records"])),
               "completed": completed, "m_per_floor": M_PER_FLOOR,
               "addressed_stage_a": [
                   {"street": r["building_street"], "number": r["building_address_number"],
                    "floors": r["floors_above_ground"], "source_url": registry_url(building_id=r["building_id"])}
                   for r in evidence["records"] if r["certification_status"] == "שלב א" and r.get("building_street")
                   and r.get("building_address_number")],
               "osm": {k: v for k, v in source.items() if k not in ("checked_footprints", "exclusions", "standing_refs")},
               "plan": evidence["plan"]}
    summary["osm"]["withheld"] = dict(withheld)
    summary["osm"]["retained_ref_check_before_scene_filter"] = dict(existence)
    summary["osm"]["numeric_comparison_before_si5281"] = dict(numeric)
    return summary


def reconcile_rendered(summary, boxes, scene):
    polygons = scene.metadata["complex_buildings"] if scene is not None else []
    linked = {b["si5281_building_id"] for b in [*boxes, *polygons] if "si5281_building_id" in b}
    for audit in summary["completed"]:
        if "osm_id" in audit and audit["building_id"] not in linked:
            audit.pop("osm_id")
            audit["decision"] = "not_rendered"
    return summary


def validate_building_truth(city, rendered, permits, evidence):
    errors = []
    audit = city.get("building_truth", {})
    rows = {r["building_id"]: r for r in evidence["records"] if r["certification_status"] == FINAL}
    matches = {r["building_id"]: r for r in audit.get("completed", [])}
    if (matches.keys() != rows.keys() or audit.get("stage_counts") != dict(Counter(
            r["certification_status"] or "unreported" for r in evidence["records"]))):
        errors.append("Municipal registry stages or completed evidence inventory changed")
    linked = {b["si5281_building_id"]: b for b in rendered if "si5281_building_id" in b}
    expected = {bid for bid, a in matches.items() if "osm_id" in a}
    if (set(linked) != expected or sum("si5281_building_id" in b for b in rendered) != len(expected)
            or any(b["height_source"] == "si5281_floors" and "si5281_building_id" not in b for b in rendered)):
        errors.append("Delivered SI 5281 join disagrees with completed building identity")
    for bid in expected & linked.keys() & rows.keys():
        a, b = matches[bid], linked[bid]
        fitted = a["decision"] in ("fitted_floors", "corroborated_floors")
        if (b["osm_id"] != a["osm_id"] or fitted != (b["height_source"] == "si5281_floors")
                or fitted and abs(b.get("h", b.get("height_m")) - rows[bid]["floors_above_ground"]*M_PER_FLOOR) > .01):
            errors.append(f"Incorrect delivered building height or source for SI 5281 building {bid}")
    for pid in (5745, 8391):
        fields = permit_fields(evidence, pid)
        items = [p for p in permits if p.get("si5281_pid") == pid]
        if len(items) != 1 or any(items[0].get(k) != v for k, v in fields.items()):
            errors.append(f"Permit registry does not reflect source record {pid}")
    return errors
