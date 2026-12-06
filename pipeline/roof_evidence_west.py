"""Bounded and offline: audit GBA *ODbL geometry*, never LoD1 heights or imagery.

audit_west_corridor(buildings, origin_itm, blueline_local) accepts the original
standing city polygons, not boxes or GLB envelopes. It returns aggregate counts,
never candidate houses, coordinates, addresses or geometry for the viewer. A
candidate and a gap in the existing mesh are not two independent observations.
Run this module directly to reproduce the audit without running Stage 04.
"""
from collections import Counter, defaultdict
import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely import STRtree, from_wkb, transform
from shapely.affinity import translate
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import unary_union

from building_truth import FINAL, dated_certificate, read_evidence, street
from city_context import area_rel, valid_polygons


HERE = Path(__file__).resolve().parent
WEST_WSEN = (34.952, 32.747, 34.977, 32.763)
RESIDENTIAL = "residential"


def _masks(raw, corridor, project):
    # A positive, fully assembled residential polygon is required. Never use
    # "not on an excluded parcel" as a proxy for ordinary residential use.
    elements = raw["elements"]
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in elements if e["type"] == "node"}
    lines = {e["id"]: LineString([nodes[n] for n in e["nodes"]]) for e in elements
             if e["type"] == "way" and len(e["nodes"]) > 1 and all(n in nodes for n in e["nodes"])}
    residential, other = [], []
    for el in elements:
        tags = el.get("tags", {})
        landuse = tags.get("landuse")
        if not landuse and not (tags.get("amenity") or tags.get("leisure") or tags.get("natural")):
            continue
        if el["type"] == "way":
            line = lines.get(el["id"])
            if line is None or not line.is_ring:
                continue
            g = Polygon(line.coords)
        elif el["type"] == "relation" and tags.get("type") == "multipolygon":
            g = area_rel(el, lines)
            if g is None:
                # No incomplete ring can supply affirmative residential evidence.
                continue
        else:
            continue
        for part in valid_polygons(g):
            p = transform(part, project.transform, interleaved=False)
            if p.intersects(corridor):
                (residential if landuse == RESIDENTIAL else other).append(p.intersection(corridor))
    return unary_union(residential), other


def _completion_checks(truth):
    addresses = defaultdict(list)
    for a in truth["address_check"]["matches"]:
        addresses[a["building_id"]].append(a)
    checks = []
    for r in truth["records"]:
        if (r["certification_status"] != FINAL or not dated_certificate(r.get("certificate_date"))
                or r.get("project_halted") != "הבדיקה בוצעה" or r.get("designation_count") != 1
                or not all(isinstance(r.get(k), (int, float)) and np.isfinite(r[k]) for k in
                           ("X", "Y", "floors_above_ground", "building_area"))
                or min(r["floors_above_ground"], r["building_area"]) <= 0):
            continue
        labels = addresses[r["building_id"]]
        label = None
        if (len(labels) == 1 and r.get("building_street") and r.get("building_address_number")
                and street(r["building_street"]).removeprefix("ה") == street(labels[0]["street"]).removeprefix("ה")
                and str(labels[0]["number"]) == r["building_address_number"]):
            label = Point(*labels[0]["point_itm"])
        checks.append((Point(r["X"], r["Y"]), label, r["building_area"] / r["floors_above_ground"]))
    return checks


