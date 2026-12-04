"""Illustrative street furniture on XPLAN streets 5/3 and one pedestrian link.

Cell 412 shares real frontages with 501 and 502, between residential 8 and
civic 201. 8 and 16 share a residential boundary; 411/414 run along the
streets, not between those plots. None of these are surveyed fixture locations.
"""
import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import linemerge, nearest_points, unary_union
import trimesh

from roads import crosswalk_layout, road_surfaces
from vegetation import Obstacles
from terrain_surface import MeshHeights, grid_height


ASSET = "proposed-infrastructure.json"
STREETS = ("501", "502")  # Street 5, Street 3
OPEN = "412"
LAMP_RADIUS = 0.94  # Encloses every vertex of post, arm, mounting shoe and lens.
MAX_RAW, MAX_GZIP = 12_000, 4_500
AUDIT_PLAN = Path(__file__).with_name("infrastructure-plan.json")

PROVENANCE = {
    "layer_en": "Proposed streetlights and pedestrian stairs (illustrative)",
    "layer_he": "פנסי רחוב ומדרגות הולכי רגל מוצעים (להמחשה)",
    "confidence": "scenario_estimate",
    "source": "XPLAN 355-0578310 v31, local ITM land-use boundaries and modeled proposed ground",
    "url": "https://mavat.iplan.gov.il/SV4/1/3000902207/310",
    "notes_en": "Lamps on Streets 5 and 3 and a stone stair/walk through open-space cell 412, between plot 8 and civic 201. Plots 8 and 16 share a boundary, not a public crossing. Alignments, grades and fixtures are illustrative, not an engineering or accessibility plan.",
    "notes_he": "הפנסים לאורך רחובות 5 ו־3 והשביל המדורג בשטח הציבורי הפתוח 412, בין מגרש 8 למגרש הציבורי 201, להמחשה. למגרשים 8 ו־16 גבול משותף ללא מעבר ציבורי. המיקום, השיפועים והפרטים אינם תוכנית הנדסית או תוכנית נגישות.",
}


def read(path):
    return json.loads(path.read_bytes())


def local_plan(cells):
    parcels = {c["num"]: shape(c["geometry_local"]) for c in cells}
    roads = [parcels[c["num"]] for c in cells if c["group"] == "road"]
    if not all(any(c["num"] == k and c["group"] == group for c in cells)
               for k, group in [(OPEN, "open_space"), *((s, "road") for s in STREETS)]):
        raise ValueError("Missing or redesignated statutory street/open-space cells")
    return parcels, roads


class Ground:
    """Use delivered triangle elevations, including the regional mesh beyond the site."""
    def __init__(self, out):
        v = trimesh.load(out / "terrain-site-proposed.glb", force="mesh", process=False).vertices
        xs, ns = np.unique(v[:, 0]), np.unique(-v[:, 2])
        h = np.full((len(ns), len(xs)), np.nan)
        h[np.searchsorted(ns, -v[:, 2]), np.searchsorted(xs, v[:, 0])] = v[:, 1]
        self.site = xs, ns, h
        self.region = MeshHeights(trimesh.load(out / "terrain-regional.glb", force="mesh", process=False))

    def at(self, x, n):
        xs, ns, h = self.site
        if xs[0] <= x <= xs[-1] and ns[0] <= n <= ns[-1]:
            return grid_height(xs, ns, h, x, n)
        y = float(self.region.sample(x, n))
        if not math.isfinite(y):
            raise ValueError("Infrastructure outside terrain")
        return y

    def panel_samples(self, quad):
        """Extrema of top-minus-ground occur at vertices of the triangle overlay.

        Checking just corners (or the path centerline) misses diagonal ridges
        that cut across a tread or expose its downhill side. Return ground and
        the longitudinal interpolation weight of each *rendered* top triangle.
        """
        xs, ns, _ = self.site
        result = []
        for ids, weights in (([0, 1, 2], [0, 1, 1]), ([0, 2, 3], [0, 1, 0])):
            tri = quad[ids]
            top = Polygon(tri)
            lo, hi = tri.min(axis=0), tri.max(axis=0)
            coeff = np.linalg.solve(np.column_stack((tri, np.ones(3))), weights)
            for i in range(xs.searchsorted(lo[0])-1, xs.searchsorted(hi[0])):
                for j in range(ns.searchsorted(lo[1])-1, ns.searchsorted(hi[1])):
                    sw, ne = (xs[i], ns[j]), (xs[i+1], ns[j+1])
                    for other in ((xs[i+1], ns[j]), (xs[i], ns[j+1])):
                        cut = top.intersection(Polygon((sw, ne, other)))
                        if cut.area < 1e-12:
                            continue
                        for x, n in cut.exterior.coords[:-1]:
                            result.append((self.at(x, n), x*coeff[0] + n*coeff[1] + coeff[2]))
        return np.array(result).T


