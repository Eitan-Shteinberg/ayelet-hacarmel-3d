"""Independent, qualitative ATL08 segment/footprint intersection, never a height input."""
from collections import Counter, defaultdict
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, Polygon, box

from gba_sources import ROI


CACHE = Path(__file__).with_name("elevation-atl08-v007.json.gz")
CACHE_SHA = "e50aa0cb17f2690abd2812baac8989b62ce85400b0693b36df6e0347b0c6f3b6"


def envelopes(rows, project):
    """Use a neighbor only to infer *direction*; never span an observation gap."""
    rows = sorted(rows, key=lambda r: r["segment_id_beg"])
    for i, r in enumerate(rows):
        x, y = project(r["longitude"], r["latitude"])
        neighbors = []
        for j in (i-1, i+1):
            if j < 0 or j >= len(rows):
                continue
            s = rows[j]
            a, b = (s, r) if j < i else (r, s)
            if not 1 <= b["segment_id_beg"]-a["segment_id_end"] <= 5:
                continue
            xx, yy = project(s["longitude"], s["latitude"])
            d = np.hypot(xx-x, yy-y)
            if 5 <= d <= 200:
                sign = -1 if j < i else 1
                neighbors.append([sign*(xx-x)/d, sign*(yy-y)/d])
        if not neighbors:
            yield r, None
            continue
        axis = np.mean(neighbors, axis=0)
        norm = np.linalg.norm(axis)
        if norm < .90:
            yield r, None
            continue
        dx, dy = axis * 50 / norm
        yield r, LineString([(x-dx, y-dy), (x+dx, y+dy)])


def check_atl08(delivered, footprints):
    raw = CACHE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != CACHE_SHA:
        raise ValueError("Expected pinned NASA ATL08 V007 segment cache")
    d = json.loads(gzip.decompress(raw))
    project = Transformer.from_crs(4326, 2039, always_xy=True).transform
    roi = Polygon([project(x, y) for x, y in box(*ROI).exterior.coords])
    ids = list(delivered)
    tree = STRtree([footprints[k] for k in ids])
    counts, buildings, tall, comparisons = Counter(), set(), set(), []
    singleton_delta, singleton_before = [], []
    for g in d["granules"]:
        beams = defaultdict(list)
        for values in g["rows"]:
            r = dict(zip(d["columns"], values, strict=True))
            beams[r["beam"]].append(r)
        for beam, rows in beams.items():
            for r, line in envelopes(rows, project):
                counts["cached_segments"] += 1
                if line is None:
                    counts["no_local_beam_direction"] += 1
                    continue
                envelope = line.buffer(7, cap_style="flat").intersection(roi)
                if envelope.is_empty:
                    continue
                counts["approximate_roi_segments"] += 1
                hits = [ids[i] for i in tree.query(envelope, predicate="intersects")]
                if not hits:
                    continue
                counts["segments_intersecting_city_footprints"] += 1
                if len(tree.query(line.intersection(roi), predicate="intersects")):
                    counts["centerlines_intersecting_city_footprints"] += 1
                counts["singleton_intersections" if len(hits) == 1 else "mixed_intersections"] += 1
                buildings.update(hits)
                towers = [k for k in hits if delivered[k]["height_m"] >= 35]
                tall.update(towers)
                if towers:
                    counts["segments_intersecting_at_least_35m"] += 1
                canopy, cu, terrain, tu = (r[k] for k in ("h_canopy", "h_canopy_uncertainty",
                                                          "h_te_best_fit", "h_te_uncertainty"))
                valid = (all(v is not None and np.isfinite(v) for v in (canopy, cu, terrain, tu))
                         and 0 <= cu <= 3 and 0 <= tu <= 3 and canopy >= 0
                         and r["worldcover_2021"] not in (0, 80))
                if not valid:
                    continue
                counts["screened_intersections"] += 1
                hh = [delivered[k]["height_m"] for k in hits]
                if len(hits) == 1:
                    singleton_delta.append(hh[0]-canopy)
                    singleton_before.append(delivered[hits[0]]["before_m"]-canopy)
                if towers:
                    comparisons.append(dict(granule=g["file"], beam=beam,
                                         segment=[r["segment_id_beg"], r["segment_id_end"]],
                                         footprint_count=len(hits), tall_ids=sorted(towers, key=str),
                                         h_canopy_m=round(canopy, 2), h_canopy_uncertainty_m=round(cu, 2),
                                         modeled_height_range_m=[min(hh), max(hh)]))
    return dict(doi=d["doi"], dictionary=d["dictionary"], citation=d["citation"], window=d["window"],
                citation_policy=d["citation_policy"],
                granules=[dict(file=g["file"], rgt=g["rgt"], count=len(g["rows"])) for g in d["granules"]],
                cache_sha256=CACHE_SHA, counts={k: counts[k] for k in (
                    "cached_segments", "no_local_beam_direction", "approximate_roi_segments",
                    "segments_intersecting_city_footprints", "centerlines_intersecting_city_footprints",
                    "singleton_intersections", "mixed_intersections", "screened_intersections",
                    "segments_intersecting_at_least_35m")},
                distinct_rendered_footprints=len(buildings), distinct_rendered_at_least_35m=len(tall),
                screened_singleton_count=len(singleton_delta),
                screened_singleton_median_before_minus_h_canopy_m=(
                    round(float(np.median(singleton_before)), 2) if singleton_before else None),
                screened_singleton_median_model_minus_h_canopy_m=(
                    round(float(np.median(singleton_delta)), 2) if singleton_delta else None),
                screened_tall_segment_comparisons=comparisons,
                method="Approximate 100 × 14 m along-beam search envelope about the centermost signal photon; "
                       "width is an assumed search tolerance, not measured photon coverage. Infer direction "
                       "from adjacent observations on the same granule and beam. Clip to ROI and intersect "
                       "original footprints of rendered features, not their centroids or rotated boxes. "
                       "Comparison needs finite relative canopy/terrain, both uncertainties 0–3 m, no "
                       "WorldCover water/no-data. Includes all broad-envelope hits, including ambiguous ones.",
                caveat="ATL08 h_canopy is a relative 98th-percentile vegetation metric, not a building-height "
                       "measurement. A nominal 100 m segment may mix terrain, trees and several buildings; "
                       "even a singleton polygon intersection is not proof of a roof return. Track geometry, "
                       "terrain model, dates and photon selection differ. No datum subtraction from relative "
                       "heights, no per-building roof validation, no ML correction or height transfer.")
