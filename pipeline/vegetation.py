"""Deterministic Carmel planting and a separate audit of the delivered instances.

Coordinates here are local ITM (east, north); the output tuple is Three.js
[east, proposed ground, -north, maximum crown radius, height, species, source,
 optional existing-ground elevation]. Forest and scrub are modeled, not surveyed trees.
"""
from collections import Counter, defaultdict
import json
import math
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
import shapely
from shapely import STRtree
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import unary_union
import trimesh

from roads import road_surfaces
from terrain_surface import MeshHeights


PINE, CYPRESS, OLIVE, MAQUIS = range(4)
CAD, PLAN_STREET, OSM_STREET, OSM_GREEN, WC_TREE, WC_SCRUB = range(6)
SOURCES = ("cad", "plan_street", "osm_street", "osm_green", "worldcover_10", "worldcover_20")
SPECIES = ("aleppo_pine", "cypress", "olive_oak", "maquis")
TARGET = 4050

# Illustrative right-of-way half widths, not surveyed road edges. Include the
# full painted regional road, especially the divided Route 4 / Highway 2 links.
ROAD_HALF_WIDTH = {
    "motorway": 13, "trunk": 11, "primary": 9, "secondary": 7.5, "tertiary": 6,
    "residential": 4.5, "living_street": 4, "unclassified": 4.5, "service": 3,
    "track": 3.5, "footway": 2, "path": 2, "cycleway": 2, "steps": 2,
}


def _read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _road_width(road):
    highway = road.get("highway", "residential")
    if highway.endswith("_link"):
        return 5.5
    return ROAD_HALF_WIDTH.get(highway, 5)


def _parts(geom):
    if geom.is_empty:
        return []
    return list(geom.geoms) if hasattr(geom, "geoms") else [geom]


def _transform(geom, angle, cx, cn):
    c, s = math.cos(angle), math.sin(angle)
    return affine_transform(geom, [c, -s, s, c, cx, cn])


def _projected_glb(path):
    from city_glb import load_city
    mesh = (load_city(path).to_geometry() if path.name == "osm-complex.glb"
            else trimesh.load(path, force="mesh", process=False))
    faces = mesh.triangles[:, :, [0, 2]].copy()
    faces[:, :, 1] *= -1
    a, b = faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0]
    keep = np.abs(a[:, 0]*b[:, 1] - a[:, 1]*b[:, 0]) > 1e-6
    return shapely.union_all(shapely.polygons(faces[keep]), grid_size=0.01)