class Masks:
    def __init__(self, out, parcels, roads, coast):
        self.parcels = parcels
        self.corridor, self.asphalt, self.junctions = road_surfaces(roads)
        self.crossings = unary_union([band for _, band, _ in crosswalk_layout(self.asphalt)])
        self.solid = Obstacles(out, coast, read(out / "osm-buildings.json")).index
        trees = read(out / "carmel-trees.json")
        self.centers = shapely.STRtree([Point(x, -z) for x, _, z, *_ in trees])
        self.radii = np.array([t[3] for t in trees])
        self.tree_search = self.radii.max() + 2

    def clearance(self, geom):
        indices = self.centers.query(geom, predicate="dwithin", distance=self.tree_search)
        return (min(shapely.distance(self.centers.geometries[indices], geom) - self.radii[indices])
                if len(indices) else self.tree_search - self.radii.max())

    def clear_solid(self, geom, margin):
        return not len(self.solid.query(geom, predicate="dwithin", distance=margin))

    def lamp_allowed(self, p, street, walk):
        r = LAMP_RADIUS + 0.02
        return (street.contains(p) and street.boundary.distance(p) > r
                and self.corridor.contains(p) and self.corridor.boundary.distance(p) > r
                and r < self.asphalt.distance(p) < 1.65 and self.junctions.distance(p) > r
                and self.crossings.distance(p) > r and walk.distance(p) > r
                and self.clear_solid(p, r) and self.clearance(p) > r)


def frontage(masks, street):
    contact = masks.parcels[OPEN].boundary.intersection(masks.parcels[street].boundary)
    if contact.geom_type == "MultiLineString":
        contact = linemerge(contact)
    if contact.geom_type != "LineString" or contact.length < 6:
        raise ValueError(f"No continuous open-space frontage on {street}")
    return contact


def cross_section(edges, t):
    return edges[0] * (1-t) + edges[1] * t


def panel(edges, a, b):
    low, high = cross_section(edges, a), cross_section(edges, b)
    return np.array([low[0], high[0], high[1], low[1]])


def find_walk(masks):
    open_space = masks.parcels[OPEN]
    # Form complete, ~2m-wide strips between the two shared frontages. Pull
    # endpoints 1 cm inside the lot before rounding; no projected apron on a road.
    choices = []
    for street in STREETS:
        line = frontage(masks, street)
        options = []
        for d in np.arange(2, line.length-2, .5):
            face = np.array(sorted([line.interpolate(d+s).coords[0] for s in (-1.1, 1.1)],
                                   key=lambda p: p[1]))
            center = np.array(open_space.centroid.coords[0]) - face.mean(axis=0)
            options.append(np.round(face + .01*center/np.linalg.norm(center), 4))
        choices.append(options)
    best = None
    for a in choices[0]:
        for b in choices[1]:
            edges = np.array([a, b])
            strip = Polygon(panel(edges, 0, 1))
            if not (open_space.covers(strip) and masks.clear_solid(strip, .12)):
                continue
            clearance = masks.clearance(strip)
            if clearance > .15:
                # Prefer space between the real tree crowns, not a centerline
                # threading trunks below an overhanging canopy.
                score = min(2, clearance) - .01*np.linalg.norm(b.mean(axis=0)-a.mean(axis=0))
                if best is None or score > best[0]:
                    best = score, edges
    if best is None:
        raise ValueError("No unobstructed full-width link through cell 412")
    return best[1]


def walk_surface(edges, ground):
    length = np.linalg.norm(np.diff(edges.mean(axis=1), axis=0))
    knots = np.linspace(0, 1, round(length/.245)+1)
    levels = [max(ground.at(*p) for p in np.linspace(*cross_section(edges, t), 7)) for t in knots]
    rows = []
    i = 0
    while i < len(knots)-1:
        j = i+1
        while j+1 < len(knots) and j-i < 5 and abs(levels[j+1]-levels[i]) < .16:
            j += 1
        a, b = round(float(knots[i]), 6), round(float(knots[j]), 6)
        h, w = ground.panel_samples(panel(edges, a, b))
        if abs(levels[j]-levels[i]) / ((b-a)*length) <= .11:
            y0, y1 = levels[i], levels[j]  # grade the approaches, not the stair treads
            pad = max(h - (y0*(1-w) + y1*w)) + .035
            y0, y1 = y0+pad, y1+pad
        else:
            y0 = y1 = max(h) + .035
        rows.append([b, round(y0, 3), round(y1, 3), round(min(h)-.06, 3)])
        i = j
    return {"cell": OPEN, "streets": list(STREETS), "edges": edges.tolist(), "panels": rows}


