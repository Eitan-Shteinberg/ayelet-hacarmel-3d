"""Patch the standing city from a reproducible, versioned OSM map response (not a plan).

Call refresh_standing on original Stage 02 polygons before apply_building_truth.
Only b['current_osm'] certifies a current ref AND original geometry; its
residential_use flag is explicit OSM use, not a parcel designation or Overture ancestry.
"""
from collections import Counter
import gzip
import json
from pathlib import Path

from shapely import STRtree
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union

from city_context import class_height, footprint, tagged_height, valid_polygons


CACHE = Path(__file__).with_name("standing_refresh_osm.json.gz")
ORDINARY = {"apartments", "residential", "house", "detached", "semidetached_house", "terrace", "bungalow"}


def disused(tags):
    vacant = {"disused", "abandoned", "derelict", "planned", "proposed", "demolition"}
    return (any(value.strip() in vacant for key in ("building", "building:condition")
                for value in str(tags.get(key, "")).lower().split(";"))
            or any(str(v).lower() not in ("", "no", "false", "0") for k, v in tags.items()
                   if k in ("disused", "abandoned", "planned", "demolished", "razed", "removed")
                   or k.startswith(("disused:", "abandoned:", "planned:", "was:building", "former:building"))))


def local_poly(f, origin):
    def local(ring):
        return [(x-origin["E0"], y-origin["N0"]) for x, y in ring]
    return Polygon(local(f["ring_itm"]), [local(r) for r in f.get("holes_itm", [])])


def read_standing():
    data = json.loads(gzip.decompress(CACHE.read_bytes()))
    if (data["schema"] != 1 or not data["source"]["checked_utc"] or
            data["source"]["building_count"] != len({f["ref"] for f in data["footprints"]})):
        raise ValueError("Incomplete current OSM footprint inventory")
    return data


def current_source(feature, checked_utc, iou, basis):
    ref, tags = feature["ref"], feature["tags"]
    typ = "way" if ref.startswith("w") else "relation"
    ordinary = (not feature.get("incompatible_use") and
                tags["building"] in ORDINARY | {"yes", "building"} and
                (not tags.get("building:use") or tags["building:use"] in ORDINARY))
    return {
        "ref": ref, "version": feature["version"], "timestamp": feature["timestamp"], "checked_utc": checked_utc,
        "url": f"https://www.openstreetmap.org/{typ}/{ref[1:]}",
        "version_url": f"https://api.openstreetmap.org/api/0.6/{typ}/{ref[1:]}/{feature['version']}.json",
        "geometry_iou": round(iou, 5), "match": basis, "building": tags["building"],
        "ordinary_compatible": bool(ordinary),
        "residential_use": bool(ordinary and (tags["building"] in ORDINARY or tags.get("building:use") in ORDINARY)),
        **{k: tags[k] for k in ("building:use", "height", "building:levels", "roof:shape") if k in tags},
    }


def overture_guard(origin):
    """Include original raw Overture geometries discarded or merged by the Stage 02 fusion."""
    from pyproj import Transformer
    from shapely import from_wkb, transform
    from shapely.affinity import translate
    from overture import read_roi

    data = read_roi(Path(__file__).parent / "raw")
    project = Transformer.from_crs(4326, 2039, always_xy=True)
    shapes, refs = [], set()
    for r in data["records"]:
        refs.update(s["record_id"].split("@")[0] for s in r["sources"] if s.get("dataset") == "OpenStreetMap"
                    and s.get("record_id") and not s.get("property"))
        geo = transform(from_wkb(r["wkb"]), project.transform, interleaved=False)
        shapes.extend(translate(p, -origin["E0"], -origin["N0"]) for p in valid_polygons(geo))
    return STRtree(shapes), refs