class Obstacles:
    def __init__(self, out, coast, instances, cells=None, osm=None):
        labels, polygons = [], []

        def add(label, geom):
            for part in _parts(geom):
                if not part.is_empty and part.area:
                    polygons.append(part)
                    labels.append(label)

        coast = sorted(coast, key=lambda p: p[1])
        west = min(x for x, _ in coast) - 20000
        # Coarse water-mask registration and beach/dune margin, in metres.
        add("sea_or_beach", Polygon([(west, coast[0][1]), *coast, (west, coast[-1][1])]).buffer(100))
        for b in instances:
            dx, _, dz = b["size"]
            x, _, z = b["pos"]
            # Use the shipped centres/axes, not an approximation from the raw ring.
            footprint = _transform(box(-dx/2, -dz/2, dx/2, dz/2), b["rotY"], x, -z)
            add("osm_building", footprint.buffer(1))

        for number in (1960, 1961):
            model = _read(out / f"project{number}-architecture.json")
            for variant in (model, model["sheves_scenario"]):
                for plot in variant["plots"]:
                    for b in plot["buildings"]:
                        rects = [box(min(v["u0"], v.get("balcony_u0", v["u0"])), v["v0"],
                                     max(v["u1"], v.get("balcony_u1", v["u1"])), v["v1"]) for v in b["volumes"]]
                        add("planned_building", _transform(unary_union(rects), b["angle_rad"], *b["center_local"]).buffer(0.6))
        for name, label in (("buildings-public", "planned_building"), ("buildings-planned-other", "planned_building"),
                            ("retaining-walls", "retaining_wall"), ("roundabouts", "island")):
            add(label, _projected_glb(out / f"{name}.glb").buffer(0.1))
        # Audit exact rendered roofs of the complex/polygon stock as well. In
        # particular, simplification may put a roof edge outside its source ring.
        complex_glb = out / "osm-complex.glb"
        if complex_glb.exists():
            add("osm_building", _projected_glb(complex_glb).buffer(0.6))

        if cells is not None:
            roads = []
            for cell in cells:
                group = cell["group"]
                if group in ("road", "parking", "engineering"):
                    poly = shape(cell["geometry_local"])
                    add(group, poly)
                    if group == "road":
                        roads.append(poly)
            corridor, _, _ = road_surfaces(roads)
            add("road", corridor)
        if osm is not None:
            for b in osm["buildings"]:
                add("osm_building", Polygon(b["ring"], b.get("holes", [])).buffer(0.6))
            for road in osm["roads"]:
                if len(road["coords"]) >= 2:
                    add("road", LineString(road["coords"]).buffer(_road_width(road)))
            for area in osm.get("exclusion_areas", []):
                add(area["kind"], shape(area["geometry_local"]).buffer(0))
            for area in osm.get("green_areas", []):
                if area["kind"] == "pitch":
                    add("sports_pitch", shape(area["geometry_local"]).buffer(0))
        self.index = STRtree(polygons)
        self.labels = np.array(labels)


class Cover:
    def __init__(self, path):
        with np.load(path) as wc:
            self.xs, self.ns, self.classes = wc["xs"], wc["ns"], wc["classes"]
        self.dx, self.dn = np.diff(self.xs[:2])[0], np.diff(self.ns[:2])[0]
        if self.classes.shape != (len(self.ns), len(self.xs)) or min(self.dx, self.dn) <= 0:
            raise ValueError("Expected a north-increasing WorldCover grid in local ITM")
        # A conservative test for the *whole crown* against water pixels:
        # account for both query-point and water-pixel half diagonals.
        self.water_clearance = (distance_transform_edt(self.classes != 80, sampling=(self.dn, self.dx))
                                - math.hypot(self.dx, self.dn))

    def index(self, x, n):
        return (np.rint((n - self.ns[0]) / self.dn).astype(int),
                np.rint((x - self.xs[0]) / self.dx).astype(int))

    def in_bounds(self, x, n, radius):
        return (self.xs[0]+radius <= x <= self.xs[-1]-radius
                and self.ns[0]+radius <= n <= self.ns[-1]-radius)


def _habitat_weights(cover, rng):
    # Sampling effort is a smooth field in metres, independent of the site mesh.
    # Reserve regional context while giving mapped stands along the near ridge
    # enough stems to read at balcony distance. Neither lobe creates habitat.
    x, n = np.meshgrid(cover.xs, cover.ns)
    nearby = np.exp(-((x-100)/650)**2 - (n/850)**2)
    ridge = np.exp(-((x-420)/370)**2 - ((n-30)/750)**2)
    texture = gaussian_filter(rng.normal(size=x.shape), 3.5)
    groves = np.exp(0.65*np.clip(texture / max(texture.std(), 1e-9), -1.6, 1.6))
    return groves * (0.07 + 1.3*nearby + 4.2*ridge)


def _developed_land(cells):
    return unary_union([shape(c["geometry_local"]) for c in cells
                        if c["group"] not in ("open_space", "nature_reserve")])


def _size(rng, species):
    # Crown radius and total height ranges (metres) are illustrative.
    r0, r1, h0, h1 = ((2.8, 4.8, 6.8, 12.5), (1.1, 2.0, 7.0, 13.8),
                      (2.1, 3.9, 4.3, 7.5), (0.9, 2.25, 0.75, 2.65))[species]
    return rng.uniform(r0, r1), rng.uniform(h0, h1)


