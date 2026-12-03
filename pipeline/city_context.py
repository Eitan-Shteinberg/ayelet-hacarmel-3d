"""Bounded OSM city features and conservative building-height attribution."""
from __future__ import annotations

from collections import Counter
import re

import numpy as np
from scipy.spatial import cKDTree
from shapely import STRtree, get_parts, make_valid, points, set_precision
from shapely.geometry import LineString, MultiPolygon, Polygon, box, mapping
from shapely.ops import linemerge, polygonize, unary_union


def area_kind(tags):
    for key, values in (
        ("leisure", ("park", "garden", "pitch")),
        ("natural", ("wood", "scrub", "grassland", "beach")),
        ("landuse", ("forest", "grass", "meadow", "recreation_ground")),
        ("amenity", ("parking",)),
    ):
        if tags.get(key) in values:
            return tags[key]
    return None


def area_rel(rel, way_lines):
    """Only assemble full, closed rings: never close an incomplete boundary by a chord."""
    assembled = {}
    for role in ("outer", "inner"):
        ids = [m["ref"] for m in rel["members"] if m["type"] == "way" and (m["role"] or "outer") == role]
        if any(i not in way_lines for i in ids):
            return None
        if not ids:
            assembled[role] = Polygon()
            continue
        rings = list(get_parts(linemerge([way_lines[i] for i in ids])))
        if not all(r.is_ring for r in rings):
            return None
        assembled[role] = unary_union(list(polygonize(rings)))
    return assembled["outer"].difference(assembled["inner"])


def valid_polygons(geom):
    if not geom.is_valid:
        geom = make_valid(geom)
    return [p for p in get_parts(geom) if p.geom_type == "Polygon" and not p.is_empty]


