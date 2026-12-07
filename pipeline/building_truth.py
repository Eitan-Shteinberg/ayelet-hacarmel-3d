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
# An unnumbered parcel join must be inside the wall even after metre rounding
# (a 1 m square's half-diagonal is 0.71 m). Exact addresses get 2 m tolerance.
MIN_PARCEL_INSET_M = 1.0


def registry_url(**filters):
    return API + "&filters=" + quote(json.dumps(filters, ensure_ascii=False, separators=(",", ":")))


def read_evidence():
    evidence = json.loads(EVIDENCE.read_text(encoding="utf-8"))
    rows = evidence["records"]
    if (evidence["source_url"] != registry_url(municipality_name=MUNICIPALITY)
            or len({r["_id"] for r in rows}) != len(rows) or len(rows) != evidence["total"]):
        raise ValueError("Incomplete or incorrect municipal SI 5281 evidence")
    for key, review in evidence["address_check"].get("number_rechecks", {}).items():
        r, = (r for r in rows if str(r["building_id"]) == key)
        parcel = evidence["parcel_check"]
        hits = parcel["point_hits"][key]
        shape = parcel["features"][hits[0]] if len(hits) == 1 else {}
        if (review["registry_ids"] != [r["_id"], r["project_id"], r["building_id"], r["designation_id"]]
                or r["certification_status"] != FINAL or review["parcel"] != [int(r["gush"]), int(r["helka"])]
                or len(hits) != 1 or [shape.get("GUSH_NUM"), shape.get("PARCEL")] != review["parcel"]
                or str(shape.get("OBJECTID")) != hits[0] or not review["govmap_parcel_ids"]
                or not review["layer_control_8_ids"] or not review["govmap_control_8_ids"]
                or not review["govmap_street_results"] or not review["layer_label_count"]
                or review["layer_target_ids"] or review["govmap_street_target_ids"] or review["govmap_exact_ids"]):
            raise ValueError(f"Address/parcel evidence for registry building {key} changed; review identity before publishing")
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