def place_vegetation(cells, cad_trees, terrain, osm, coast, instances, out, work):
    rng = np.random.default_rng(19612021)
    obstacles = Obstacles(out, coast, instances, cells, osm)
    cover = Cover(work / "worldcover-local.npz")
    trees, bins, counts = [], defaultdict(list), Counter()
    developed = _developed_land(cells)
    shapely.prepare(developed)

    def plant(x, n, radius, height, species, source):
        x, n, radius, height = [round(float(v), 1) for v in (x, n, radius, height)]
        if not (terrain.xs_reg[0]+radius < x < terrain.xs_reg[-1]-radius
                and terrain.ns_reg[0]+radius < n < terrain.ns_reg[-1]-radius
                and cover.in_bounds(x, n, radius)):
            return False
        j, i = cover.index(x, n)
        if cover.water_clearance[j, i] <= radius:
            return False
        if source in (WC_TREE, WC_SCRUB) and (cover.classes[j, i] != (10 if source == WC_TREE else 20)
                                               or shapely.contains_xy(developed, x, n)):
            return False
        p = Point(x, n)
        if len(obstacles.index.query(p, predicate="dwithin", distance=radius + 0.08)):
            return False
        # All drawn crowns fit their serialized radius; even the two largest
        # radii sum to <10 m, so adjacent hash buckets cover every possible hit.
        bx, bn = math.floor(x/10), math.floor(n/10)
        for sx in range(bx-1, bx+2):
            for sn in range(bn-1, bn+2):
                for px, pn, pr in bins.get((sx, sn), ()):
                    if math.hypot(x-px, n-pn) < radius+pr:
                        return False
        ground, existing = terrain.proposed(x, n), terrain.existing(x, n)
        if not (math.isfinite(ground) and math.isfinite(existing)):
            raise ValueError(f"No terrain face under vegetation at ({x}, {n})")
        if min(ground, existing) < 5 and x < -2100:
            return False
        row = [x, round(ground, 2), -n, radius, height, species, source]
        if round(existing, 2) != row[1]:
            row.append(round(existing, 2))
        trees.append(row)
        bins[bx, bn].append((x, n, radius))
        counts[source] += 1
        return True

    cad = np.asarray(cad_trees, dtype=float).reshape(-1, 3)
    spacing = cKDTree(cad[:, :2]).query(cad[:, :2], k=2)[0][:, 1]
    for (x, n, symbol), separation in zip(cad, spacing):
        # On closely planted rows the drawn canopy symbols overlap. Size both
        # neighbours to the spacing rather than silently dropping alternate stems.
        r = max(1.45, min(symbol, 4.2, 0.48*separation))
        height = max(3.2, min(symbol, 4.2)*rng.uniform(1.8, 2.35))
        for scale in (1, 0.81, 0.64):
            if plant(x, n, max(1.35, r*scale), height*(0.6 + 0.4*scale), OLIVE if symbol < 3.3 else PINE, CAD):
                break

    for cell in cells:
        if cell["num"] in ("501", "502"):
            for poly in _parts(shape(cell["geometry_local"]).buffer(3.9)):
                for d in np.arange(6, poly.exterior.length, 13.5):
                    p = poly.exterior.interpolate(d)
                    plant(p.x, p.y, rng.uniform(2, 3), rng.uniform(5, 6.8), OLIVE, PLAN_STREET)

    # Use nearby mapped city blocks, not rural tracks or expressways, to guide
    # streetside shade planting. Randomize candidates before applying the quota.
    city = STRtree([Point(b["centroid"]) for b in osm["buildings"]])
    street_candidates = []
    for road in osm["roads"]:
        if road["highway"] not in ("residential", "living_street", "tertiary", "unclassified") or len(road["coords"]) < 2:
            continue
        line = LineString(road["coords"])
        for d in np.arange(rng.uniform(2, 18), line.length-1, rng.uniform(18, 30)):
            p, a, b = line.interpolate(d), line.interpolate(d-1), line.interpolate(d+1)
            dx, dn = b.x-a.x, b.y-a.y
            length = math.hypot(dx, dn)
            if length < 0.01 or not len(city.query(p, predicate="dwithin", distance=65)):
                continue
            for side in (-1, 1):
                r = rng.uniform(1.85, 3.1)
                offset = side*(_road_width(road)+r+rng.uniform(1.2, 3.0))/length
                street_candidates.append((p.x-dn*offset, p.y+dx*offset, r, rng.uniform(4.4, 7.2), OLIVE, OSM_STREET))
    rng.shuffle(street_candidates)
    for candidate in street_candidates:
        if counts[OSM_STREET] >= 340:
            break
        plant(*candidate)

    green_candidates = []
    for area in osm.get("green_areas", []):
        kind = area["kind"]
        if kind not in ("park", "garden", "grass", "forest", "wood", "scrub", "recreation_ground"):
            continue
        for poly in _parts(shape(area["geometry_local"]).buffer(0)):
            x0, n0, x1, n1 = poly.bounds
            tries = min(3200, max(8, int((x1-x0)*(n1-n0)/75)))
            xs, ns = rng.uniform(x0, x1, tries), rng.uniform(n0, n1, tries)
            for i in np.flatnonzero(shapely.contains_xy(poly, xs, ns)):
                species = (MAQUIS if kind == "scrub" else PINE if kind in ("forest", "wood")
                           else int(rng.choice([OLIVE, CYPRESS, PINE], p=[0.78, 0.12, 0.10])))
                green_candidates.append((xs[i], ns[i], *_size(rng, species), species, OSM_GREEN))
    rng.shuffle(green_candidates)
    for candidate in green_candidates:
        if counts[OSM_GREEN] >= 350:
            break
        plant(*candidate)

    # Area sampling stays inside mapped 10 m pixels, not circular "forests".
    # A local-density falloff gives balcony views more detail; correlated
    # density makes groves, openings and scrub patches instead of a uniform lawn.
    density = _habitat_weights(cover, rng)
    for cls, source, limit in ((20, WC_SCRUB, 800), (10, WC_TREE, TARGET)):
        rows, cols = np.nonzero(cover.classes == cls)
        ranks = rng.exponential(size=len(rows)) / density[rows, cols]
        for k in np.argsort(ranks):
            if counts[source] >= limit or len(trees) >= TARGET:
                break
            j, i = rows[k], cols[k]
            species = MAQUIS if cls == 20 else (PINE if rng.random() < 0.88 else OLIVE)
            plant(cover.xs[i]+rng.uniform(-0.45, 0.45)*cover.dx, cover.ns[j]+rng.uniform(-0.45, 0.45)*cover.dn,
                  *_size(rng, species), species, source)
    if not (3900 <= len(trees) <= 4200 and counts[WC_TREE] and counts[WC_SCRUB]):
        raise ValueError(f"Insufficient eligible mapped habitat; {len(trees)} accepted: {counts}")
    print("[VEGETATION] Accepted by source:", {s: counts[i] for i, s in enumerate(SOURCES)})
    return trees