def _audit(polygons, corridor, residential, protected, exclusions, existing, checks, mapped_labels=()):
    old, deny, candidates, labels = map(STRtree, (existing, exclusions, polygons, mapped_labels))
    counts = Counter()
    for i, p in enumerate(polygons):
        if not p.intersects(corridor):
            continue
        if not corridor.covers(p):
            reason = "crosses_window_edge"
        elif not residential.covers(p):
            reason = "not_wholly_mapped_residential"
        elif protected.intersects(p):
            reason = "protected_plan_or_buffer"
        elif len(deny.query(p, predicate="intersects")):
            reason = "construction_nonstanding_or_nonresidential_area"
        elif p.geom_type != "Polygon" or not p.is_valid or not 25 <= p.area <= 1600:
            reason = "not_an_ordinary_single_footprint"
        elif len(old.query(p, predicate="dwithin", distance=2)):
            # Any touching footprint or near-miss is a potential duplicate, not
            # a new building. Same upstream MS data in Overture is not independent.
            reason = "already_mapped_overlap_or_within_2m"
        elif any(int(j) != i and p.intersection(polygons[j]).area > 1
                 for j in candidates.query(p, predicate="intersects")):
            reason = "ambiguous_gba_overlap"
        else:
            found = [(label, floor_area) for pt, label, floor_area in checks if p.covers(pt)]
            if not found:
                reason = ("address_label_only_no_completed_building" if len(labels.query(p, predicate="covers"))
                          else "no_independent_completion_point")
            elif len(found) != 1 or found[0][0] is None or not p.covers(found[0][0]):
                reason = "no_unique_exact_address_corroboration"
            elif not .60 <= found[0][1]/p.area <= 1.40:
                reason = "completed_floor_area_mismatch"
            else:
                # Even these checks do not certify that the outline is current.
                reason = "independent_evidence_requires_current_outline_review"
        counts[reason] += 1
    return dict(sorted(counts.items()))


def audit_west_corridor(buildings, origin_itm, blueline_local):
    from gba_sources import FOOTPRINTS, ODBL, cache_read

    src = cache_read(FOOTPRINTS, ODBL)
    raw = json.loads((HERE / "raw" / "osm-tirat-carmel.json").read_text(encoding="utf-8"))
    truth = read_evidence()
    project = Transformer.from_crs(4326, 2039, always_xy=True)
    corridor = transform(box(*WEST_WSEN), project.transform, interleaved=False)
    if not blueline_local:
        raise ValueError("Refusing to audit residential gaps without protected plan geometry")
    x, y = origin_itm["E0"], origin_itm["N0"]
    protected = translate(unary_union([shape(g) for g in blueline_local]).buffer(10), x, y)
    residential, exclusions = _masks(raw, corridor, project)
    exclusions.extend(Polygon(a["ring_itm"], a.get("holes_itm")) for a in truth["osm"]["exclusions"])
    existing = [translate(Polygon(b["ring"], b.get("holes")), x, y) for b in buildings]
    polygons = [from_wkb(row[3]) for row in src["records"]]
    checks = _completion_checks(truth)
    labels = [Point(*project.transform(e["lon"], e["lat"])) for e in raw["elements"]
              if e["type"] == "node" and e.get("tags", {}).get("addr:housenumber")
              and e["tags"].get("addr:street") and WEST_WSEN[0] <= e["lon"] <= WEST_WSEN[2]
              and WEST_WSEN[1] <= e["lat"] <= WEST_WSEN[3]]
    decisions = _audit(polygons, corridor, residential, protected, exclusions, existing, checks, labels)
    return {"bbox_wsen": list(WEST_WSEN), "source": src["source"]["license_card"], "license": ODBL["license"],
            "attribution": src["attribution"], "city_roi_odbl_rows": len(polygons),
            "west_intersecting_rows": sum(decisions.values()), "decisions": decisions,
            "independent_completed_points_in_window": sum(corridor.covers(c[0]) for c in checks),
            "osm_address_nodes_in_window": len(labels),
            "independent_source": truth["source_url"], "address_crosscheck": truth["address_check"]["layer"],
            "residential_mask_source": raw["city_source"]["url"],
            "confirmed_new_footprints": 0,
            "policy": "Audit only. Original standing outlines + 2 m duplicate guard, positive OSM residential land use, "
                      "single 25–1600 m² footprints, plan + 10 m and exclusion polygons, completed SI 5281 + exact "
                      "address + floor-area checks. The green-building register is not a census; a missing record "
                      "does not establish absence. GBA and Overture can reuse Microsoft/OSM. No automatic additions."}


if __name__ == "__main__":
    from building_truth import apply_building_truth

    load = lambda name: json.loads((HERE / "work" / name).read_text(encoding="utf-8"))
    city, plan = load("osm-context-local.json"), load("plan-cells-local.json")
    origin = plan["crs"]["origin_itm"]
    apply_building_truth(city, origin, read_evidence())
    print(json.dumps(audit_west_corridor(city["buildings"], origin, plan["blueline_local"]), indent=2))