def street_lamps(masks, walk, ground):
    lamps, used = {}, []
    for cell, count in zip(STREETS, (26, 54)):
        street = masks.parcels[cell]
        ring = street.buffer(-1.16).exterior
        candidates = []
        for d in np.arange(0, ring.length, 1.5):
            xy = np.round(ring.interpolate(d).coords[0], 2)
            p = Point(xy)
            if masks.lamp_allowed(p, street, walk):
                candidates.append(xy)
        # Stratify along *usable curb length*, including both sides. Suppress
        # near duplicates across short mouths, seams and the loop ends.
        points = np.array(candidates)
        if len(points) < count:
            raise ValueError(f"Insufficient eligible curb on cell {cell}")
        ends = {int(np.argmin(points[:, 1])), int(np.argmax(points[:, 1]))}
        lamps[cell] = []
        for k in range(count):
            mid = (k+.5)*len(points)/count
            for i in sorted(range(k*len(points)//count, (k+1)*len(points)//count),
                            key=lambda j: (j not in ends, abs(j-mid))):
                x, n = points[i]
                if any(math.hypot(x-px, n-pn) < 9 for px, pn in used):
                    continue
                nearest = nearest_points(Point(x, n), masks.asphalt)[1]
                yaw = math.atan2(nearest.y-n, nearest.x-x)
                lamps[cell].append([x, round(ground.at(x, n), 3), -n, round(yaw, 4)])
                used.append((x, n))
                break
    if not 70 <= len(used) <= 90:
        raise ValueError(f"Only {len(used)} eligible streetlights")
    return lamps


def export_infrastructure(out, cells, coast):
    masks = Masks(out, *local_plan(cells), coast)
    ground = Ground(out)
    edges = find_walk(masks)
    walk = walk_surface(edges, ground)
    data = {"lamps": street_lamps(masks, Polygon(panel(edges, 0, 1)), ground), "walk": walk}
    raw = json.dumps(data, separators=(",", ":"), allow_nan=False).encode()
    if len(raw) > MAX_RAW or len(gzip.compress(raw, 6)) > MAX_GZIP:
        raise ValueError("Infrastructure payload exceeds budget")
    (out / ASSET).write_bytes(raw)
    print(f"[INFRA] {sum(map(len, data['lamps'].values()))} lamps; {len(walk['panels'])} stone panels in XPLAN 412; {len(raw)} bytes")


def audit(data, masks, ground, report):
    errors = report["errors"]
    walk, lamps = data["walk"], data["lamps"]
    if walk["cell"] != OPEN or tuple(walk["streets"]) != STREETS or set(lamps) != set(STREETS):
        raise ValueError("Wrong statutory route/street identifiers")
    edges = np.asarray(walk["edges"], dtype=float)
    if edges.shape != (2, 2, 2) or not np.isfinite(edges).all():
        raise ValueError("Invalid walkway frontages")
    strip = Polygon(panel(edges, 0, 1))
    if not strip.is_valid or not strip.exterior.is_ccw or not masks.parcels[OPEN].covers(strip):
        raise ValueError("Walkway leaves statutory open space or is folded")
    if (any(strip.intersection(p).area > 1e-5 for k, p in masks.parcels.items() if k != OPEN)
            or masks.asphalt.intersects(strip) or not masks.clear_solid(strip, .1)
            or masks.clearance(strip) < .1):
        errors.append("Walkway intersects a parcel, roadway, building, wall or tree envelope")
    endpoint_gaps = []
    for face, street in zip(edges, STREETS):
        line = LineString(face)
        if not (1.8 <= line.length <= 2.4 and frontage(masks, street).buffer(.025).covers(line)):
            errors.append(f"Walkway does not terminate at the {street} sidewalk")

    rows = np.asarray(walk["panels"], dtype=float)
    if (rows.ndim != 2 or rows.shape[1] != 4 or not 3 <= len(rows) <= 180
            or not np.isfinite(rows).all() or rows[-1, 0] != 1
            or np.min(np.diff(rows[:, 0], prepend=0)) <= 0):
        raise ValueError("Invalid or disconnected stone panel stationing")
    length = float(np.linalg.norm(np.diff(edges.mean(axis=1), axis=0)))
    a = 0
    clearances, widths = [], []
    for b, y0, y1, toe in rows:
        q = panel(edges, a, b)
        h, w = ground.panel_samples(q)
        gap = y0*(1-w) + y1*w - h
        width = Polygon(q).area / (length*(b-a))
        widths.append(width)
        clearances.append(gap.max())
        if (min(gap) < .023 or max(gap) > .48 or not .03 < min(h)-toe < .10
                or not 1.75 <= width <= 2.4 or not .225 <= (b-a)*length <= 1.55
                or abs(y1-y0)/((b-a)*length) > .13):
            errors.append(f"Stone panel at {a*length:.2f} m buried, floating, too narrow or off grade")
        a = b
    jumps = rows[1:, 1] - rows[:-1, 2]
    for face, y in zip(edges, (rows[0, 1], rows[-1, 2])):
        endpoint_gaps += [y-ground.at(*p) for p in np.linspace(*face, 15)]
    if max(endpoint_gaps) > .20:
        errors.append("Walkway terminal face too high above its sidewalk")
    report.update(walk_cell=OPEN, walk_length_m=round(length, 2), net_rise_m=round(rows[-1, 2]-rows[0, 1], 3),
                  min_width_m=round(min(widths), 2), flat_treads=int((rows[:, 1] == rows[:, 2]).sum()),
                  graded_panels=int((rows[:, 1] != rows[:, 2]).sum()),
                  max_riser_m=round(max(abs(jumps)), 3), max_side_exposure_m=round(max(clearances), 3),
                  max_landing_lip_m=round(max(endpoint_gaps), 3))
    if (report["max_riser_m"] > .205 or min(jumps) < -.025 or report["flat_treads"] < 10
            or report["graded_panels"] < 2):
        errors.append("Excessive/descending riser or missing stair flight/graded approaches")

    used = []
    by_street = {}
    margins = []
    for street in STREETS:
        p = masks.parcels[street]
        group = np.asarray(lamps[street], dtype=float)
        if (group.ndim != 2 or group.shape[1] != 4 or not len(group)
                or not np.isfinite(group).all()):
            raise ValueError(f"Malformed streetlight tuples on street cell {street}")
        by_street[street] = len(group)
        if np.ptp(group[:, 2]) < .8*(p.bounds[3]-p.bounds[1]):
            errors.append(f"Lamps do not extend along street cell {street}")
        for x, y, z, yaw in group:
            n = -z
            pos = Point(x, n)
            if not masks.lamp_allowed(pos, p, strip):
                errors.append(f"Street {street} lamp ({x},{n}) violates clearance envelope")
            margins.append([masks.asphalt.distance(pos), masks.junctions.distance(pos), masks.crossings.distance(pos),
                            masks.solid.geometries[masks.solid.nearest(pos)].distance(pos),
                            min(shapely.distance(masks.centers.geometries, pos) - masks.radii)])
            near = nearest_points(pos, masks.asphalt)[1]
            angle = math.atan2(near.y-n, near.x-x)
            if (not math.isclose(ground.at(x, n), y, abs_tol=.003)
                    or math.cos(angle-yaw) < .995):
                errors.append(f"Street {street} lamp ({x},{n}) is off ground or not curb-facing")
            if any(math.hypot(x-px, n-pn) < 8.99 for px, pn in used):
                errors.append(f"Street {street} lamp ({x},{n}) duplicates a nearby pole")
            used.append((x, n))
    labels = ("asphalt", "junction_mask", "crossing_landing", "structure_mask", "tree_crown")
    report.update(lamps=len(used), lamps_by_cell=by_street,
                  lamp_envelope_clearance_m=dict(zip(labels, (np.min(margins, axis=0)-LAMP_RADIUS).round(3))))
    if not 70 <= len(used) <= 90 or min(by_street.values()) < 15:
        errors.append("Expected 70–90 lamps distributed along both streets")


def validate_infrastructure(out, work):
    """Stage 5 interface: errors + per-street, terrain, route and payload metrics.

    Without pipeline/work, replay the same road/landing masks from a checked-in
    millimetre-rounded XPLAN subset. No GIS audit silently becomes a count check.
    """
    report = {"errors": []}
    try:
        plan = work / "plan-cells-local.json"
        report["plan_source"] = "work" if plan.is_file() else "pinned_xplan_extract"
        cells = read(plan if plan.is_file() else AUDIT_PLAN)["cells"]
        raw = (out / ASSET).read_bytes()
        report.update(raw_bytes=len(raw), gzip_bytes=len(gzip.compress(raw, 6)))
        if len(raw) > MAX_RAW or report["gzip_bytes"] > MAX_GZIP:
            raise ValueError("Infrastructure payload exceeds budget")
        coast = read(out / "scene-metadata.json")["terrain"]["coastline_local_en"]
        audit(json.loads(raw), Masks(out, *local_plan(cells), coast), Ground(out), report)
    except (OSError, ValueError, KeyError, TypeError, IndexError, shapely.errors.GEOSException) as exc:
        report["errors"].append(f"Invalid proposed infrastructure: {exc}")
    return report