def _overlapping_crowns(x, n, r):
    pairs = cKDTree(np.column_stack([x, n])).query_pairs(2*r.max(), output_type="ndarray")
    i, j = pairs.T
    clash = np.hypot(x[i]-x[j], n[i]-n[j]) < r[i]+r[j]-1e-6
    return len(np.unique(pairs[clash]))


def _ridge_audit(x, n, species, source, cover):
    # Measure per hectare of mapped habitat, not per hectare of the rectangle:
    # broad clearings west of the ridge are mapped, and class 10 is not a tree census.
    reference = _read(Path(__file__).with_name("vegetation-ridge-habitat.json"))
    east, north = reference["east_edges_m"], reference["north_edges_m"]

    def histogram(px, pn):
        return np.histogram2d(px, pn, bins=(east, north))[0]

    report, errors = {"east_edges_m": east, "north_edges_m": north}, []
    for label, src, kind, cls in (("pine", WC_TREE, PINE, 10), ("maquis", WC_SCRUB, MAQUIS, 20)):
        wild = (source == src) & (species == kind)
        count = histogram(x[wild], n[wild])
        report[label] = {"stems": count.astype(int).tolist()}
        if cover is None:
            # Keep density checks live on an asset-only checkout. The reference
            # counts are source pixel areas, not targets learned from the trees.
            hectares = np.array(reference["pixel_counts"][str(cls)]) * reference["pixel_area_m2"] / 1e4
        else:
            j, i = np.nonzero(cover.classes == cls)
            hectares = histogram(cover.xs[i], cover.ns[j]) * cover.dx * cover.dn / 1e4
        report[label]["habitat_ha"] = hectares.round(3).tolist()
        # Test substantial stands only; lower the minimum beyond the focus ridge
        # rather than forcing identical density at a single outer boundary.
        area = hectares.sum(axis=1)
        min_per_ha = np.where(np.array(east[:-1]) < 650, 10, 6)
        for b in np.flatnonzero((area >= 1) & (count.sum(axis=1) < area*min_per_ha)):
            errors.append(f"Sparse mapped {label} at X={east[b]}..{east[b+1]}")
        for b, k in zip(*np.nonzero((hectares >= 1) & (count < 4*hectares))):
            errors.append(f"Gap in mapped {label} at X={east[b]}..{east[b+1]}, N={north[k]}..{north[k+1]}")
    return report, errors