def street_key(s):
    return street(s).removeprefix("ה")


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
    live = osm.get("_standing_snapshot")
    if live and live["source"]["response_sha256"] != source.get("response_sha256"):
        raise ValueError("Standing refresh and certificate review must use the same pinned OSM response")
    areas = [poly(a) for a in source["exclusions"]]
    area_tree = STRtree(areas)
    excluded_refs = {a["ref"] for a in source["exclusions"]}
    standing = set(source["standing_refs"])
    observed = defaultdict(list)
    for f in live["footprints"] if live else source["checked_footprints"]:
        observed[f["ref"]].append((f, poly(f)))
    kept, polys, mapped = [], [], []
    withheld, existence, numeric = Counter(), Counter(), Counter()
    numeric_conflicts = []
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
        proof = b.get("current_osm")
        if live:
            current = [f for f, shape in observed[proof["ref"]]] if proof else []
        else:
            current = [f for ref in refs for f, shape in observed[ref]
                       if len(refs) == 1 and p.intersection(shape).area / p.union(shape).area >= .95]
        f = current[0] if len(current) == 1 else None
        mapped.append(f)
        if not f:
            continue
        tags = f["tags"]
        height, source_tag = tagged_height(tags)
        if height is not None:
            prior = b["height_source"]
            same_value = abs(b["height_m"]-height) < .01
            direct = prior in ("osm_height", "overture_height")
            current_levels_m, _ = tagged_height({"building:levels": tags.get("building:levels")})
            floor_conflict = (prior in ("osm_levels", "overture_floors") and current_levels_m is not None and
                              abs(b["height_m"]-current_levels_m) >= .01)
            if direct or floor_conflict:
                if floor_conflict or source_tag == "osm_height" and not same_value:
                    conflict = {"id": b["id"], "ref": f["ref"], "prior_source": prior, "prior_m": b["height_m"],
                                "current_tag": source_tag, "current_tag_m": round(height, 2)}
                    if current_levels_m is not None:
                        conflict["current_mapped_levels"] = tags["building:levels"]
                    numeric_conflicts.append(conflict)
                    b["current_numeric_conflict"] = conflict
                    numeric["explicit_conflict_retained"] += 1
                else:
                    numeric["confirmed" if same_value and source_tag == "osm_height" else "direct_retained"] += 1
            else:
                numeric["confirmed" if prior == source_tag and same_value else "updated"] += 1
                b.update(height_m=height, height_source=source_tag)
            b["osm_evidence"] = {k: tags[k] for k in ("height", "building:levels") if k in tags}
        if tags.get("roof:shape"):
            b.update(roof_shape=tags["roof:shape"], roof_shape_source="osm")
    osm["buildings"] = kept
    index = STRtree(polys)
    completed, claims = [], defaultdict(list)
    rows = [r for r in evidence["records"] if r["certification_status"] == FINAL]
    parcel_data = evidence.get("parcel_check", {})
    parcel_polys = {k: poly(v) for k, v in parcel_data.get("features", {}).items()}
    ac = evidence["address_check"]
    for r in rows:
        pid, bid = r["project_id"], r["building_id"]
        floors = r["floors_above_ground"]
        key = str(bid)
        audit = {"project_id": pid, "building_id": bid, "floors": floors, "street": r.get("building_street"),
                 "number": r.get("building_address_number"), "certificate_date": r.get("certificate_date"),
                 "source_url": registry_url(building_id=bid)}
        if key in ac.get("number_rechecks", {}):
            audit["address_recheck"] = ac["number_rechecks"][key]
        completed.append(audit)
        if (not dated_certificate(r.get("certificate_date")) or r.get("project_halted") != "הבדיקה בוצעה"
                or any(not isinstance(v, (int, float)) or not isfinite(v)
                       for v in (floors, r.get("building_area"), r.get("X"), r.get("Y")))
                or floors <= 0 or not float(floors).is_integer() or r["building_area"] <= 0 or r.get("designation_count") != 1
                or evidence.get("schema", 1) >= 2 and
                (r.get("main_use_name") != "מגורים" or (r.get("residential_units") or 0) < 1)):
            audit["decision"] = "incomplete_or_multi_designation"
            continue
        pt = point(r["X"], r["Y"])
        nearby = sorted((polys[i].distance(pt), int(i)) for i in index.query(pt, predicate="dwithin", distance=150))
        hits = [i for d, i in nearby if d <= 2]
        repeats = {s["building_id"] for s in rows if s["building_id"] != bid and s.get("X") is not None
                   and s.get("Y") is not None and (s["X"]-r["X"])**2 + (s["Y"]-r["Y"])**2 <= 1}
        repeats.update(r.get("other_registry_ids_within_1m", []))
        audit.update(candidates_within_2m=len(hits), other_registry_ids_within_1m=sorted(repeats),
                     next_edge_distance_m=round(nearby[1][0], 2) if len(nearby) >= 2 else None,
                     gross_area_m2=r["building_area"], expected_plate_m2=round(r["building_area"]/floors, 2))
        if not nearby:
            audit["decision"] = "outside_footprint_tolerance"
            continue
        _, i = nearby[0]
        b, p = kept[i], polys[i]
        current = mapped[i]
        tags = current["tags"] if current else {}
        number, name = r["building_address_number"], street_key(r["building_street"])
        compatible_street = not tags.get("addr:street") or street_key(tags["addr:street"]) == name
        compatible_number = not tags.get("addr:housenumber") or tags["addr:housenumber"] == number
        exact_osm = tags.get("addr:housenumber") == number and street_key(tags.get("addr:street")) == name
        address_points = [a for a in ac["matches"] if a["building_id"] == bid]
        address = address_points[0] if len(address_points) == 1 else None
        exact_gov = (address is not None and str(address["number"]) == number
                     and street_key(address["street"]) == name and p.covers(point(*address["point_itm"])))
        govmap = ac.get("govmap", {}).get(key, [])
        exact_govmap = len(govmap) == 1 and p.covers(point(*govmap[0]["point_itm"]))
        ratio = r["building_area"] / (floors * p.area)
        audit.update(nearest_candidate_id=b["id"], edge_distance_m=round(p.distance(pt), 2),
                     registry_inset_m=round(p.boundary.distance(pt), 2) if p.covers(pt) else 0,
                     footprint_m2=round(p.area, 2), floor_area_ratio=round(ratio, 4),
                     exact_osm_address=exact_osm, exact_government_labels=int(exact_gov)+int(exact_govmap))
        if current:
            ref = current["ref"]
            typ = "way" if ref.startswith("w") else "relation"
            audit.update(osm_ref=ref, osm_version=current.get("version"), osm_timestamp=current.get("timestamp"),
                         osm_url=f"https://www.openstreetmap.org/{typ}/{ref[1:]}")
        if exact_gov:
            audit["address_objectid"] = address["objectid"]
        if exact_govmap:
            audit["govmap_address_id"] = govmap[0]["id"]
        conflict_ids = ac.get("onsite_address_conflicts", {}).get(key, {}).get(audit.get("osm_ref"), [])
        parcel_hits = parcel_data.get("point_hits", {}).get(key, [])
        oid = parcel_hits[0] if len(parcel_hits) == 1 and parcel_hits[0] in parcel_polys else None
        parcel = parcel_polys.get(oid)
        parcel_ok, parcel_candidates = False, set()
        fraction = 0
        if parcel is not None:
            parcel_row = parcel_data["features"][oid]
            parcel_ok = (str(parcel_row["GUSH_NUM"]) == r.get("gush") and str(parcel_row["PARCEL"]) == r.get("helka")
                         and parcel_row["LOCALITY_N"] == MUNICIPALITY and parcel.covers(pt))
            fraction = p.intersection(parcel).area / p.area
            # Count ALL plausible original footprints with appreciable parcel overlap;
            # a comparison must not discard an inconvenient split or unmapped campus.
            parcel_candidates = {int(j) for j in index.query(parcel, predicate="intersects")
                if parcel.intersection(polys[j]).area >= .5 * polys[j].area
                and .60 <= r["building_area"] / floors / polys[j].area <= 1.40}
            audit.update(registry_parcel=f"{r.get('gush')}/{r.get('helka')}",
                         observed_parcel=f"{parcel_row['GUSH_NUM']}/{parcel_row['PARCEL']}", parcel_objectid=int(oid),
                         parcel_matches_registry=parcel_ok, parcel_footprint_fraction=round(fraction, 4),
                         parcel_plausible_footprints=len(parcel_candidates), parcel_area_m2=round(parcel.area, 1))
        roads = evidence.get("named_streets", {}).get(key, [])
        audit["nearest_named_streets"] = roads
        nearest_street_ok = (len(roads) >= 2 and street_key(roads[0]["name"]) == name and roads[0]["distance_m"] <= 40
                             and roads[1]["distance_m"] - roads[0]["distance_m"] >= 10)
        # No geocoding by proximity: the parcel fallback requires a bijection
        # of distinct official building points to ALL comparable towers there.
        project_rows = [s for s in rows if s["project_id"] == pid and s.get("gush") == r.get("gush")
                        and s.get("helka") == r.get("helka")]
        slots = []
        for s in project_rows:
            if (not dated_certificate(s.get("certificate_date")) or s.get("project_halted") != "הבדיקה בוצעה" or
                    s.get("main_use_name") != "מגורים" or s.get("designation_count") != 1 or
                    s.get("other_registry_ids_within_1m") or s.get("X") is None or s.get("Y") is None):
                continue
            other = point(s["X"], s["Y"])
            contenders = index.query(other, predicate="dwithin", distance=2)
            if (len(contenders) == 1 and parcel is not None and parcel.covers(other) and
                    polys[contenders[0]].contains(other) and polys[contenders[0]].boundary.distance(other) >= MIN_PARCEL_INSET_M):
                slots.append(int(contenders[0]))
        parcel_address = (live is not None and b.get("current_osm") is not None and parcel_ok and fraction >= .95 and
                          i in parcel_candidates and len(project_rows) == len(set(slots)) == r.get("building_count")
                          and set(slots) == parcel_candidates and current and nearest_street_ok and p.contains(pt)
                          and p.boundary.distance(pt) >= MIN_PARCEL_INSET_M and (len(nearby) < 2 or nearby[1][0] >= 10))
        if oid is not None:
            audit.update(certified_project_points_in_distinct_footprints=len(set(slots)),
                         reported_project_buildings=r.get("building_count"), named_street_agrees=nearest_street_ok)
        problems = []
        if repeats:
            problems.append("duplicate_identity")
        if len(hits) != 1:
            problems.append("ambiguous_footprint" if hits else "outside_footprint_tolerance")
        if not current and (live or evidence.get("schema", 1) >= 2 or b.get("osm_ref") or b.get("upstream_osm_refs")):
            problems.append("current_footprint_not_verified")
        if current and (current.get("incompatible_use") or
                        not b.get("current_osm", {}).get("ordinary_compatible", True)):
            problems.append("nonresidential_or_unsupported_use")
        if parcel is not None and not parcel_ok:
            problems.append("registry_parcel_conflict")
        if not compatible_street or not compatible_number or conflict_ids or address_points and not exact_gov or govmap and not exact_govmap:
            problems.append("conflicting_address")
        if not name or not number or not (exact_osm or exact_gov or exact_govmap or parcel_address):
            problems.append("no_exact_address")
        if not .60 <= ratio <= 1.40:
            problems.append("floor_area_inconsistent")
        if problems:
            audit.update(decision=problems[0], failed_gates=problems)
            if conflict_ids:
                audit["conflicting_address_objectids"] = conflict_ids
            continue
        audit["identity_basis"] = "exact_address" if exact_osm or exact_gov or exact_govmap else "registry_points_parcel_and_street"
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
                height, _ = tagged_height({"building:levels": tags["building:levels"]})
                audit["mapped_levels_agree_with_registry"] = abs(height-estimate) < .01 if height is not None else None
            if hs in ("osm_height", "overture_height"):
                audit.update(decision="direct_height_retained", height_minus_estimate_m=round(b["height_m"]-estimate, 2))
            elif (b.get("current_numeric_conflict") or
                  hs in ("osm_levels", "overture_floors") and abs(b["height_m"] - estimate) > .01):
                audit.update(decision="mapped_floors_conflict", retained_height_m=b["height_m"], retained_source=hs)
            else:
                audit["decision"] = "corroborated_floors" if hs in ("osm_levels", "overture_floors") else "fitted_floors"
                b.update(height_m=estimate, height_source="si5281_floors")
            b["si5281_building_id"] = r["building_id"]
            if r.get("main_use_name") == "מגורים" and (r.get("residential_units") or 0) > 0:
                b["current_residential_evidence"] = {"source": "si5281_stage_b", "building_id": r["building_id"],
                    "source_url": audit["source_url"], "certificate_date": r["certificate_date"],
                    "identity_basis": audit["identity_basis"]}
    summary = {"acquired_utc": evidence["acquired_utc"], "source_url": evidence["source_url"],
               "address_layer_url": evidence["address_check"]["layer"],
               "govmap_url": ac.get("govmap_url"), "parcel_layer_url": parcel_data.get("layer"),
               "identity_gates": {"maximum_edge_gap_m": 2, "gross_per_floor_to_footprint": [.60, 1.40],
                   "parcel_fallback": {"minimum_registry_inset_m": MIN_PARCEL_INSET_M, "minimum_runner_up_gap_m": 10,
                       "minimum_parcel_fraction": .95, "maximum_named_street_m": 40, "minimum_other_street_margin_m": 10,
                       "requires": "matching cadastral identity and distinct certified project points bijective "
                                   "with all plausible parcel floorplates; no contradictory label"}},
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
    summary["osm"]["numeric_conflicts"] = numeric_conflicts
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
        if evidence.get("schema", 1) >= 2:
            parcel_basis = a.get("identity_basis") == "registry_points_parcel_and_street"
            if (a.get("candidates_within_2m") != 1 or a.get("other_registry_ids_within_1m")
                    or not .60 <= a.get("floor_area_ratio", 0) <= 1.40 or a.get("edge_distance_m", 100) > 2
                    or not a.get("osm_ref") or not a.get("osm_version")
                    or parcel_basis and (not a.get("parcel_matches_registry") or not a.get("named_street_agrees")
                        or a.get("parcel_footprint_fraction", 0) < .95 or a.get("registry_inset_m", 0) < MIN_PARCEL_INSET_M
                        or a.get("parcel_plausible_footprints") != rows[bid]["building_count"]
                        or a.get("certified_project_points_in_distinct_footprints") != rows[bid]["building_count"])
                    or not parcel_basis and not (a.get("identity_basis") == "exact_address" and
                                                 (a.get("exact_osm_address") or a.get("exact_government_labels")))):
                errors.append(f"Delivered SI 5281 identity lacks required geometry/address evidence: {bid}")
    for pid in (5745, 8391):
        fields = permit_fields(evidence, pid)
        items = [p for p in permits if p.get("si5281_pid") == pid]
        if len(items) != 1 or any(items[0].get(k) != v for k, v in fields.items()):
            errors.append(f"Permit registry does not reflect source record {pid}")
    return errors