def refresh_standing(city, origin, *, blueline_local=None, snapshot=None, raw_overture=None):
    """In-place, reciprocal polygon/identity match. Returns small, public summary.

    Supply the local plan boundary to enable additions. Without it, verification
    still runs, but no unrepresented candidate can be added. Never fit a box or
    use centroid proximity to deduplicate; compare source rings including holes.
    """
    data = read_standing() if snapshot is None else snapshot
    src, features = data["source"], data["footprints"]
    original = [dict(b) for b in city["buildings"]]
    for b in original:
        b.pop("current_osm", None)
    orig = [Polygon(b["ring"], b.get("holes")) for b in original]
    live = [local_poly(f, origin) for f in features]
    old_tree, live_tree = STRtree(orig), STRtree(live)
    blocked = [local_poly(f, origin) for f in data["exclusions"]]
    block_tree = STRtree(blocked)
    protect = unary_union([shape(g) for g in blueline_local]).buffer(10) if blueline_local else None
    refs = [{r for r in (b.get("osm_ref"), *b.get("upstream_osm_refs", [])) if r} for b in original]
    old_ids = {r for entry in refs for r in entry}
    new_ids = Counter(f["ref"] for f in features)
    old_ref_counts = Counter(r for entry in refs for r in entry)
    decisions, use, verified_sources, added = Counter(), Counter(), Counter(), []

    def overlaps(p, tree, polys):
        for i in tree.query(p, predicate="intersects"):
            shared = p.intersection(polys[i]).area
            if shared > max(1, .05 * min(p.area, polys[i].area)):
                yield int(i), shared / (p.area + polys[i].area - shared)

    for f, p in zip(features, live):
        ref = f["ref"]
        indexed = list(overlaps(p, old_tree, orig))
        if new_ids[ref] != 1 or old_ref_counts[ref] > 1:
            decisions["multipart_or_duplicate_identity"] += 1
            continue
        if any(p.intersection(blocked[i]).area > 0 for i in block_tree.query(p, predicate="intersects")):
            decisions["intersects_nonstanding_or_construction"] += 1
            continue
        if indexed:
            if len(indexed) != 1 or indexed[0][1] < .95:
                decisions["ambiguous_or_changed_geometry"] += 1
                continue
            i, iou = indexed[0]
            if (len(list(overlaps(orig[i], live_tree, live))) != 1 or
                    refs[i] and refs[i] != {ref} or ref in old_ids and ref not in refs[i]):
                decisions["conflicting_ref_or_split_merge"] += 1
                continue
            b = original[i]
            basis = "original_ref_and_polygon" if ref in refs[i] else "unique_original_polygon"
            b["current_osm"] = current_source(f, src["checked_utc"], iou, basis)
            use[b["current_osm"]["building"]] += 1
            verified_sources[b["footprint_source"]] += 1
            decisions[basis] += 1
            continue

        proof = current_source(f, src["checked_utc"], 1, "new_osm_polygon")
        if ref in old_ids:
            reason = "ref_present_with_different_outline"
        elif len(old_tree.query(p, predicate="dwithin", distance=2)):
            reason = "touches_or_near_original"
        elif len(live_tree.query(p, predicate="dwithin", distance=2)) != 1:
            reason = "touches_or_near_another_current_outline"
        elif not proof["residential_use"] or not f.get("wholly_in_roi") or not 25 <= p.area <= 2000:
            reason = "not_a_verified_ordinary_residence"
        elif protect is None or protect.intersects(p):
            reason = "protected_plan_or_no_plan_mask"
        else:
            if raw_overture is None:
                raw_overture = overture_guard(origin)
            tree, source_refs = raw_overture
            if ref in source_refs or len(tree.query(p, predicate="dwithin", distance=2)):
                decisions["already_in_unfused_overture"] += 1
                continue
            typ = proof["building"]
            h, hs = tagged_height(f["tags"])
            oid = int(ref[1:]) if ref.startswith("w") else f"relation/{ref[1:]}"
            b = footprint(oid, p, typ, "", "osm", h or class_height(typ, p.area), hs or "class_prior")
            b.update(osm_ref=ref, current_osm=proof, class_source="osm")
            original.append(b)
            added.append(ref)
            use[typ] += 1
            reason = "added_ordinary_residence"
        decisions[reason] += 1
    city["buildings"] = original
    # Private generation inputs, not copied into the scene summary.
    city["_standing_snapshot"] = data
    return {**src, **data.get("original_ref_check", {}),
            "original_buildings": len(orig), "current_without_original_ref": len(set(new_ids)-old_ids),
            "verified_original_footprint_sources": dict(verified_sources), "decisions": dict(sorted(decisions.items())),
            "added_refs": added,
            "verified_building_tags": dict(sorted(use.items())),
            "verified_residential_use": sum(b.get("current_osm", {}).get("residential_use", False) for b in original),
            "interpretation": "Original source polygons, not render boxes. A current mapped residence is not proof "
                              "of construction under a plan, completion date, floor count or roof height."}