def _grounding_audit(trees, x, n, out):
    def surface(name):
        return MeshHeights(trimesh.load(out / f"terrain-{name}.glb", force="mesh", process=False)).sample(x, n)

    regional = surface("regional")
    report = {}
    for mode in ("proposed", "existing"):
        roots = [t[7] if mode == "existing" and len(t) == 8 else t[1] for t in trees]
        # MeshHeights returns NaN outside faces, including the regional cutout.
        residual = np.abs(roots - np.fmax(regional, surface(f"site-{mode}")))
        finite = np.isfinite(residual)
        report[mode] = {
            "missing_surface": int(np.sum(~finite)),
            "off_ground": int(np.sum(residual > 0.006)),  # half the serialized centimetre + float tolerance
            "max_error_m": round(float(np.max(residual[finite])), 5) if finite.any() else None,
        }
    return report


def validate_vegetation(trees, out, work):
    """Rebuild masks and query the serialized instances in bulk, independently of placement.

    On a clean asset-only checkout rendered footprints, islands and the coastline
    remain auditable; full pipeline runs additionally check all original vectors and pixels.
    """
    errors = []
    if not 3900 <= len(trees) <= 4200:
        errors.append(f"Vegetation count {len(trees)} outside [3900, 4200]")
    valid = [t for t in trees if isinstance(t, list) and len(t) in (7, 8)
             and all(isinstance(v, (int, float)) and math.isfinite(v) for v in t)
             and t[3] > 0 and t[4] > 0 and t[5] in range(4) and t[6] in range(6)]
    if len(valid) != len(trees):
        errors.append(f"Malformed vegetation records: {len(trees)-len(valid)}")
    by_species = Counter(SPECIES[int(t[5])] for t in valid)
    by_source = Counter(SOURCES[int(t[6])] for t in valid)
    if not all(by_species[k] for k in SPECIES) or not all(by_source[k] for k in ("cad", "worldcover_10", "worldcover_20")):
        errors.append("Missing required species or CAD / WorldCover planting")
    plan_path, osm_path = work / "plan-cells-local.json", work / "osm-context-local.json"
    cells = _read(plan_path)["cells"] if plan_path.exists() else None
    osm = _read(osm_path) if osm_path.exists() else None
    coast = _read(out / "scene-metadata.json")["terrain"]["coastline_local_en"]
    obstacles = Obstacles(out, coast, _read(out / "osm-buildings.json"), cells, osm)
    violations = {str(label): 0 for label in np.unique(obstacles.labels)}
    wc_path = work / "worldcover-local.npz"
    ridge, grounding = {}, {}
    if valid:
        a = np.array([t[:7] for t in valid])
        x, z, n, r, species, source = a[:, 0], a[:, 1], -a[:, 2], a[:, 3], a[:, 5], a[:, 6]
        violations["overlapping_crowns"] = _overlapping_crowns(x, n, r)
        grounding = _grounding_audit(valid, x, n, out)
        for mode, check in grounding.items():
            if check["missing_surface"] or check["off_ground"]:
                errors.append(f"Vegetation roots disagree with {mode} terrain faces: {check}")
        rows, hits = obstacles.index.query(shapely.points(x, n), predicate="dwithin", distance=r)
        for label in np.unique(obstacles.labels[hits]):
            violations[str(label)] = len(np.unique(rows[obstacles.labels[hits] == label]))
        violations["low_coastal_sand"] = int(np.sum((x < -2100) & (z < 4.95)))
        cover = Cover(wc_path) if wc_path.exists() else None
        ridge, gaps = _ridge_audit(x, n, species, source, cover)
        errors.extend(gaps)
        if cover is not None:
            j, i = cover.index(x, n)
            inside = ((j >= 0) & (j < len(cover.ns)) & (i >= 0) & (i < len(cover.xs)))
            violations["outside_worldcover"] = int(np.sum(~inside))
            j, i = np.clip(j, 0, len(cover.ns)-1), np.clip(i, 0, len(cover.xs)-1)
            violations["water_pixel"] = int(np.sum(cover.water_clearance[j, i] <= r))
            cls = cover.classes[j, i]
            violations["wrong_habitat"] = int(np.sum(((source == WC_TREE) & ((cls != 10) | (species == MAQUIS)))
                                                       | ((source == WC_SCRUB) & ((cls != 20) | (species != MAQUIS)))))
        cad_path = work / "cad-footprints-local.json"
        if cad_path.exists():
            cad = np.asarray(_read(cad_path)["cad_trees"])
            anchors = STRtree(shapely.points(cad[:, 0], cad[:, 1]))
            matched, _ = anchors.query(shapely.points(x[source == CAD], n[source == CAD]),
                                       predicate="dwithin", distance=0.08)
            violations["off_cad_anchor"] = int(np.sum(source == CAD)) - len(np.unique(matched))
        if osm is not None:
            greens = [shape(g["geometry_local"]) for g in osm.get("green_areas", []) if g["kind"] in
                      ("park", "garden", "grass", "forest", "wood", "scrub", "recreation_ground")]
            if greens and not by_source["osm_green"]:
                errors.append("No mapped OSM green-area vegetation")
            elif greens:
                # Coordinates are serialized to decimetres; allow for XY rounding.
                idx = STRtree(greens)
                matched, _ = idx.query(shapely.points(x[source == OSM_GREEN], n[source == OSM_GREEN]),
                                       predicate="dwithin", distance=0.08)
                violations["outside_mapped_green"] = int(np.sum(source == OSM_GREEN)) - len(np.unique(matched))
        if cells and not by_source["plan_street"]:
            errors.append("No proposed streetside vegetation")
        if cells:
            wild = np.isin(source, (WC_TREE, WC_SCRUB))
            violations["wild_in_development"] = int(np.sum(shapely.contains_xy(_developed_land(cells), x[wild], n[wild])))
        if osm and osm["roads"] and not by_source["osm_street"]:
            errors.append("No OSM streetside vegetation")
    errors.extend(f"{count} vegetation crown(s) violate {label}" for label, count in violations.items() if count)
    return {"errors": errors, "count": len(trees), "by_species": dict(by_species), "by_source": dict(by_source),
            "violations": violations, "grounding": grounding, "ridge": ridge,
            "full_source_masks": cells is not None and osm is not None and wc_path.exists()}