def tagged_height(tags):
    raw = str(tags.get("height", "")).strip().lower()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(m|metres?|meters?|ft|feet|')?", raw)
    if m:
        height = float(m[1]) * (0.3048 if m[2] in ("ft", "feet", "'") else 1)
        if height > 0:
            return height, "osm_height"
    levels = str(tags.get("building:levels", "")).strip()
    if re.fullmatch(r"\d+(?:\.\d+)?", levels) and float(levels) > 0:
        return float(levels) * 3.1, "osm_levels"
    return None, None


def class_height(btype, area):
    if btype in ("house", "detached", "semidetached_house"):
        return 6.5
    if btype in ("garage", "garages", "shed", "greenhouse"):
        return 3.5
    if btype in ("apartments", "residential"):
        return 12.0
    if btype in ("hospital", "school", "public", "commercial", "office"):
        return 10.5
    return 6.8 if area < 220 else 9.0


class RoofRelief:
    """Native DSM pixels only; fit a nearby, unbuilt-ground plane on gentle terrain."""

    def __init__(self, dem, project, origin, polygons, bounds):
        lon, lat = np.meshgrid(dem["lons"], dem["lats"])
        e, n = project.transform(lon, lat)
        x, y = e - origin[0], n - origin[1]
        z = dem["elev"]
        w, s, east, north = bounds
        ok = (x > w - 180) & (x < east + 180) & (y > s - 180) & (y < north + 180) & np.isfinite(z) & (z > 0)
        self.xy = np.column_stack((x[ok], y[ok]))
        self.z = z[ok]
        self.tree = cKDTree(self.xy)
        self.clear = np.ones(len(self.z), dtype=bool)
        # A GLO-30 pixel at this latitude is about 26 x 31 m. Avoid treating
        # its centre as open ground if the pixel also overlaps a mapped building.
        covered, _ = STRtree(polygons).query(points(self.xy), predicate="dwithin", distance=18)
        self.clear[covered] = False

    def estimate(self, poly):
        if poly.area < 250:
            return None, "small_footprint"
        xy = np.array(poly.centroid.coords[0])
        bounds = np.array(poly.bounds).reshape((2, 2))
        radius = np.linalg.norm(np.maximum(abs(bounds - xy).max(axis=0), 0))
        ids = np.asarray(self.tree.query_ball_point(xy, radius + 115), dtype=int)
        if not len(ids):
            return None, "no_ground"
        pts = points(self.xy[ids])
        # A centre near the edge is mostly a mixed roof/street pixel.
        inside = poly.buffer(-3).contains(pts)
        if not inside.any():
            return None, "no_roof_pixel"
        ground = ids[self.clear[ids] & (poly.distance(pts) <= 115)]
        if len(ground) < 8:
            return None, "no_ground"
        dx = self.xy[ground] - xy
        # Ground samples must surround the footprint rather than extrapolate
        # an entirely uphill or downhill cluster across it.
        angles = np.sort(np.arctan2(dx[:, 1], dx[:, 0]))
        if np.max(np.diff(np.r_[angles, angles[0] + np.pi * 2])) > np.pi:
            return None, "one_sided_ground"
        a = np.column_stack((dx, np.ones(len(dx))))
        heights = self.z[ground]
        coef = np.linalg.lstsq(a, heights, rcond=None)[0]
        residual = heights - a @ coef
        keep = (residual >= np.percentile(residual, 10)) & (residual <= np.percentile(residual, 75))
        coef = np.linalg.lstsq(a[keep], heights[keep], rcond=None)[0]
        if np.hypot(*coef[:2]) > 0.12 or np.percentile(abs(heights - a @ coef), 75) > 2.5:
            return None, "slope_or_rough_ground"
        roof = ids[inside]
        relief = self.z[roof] - ((self.xy[roof] - xy) @ coef[:2] + coef[2])
        h = float(np.median(relief))
        if not 4.0 <= h <= 55.0 or np.ptp(relief) > 12:
            return None, "unresolved_relief"
        return (h, coef), None


def local_context(raw, project, origin, dem):
    info = raw["city_source"]
    s, w, n, e = info["bbox_swne"]
    ids, ll = zip(*[(el["id"], (el["lon"], el["lat"])) for el in raw["elements"] if el["type"] == "node"])

    def project_local(ll):
        x, y = project.transform(*np.asarray(ll).T)
        return np.round(np.column_stack((x - origin[0], y - origin[1])), 2)

    nodes = dict(zip(ids, project_local(ll)))
    clip = Polygon(project_local(box(w, s, e, n).exterior.coords))
    ways = {el["id"]: el for el in raw["elements"] if el["type"] == "way"}
    lines = {i: LineString([nodes[j] for j in way["nodes"]]) for i, way in ways.items()
             if len(way["nodes"]) > 1 and all(j in nodes for j in way["nodes"])}
    buildings, footprints, roads, green, excluded = [], [], [], [], []

    def add_area(oid, tags, geom):
        if not geom.intersects(clip):
            return
        polys = valid_polygons(geom)
        name = tags.get("name:he") or tags.get("name", "")
        if tags.get("building") not in (None, "no"):
            for poly in polys:
                if poly.area < 15 or not poly.intersects(clip):
                    continue
                h, source = tagged_height(tags)
                b = {"id": oid, "name": name, "btype": tags["building"], "height_m": h, "height_source": source,
                     "area_m2": round(poly.area, 1), "centroid": np.round(poly.centroid.coords[0], 2).tolist(),
                     "ring": list(poly.exterior.coords)}
                if poly.interiors:
                    b["holes"] = [list(r.coords) for r in poly.interiors]
                buildings.append(b)
                footprints.append(poly)
        kind = area_kind(tags)
        if kind:
            clipped = [p for poly in polys for p in valid_polygons(set_precision(poly.intersection(clip), 0.01))]
            if clipped:
                target = excluded if kind in ("parking", "beach") else green
                target.append({"id": oid, "kind": kind, "geometry_local": mapping(
                    clipped[0] if len(clipped) == 1 else MultiPolygon(clipped))})

    area_members = set()
    for rel in raw["elements"]:
        tags = rel.get("tags", {})
        if rel["type"] == "relation" and tags.get("type") == "multipolygon" and (tags.get("building") or area_kind(tags)):
            geom = area_rel(rel, lines)
            if geom is None:
                raise ValueError(f"Incomplete thematic OSM multipolygon {rel['id']}")
            add_area(f"relation/{rel['id']}", tags, geom)
            area_members.update(m["ref"] for m in rel["members"] if m["type"] == "way" and m["role"] != "inner")

    for i, line in lines.items():
        tags = ways[i].get("tags", {})
        if i not in area_members and line.is_closed and (tags.get("building") or area_kind(tags)):
            add_area(i, tags, Polygon(line.coords))
        if tags.get("highway") and tags.get("area") != "yes":
            for part in get_parts(line.intersection(clip)):
                if part.geom_type == "LineString" and part.length > 0:
                    roads.append({"id": i, "highway": tags["highway"], "ref": tags.get("ref", ""),
                                  "name": tags.get("name:he") or tags.get("name", ""),
                                  "coords": np.round(part.coords, 2).tolist()})

    relief = RoofRelief(dem, project, origin, footprints, clip.bounds)
    rejected = Counter()
    for b, poly in zip(buildings, footprints):
        if b["height_source"]:
            continue
        estimate, reason = relief.estimate(poly)
        if estimate:
            h, plane = estimate
            b.update(height_m=round(h, 2), height_source="glo30_residual",
                     ground_plane=[round(float(v), 4) for v in plane])
        else:
            b.update(height_m=class_height(b["btype"], poly.area), height_source="class_prior")
            rejected[reason] += 1
    return {"source": info, "buildings": buildings, "roads": roads, "green_areas": green, "exclusion_areas": excluded,
            "dsm_rejections": dict(rejected)}


def lower_city_roof_cells(z, xs, ns, osm, protected_bounds):
    """Subtract supported roof bumps from the regional DSM, not from surveyed site terrain.

    Only the same accepted residuals used to anchor roofs can lower the grid;
    outside the immediate footprint, taper to the original surface over one cell.
    """
    ground = z.copy()
    step = max(abs(xs[1] - xs[0]), abs(ns[1] - ns[0]))
    x0, n0, x1, n1 = protected_bounds
    for b in osm["buildings"]:
        if b["height_source"] != "glo30_residual":
            continue
        poly = Polygon(b["ring"], b.get("holes"))
        w, s, e, n = poly.bounds
        ix = np.flatnonzero((xs >= w - step * 2) & (xs <= e + step * 2))
        iy = np.flatnonzero((ns >= s - step * 2) & (ns <= n + step * 2))
        xx, nn = np.meshgrid(xs[ix], ns[iy])
        distance = poly.distance(points(xx, nn))
        weight = np.clip(1.7 - distance / step, 0, 1)
        weight[(xx >= x0) & (xx <= x1) & (nn >= n0) & (nn <= n1)] = 0
        a, c, base = b["ground_plane"]
        plane = base + (xx - b["centroid"][0]) * a + (nn - b["centroid"][1]) * c
        patch = np.ix_(iy, ix)
        proposal = z[patch] - weight * np.clip(z[patch] - plane, 0, b["height_m"] + 1)
        ground[patch] = np.minimum(ground[patch], proposal)
    return ground
