"""Apply/reconcile GlobalBuildingAtlas evidence on *original* standing footprints.

Run apply_gba AFTER apply_building_truth, BEFORE build_city. Reconcile with
summarize_gba AFTER build_city, with its actual boxes and complex scene. With
noncommercial=False (default) no NC cache is opened and no heights are changed.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
import math
import re

import numpy as np
from shapely import STRtree, from_wkb
from shapely.affinity import translate
from shapely.geometry import Polygon

from building_truth import M_PER_FLOOR
from city_context import tagged_height
from gba_sources import FOOTPRINTS, HEIGHTS, LOD1, ODBL, ROI, cache_read, source


ML = "gba_lod1_ml"
REPLACEABLE = {"class_prior", "glo30_residual"}
MATCH_POLICY = ("Only reciprocal one-to-one original polygon pairs. Any intersection > max(2 m², "
                "10% of smaller polygon) participates in split/merge veto, before height screening. "
                "Require IoU ≥0.45, or ≥90% of each polygon within 1 m of the other plus ≥50% actual "
                "coverage each, reciprocal interior points and area ratio ≥0.70. No proximity-only "
                "match. Exact native IDs, when available, may veto but never bypass geometry.")
HEIGHT_POLICY = ("2.5–150 m inclusive; finite variance 0–25 m² and SD ≤50% of height. Variance "
                 "is across overlapping model predictions at the maximum-height pixel; not a "
                 "standard error, confidence interval or ground-survey uncertainty. Only class "
                 "priors or GLO-30 residuals may be replaced. No learned bias correction.")


def finite(x):
    return isinstance(x, (float, int)) and not isinstance(x, bool) and math.isfinite(x)


def height_status(pair):
    if pair is None:
        return "no_lod1_entry"
    h, v = pair
    if not finite(h) or not 2.5 <= h <= 150:
        return "height_out_of_range_or_missing"
    if not finite(v) or not 0 <= v <= 25 or v > (.50*h)**2:
        return "variance_out_of_range_or_missing"
    return "accepted"


def match_method(p, q, shared):
    if shared / (p.area + q.area - shared) >= .45:
        return "iou"
    if (min(p.area, q.area) / max(p.area, q.area) >= .70 and shared / max(p.area, q.area) >= .50
            and p.covers(q.representative_point()) and q.covers(p.representative_point())
            and p.intersection(q.buffer(1)).area >= .90*p.area
            and q.intersection(p.buffer(1)).area >= .90*q.area):
        return "reciprocal_containment"
    return None


def numeric_refs(b, si_by_id):
    refs = {}
    tags = b.get("osm_evidence") or {}
    h, _ = tagged_height({"height": tags.get("height", "")})
    floor_h, _ = tagged_height({"building:levels": tags.get("building:levels", "")})
    if h is not None:
        refs["mapped_height_m"] = h
    elif b["height_source"] in {"osm_height", "overture_height"}:
        refs["mapped_height_m"] = b["height_m"]
    if floor_h is not None:
        refs["mapped_levels_x_3_1m"] = floor_h
    elif b["height_source"] in {"osm_levels", "overture_floors"}:
        refs["mapped_levels_x_3_1m"] = b["height_m"]
    if (bid := b.get("si5281_building_id")) in si_by_id:
        refs["si5281_floors_x_3_1m"] = si_by_id[bid] * M_PER_FLOOR
    return {k: round(v, 2) for k, v in refs.items()}


@dataclass
class GbaRun:
    rows: dict
    footprints_itm: dict
    polygon_decisions: Counter
    unmatched_polygons: list
    noncommercial: bool


def apply_gba(osm, origin, building_truth, *, noncommercial=False):
    polygons = cache_read(FOOTPRINTS, ODBL)["records"]
    heights = None
    if noncommercial:
        heights = {k: [h, v] for k, h, v in cache_read(HEIGHTS, LOD1)["records"]}
    return match_originals(osm["buildings"], origin, building_truth, polygons, heights)


def match_originals(buildings, origin, truth, records, heights=None):
    """In-memory join. A non-None height dictionary is an explicit NC research input.

    unmatched_polygons is geometry-only ODbL, has no ML fields, and is never
    inserted into buildings. It is a review queue, NOT verified new construction.
    """
    polys = [translate(Polygon(b["ring"], b.get("holes")), origin["E0"], origin["N0"]) for b in buildings]
    ids = [b["id"] for b in buildings]
    if len(set(map(str, ids))) != len(ids) or any(not p.is_valid or p.area <= 0 for p in polys):
        raise ValueError("Expected unique standing identities and valid original footprints")
    if any(b["height_source"] == ML for b in buildings):
        raise ValueError("Apply GBA once, to independent pre-GBA building heights")
    keys = [o+i+r for o, i, r, _ in records]
    gbas = [from_wkb(row[3]) for row in records]
    if len(set(keys)) != len(keys) or heights is not None and heights.keys() - set(keys):
        raise ValueError("Inconsistent GBA keys")
    gtree, ptree = STRtree(gbas), STRtree(polys)
    forward, reverse = defaultdict(list), defaultdict(list)
    any_touch = set()
    for i, j in gtree.query(polys, predicate="intersects").T:
        p, q = polys[i], gbas[j]
        shared = p.intersection(q).area
        any_touch.add(j)
        if shared > max(2, .10*min(p.area, q.area)):
            forward[i].append((j, shared))
            reverse[j].append(i)
    si = {r["building_id"]: r["floors"] for r in truth.get("completed", []) if "osm_id" in r}
    # Only compare IDs in demonstrably identical namespaces. The ROI Microsoft
    # keys are NOT GERS IDs (nor OSM way numbers); never strip prefixes to fit.
    supplied, osm_owners = defaultdict(set), defaultdict(set)
    for i, b in enumerate(buildings):
        if b.get("gba_id"):
            supplied[b["gba_id"]].add(i)
        for ref in [b.get("osm_ref"), *b.get("upstream_osm_refs", [])]:
            if ref:
                osm_owners[ref].add(i)
    rows, gdecisions, matched = {}, Counter(), set()
    for i, b in enumerate(buildings):
        row = dict(before_m=b["height_m"], before_source=b["height_source"], refs=numeric_refs(b, si))
        rows[b["id"]] = row
        hits = forward[i]
        if not hits:
            row["decision"] = "no_material_overlap"
            continue
        if row["refs"] or b["height_m"] >= 35:
            row["overlap_candidates_not_accepted_ids"] = [
                {"candidate_key": keys[j], "iou": round(a/(polys[i].area+gbas[j].area-a), 4),
                 "reciprocal_candidate_count": len(reverse[j])} for j, a in hits]
        if len(hits) != 1 or len(reverse[hits[0][0]]) != 1:
            row["decision"] = "ambiguous_split_or_merge"
            continue
        j, shared = hits[0]
        p, q, k = polys[i], gbas[j], keys[j]
        method = match_method(p, q, shared)
        if not method:
            row["decision"] = "weak_overlap"
            continue
        origin_name, native = records[j][:2]
        refs = set(b.get("upstream_osm_refs", [])) | ({b["osm_ref"]} if b.get("osm_ref") else set())
        native_osm = origin_name == "osm" and re.fullmatch(r"[wr]\d+", native)
        if ((b.get("gba_id") and b["gba_id"] != k) or (supplied[k] and supplied[k] != {i})
                or (native_osm and (refs and refs != {native} or osm_owners[native] and osm_owners[native] != {i}))):
            row["decision"] = "conflicting_source_identity"
            continue
        iou = shared / (p.area + q.area - shared)
        row.update(gba_id=k, method=method, iou=round(iou, 4),
                   coverage_city=round(shared/p.area, 4), coverage_gba=round(shared/q.area, 4))
        row.pop("overlap_candidates_not_accepted_ids", None)
        matched.add(j)
        if heights is None:
            row["decision"] = "geometry_only"
            continue
        pair = heights.get(k)
        status = height_status(pair)
        if status != "accepted":
            row["decision"] = status
            if pair is not None:
                row["rejected_gba_height_m"] = pair[0] if finite(pair[0]) else None
                row["rejected_gba_var_m2"] = pair[1] if finite(pair[1]) else None
            continue
        h, v = pair
        row.update(gba_height_m=round(h, 3), gba_var=round(v, 5))
        b.update(gba_id=k, gba_var=v, gba_height_m=h, gba_iou=row["iou"], gba_match_method=method)
        if row["before_source"] not in REPLACEABLE or row["refs"]:
            row["decision"] = "stronger_evidence_retained"
        else:
            b.update(height_m=round(h, 2), height_source=ML)
            row["decision"] = "adopted"
    unmatched = []
    for j, (o, ident, region, wkb) in enumerate(records):
        if j in matched:
            d = "one_to_one"
        elif j in any_touch:
            d = "overlaps_standing_withheld"
        elif (supplied[keys[j]] or o == "osm" and osm_owners[ident]
              or len(ptree.query(gbas[j], predicate="dwithin", distance=2))):
            d = "existing_id_or_within_2m_withheld"
        elif any(k != j and gbas[j].intersection(gbas[k]).area > 2
                 for k in gtree.query(gbas[j], predicate="intersects")):
            d = "atlas_self_overlap_withheld"
        else:
            d = "disjoint_review_only"
            unmatched.append(dict(gba_id=keys[j], source=o, id=ident, region=region, itm_wkb_hex=wkb))
        gdecisions[d] += 1
    return GbaRun(rows, dict(zip(ids, polys)), gdecisions, unmatched, heights is not None)


def counts(rows, field):
    return dict(sorted(Counter(r[field] for r in rows).items()))


def distribution(values):
    a = np.asarray(values, dtype=float)
    edges = [0, 5, 10, 20, 35, 50, 75, 100, np.inf]
    return {"n": len(a), "quantiles_m": dict(zip(("min", "p25", "median", "p75", "p90", "p95", "max"),
            np.percentile(a, [0, 25, 50, 75, 90, 95, 100]).round(2).tolist())) if len(a) else {},
            "bins_m_lower_inclusive": dict(zip(map(str, edges[:-1]), np.histogram(a, edges)[0].tolist())),
            "at_least_35m": int(sum(a >= 35)), "at_least_50m": int(sum(a >= 50))}


def residual_stats(rows, *, screened=True):
    out = {}
    for key in ("mapped_height_m", "mapped_levels_x_3_1m", "si5281_floors_x_3_1m"):
        ref = [r for r in rows if key in r["refs"]]
        values = [(r.get("gba_height_m", None if screened else r.get("rejected_gba_height_m")), r["refs"][key])
                  for r in ref]
        pairs = np.array([(ml, baseline) for ml, baseline in values if finite(ml)], dtype=float).reshape(-1, 2)
        delta = pairs[:,0] - pairs[:,1]
        pearson = (round(float(np.corrcoef(pairs.T)[0, 1]), 4) if len(pairs) >= 2
                   and min(np.ptp(pairs, axis=0)) > 0 else None)
        out[key] = {"available": len(ref), "one_to_one_polygon": sum("gba_id" in r for r in ref),
                    "n": len(delta), "median_signed_m": None, "mean_signed_m": None, "mae_m": None,
                    "rmse_m": None, "pearson_r": pearson, "p90_abs_m": None, "within_5m": int(sum(abs(delta) <= 5))}
        if len(delta):
            out[key].update(median_signed_m=round(float(np.median(delta)), 2),
                            mean_signed_m=round(float(np.mean(delta)), 2), mae_m=round(float(abs(delta).mean()), 2),
                            rmse_m=round(float(np.sqrt((delta**2).mean())), 2),
                            p90_abs_m=round(float(np.percentile(abs(delta), 90)), 2))
    return out


def summarize_gba(run, boxes, scene, *, atl08=True):
    """Reconcile with IDs and actual heights in delivered instances + GLB extras.

    Accepts reloaded trimesh.Scene or its explicit complex_buildings list; it
    never counts all pre-filter matches as delivered. A mismatched output fails.
    """
    complex_rows = (scene if isinstance(scene, list) else
                    scene.metadata["complex_buildings"] if scene is not None else [])
    delivered = {}
    for typ, bunch in (("box", boxes), ("complex", complex_rows)):
        for b in bunch:
            key = b["osm_id"]
            r = run.rows.get(key)
            if r is None or key in delivered:
                raise ValueError(f"Unmatched/duplicate rendered identity: {key}")
            source_name, h = b["height_source"], b["h"] if typ == "box" else b["height_m"]
            adopted = r["decision"] == "adopted"
            if (not finite(h) or source_name != (ML if adopted else r["before_source"]) or abs(
                    (r["gba_height_m"] if adopted else r["before_m"])-h) > .011):
                raise ValueError(f"Delivered height/source disagrees with decision for {key}")
            if adopted:
                if "gba" not in b:
                    raise ValueError(f"Missing ML identity and variance for {key}")
                k, variance = b["gba"]
                if k != r["gba_id"] or not finite(variance) or abs(variance-r["gba_var"]) > .00001:
                    raise ValueError(f"Delivered GBA link/variance disagrees for {key}")
            delivered[key] = {**r, "osm_id": key, "kind": typ, "height_source": source_name, "height_m": h}
    rows = list(delivered.values())
    tall = [r for r in rows if max(r["before_m"], r["height_m"]) >= 35]
    tall.sort(key=lambda r: (-r["height_m"], str(r["osm_id"])))
    summary = dict(schema=1, roi_wsen=ROI, footprint_source=source(ODBL), noncommercial=run.noncommercial,
                   scope="GBA.ODbLPolygon ROI only; no search of GBA.Polygon (non-ODbL geometries). "
                         "Exact concatenated source+id+region joins to LoD1. The study used predominantly "
                         "2019 imagery with 2018 supplements; acquisition date of an individual ROI building "
                         "is not given. Not a contemporary roof survey or proof of current existence.",
                   match_policy=MATCH_POLICY, atlas_polygon_decisions=dict(run.polygon_decisions),
                   before_scene_filter=dict(n=len(run.rows), decisions=counts(run.rows.values(), "decision")),
                   delivered=dict(n=len(rows), kinds=counts(rows, "kind"), decisions=counts(rows, "decision"),
                                  height_sources_before=counts(rows, "before_source"),
                                  height_sources_after=counts(rows, "height_source"),
                                  before=distribution([r["before_m"] for r in rows]),
                                  after=distribution([r["height_m"] for r in rows])),
                   tall_audit_at_least_35m=tall,
                   population="Before = post-building-truth height on the same rendered IDs. "
                              "After = actual instance h or complex-feature height_m, never wall+foundation height.")
    if run.noncommercial:
        summary.update(height_source=source(LOD1), height_policy=HEIGHT_POLICY,
                       cross_check=residual_stats(rows),
                       cross_check_before_numeric_screen=residual_stats(rows, screened=False),
                       reference_audit=[r for r in rows if r["refs"]],
                       cross_check_scope="Accepted ML minus separately mapped metric height or floors × 3.1 m, "
                                         "including SI Stage B vetted identities only. Floor estimates and tagged "
                                         "heights are not surveys. Overture copies of known OSM tags are not a "
                                         "second observation. Cohorts can overlap; small, selected samples are not "
                                         "a city-wide accuracy calibration. Footprint upstreams can be shared.",
                       rights="Private noncommercial analysis only; no cleared combined public database or mesh.")
    if atl08:
        from gba_atl08 import check_atl08
        summary["atl08"] = check_atl08(delivered, run.footprints_itm)
    return summary
