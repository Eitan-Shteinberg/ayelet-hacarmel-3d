"""Offline first-obstruction counts, not apartment visibility predictions. Coordinates: Three.js metres."""
from __future__ import annotations

from collections import Counter
import math

import numpy as np
from pyproj import Transformer
import tifffile
import trimesh
from city_mesh import CORE_TOP, CORE_BASE
from city_glb import load_city

from marine_shelf import SEA_SURFACE_Y


FAN_DEGREES = (-24, -16, -8, 0, 8, 16, 24)
TOP_N = 10
TERRAIN, PLANNED = -2, -1
UNIT_BOX = trimesh.creation.box().triangles
CONTEXT_MESHES = (("terrain-site-proposed", TERRAIN), ("terrain-regional", TERRAIN), ("roundabouts", TERRAIN),
                  ("retaining-walls", PLANNED), ("buildings-planned-other", PLANNED), ("buildings-public", PLANNED))


def face_intersections(direction, offsets, e1, e2, far):
    """Shared two-sided Möller–Trumbore kernel for a segment or a packet of parallel solar rays."""
    p = np.cross(direction, e2)
    dot = lambda a, b: np.einsum("ij,ij->i", a, b)
    det = dot(e1, p)
    inv = np.divide(1., det, out=np.zeros_like(det), where=abs(det) > 1e-10)
    u = dot(offsets, p) * inv
    q = np.cross(offsets, e1)
    v = np.einsum("ij,j->i", q, direction) * inv
    t = dot(e2, q) * inv
    hit = (u >= -1e-10) & (v >= -1e-10) & (u + v <= 1 + 1e-10) & (t >= .01) & (t <= far)
    return t, hit


class FirstHitIndex:
    """3-D segment/triangle intersections, accelerated by bounds of horizontal triangle clusters."""

    def __init__(self, triangles, owners, sources=None):
        triangles = np.asarray(triangles, dtype=float)
        # A triangle may extend beyond its centroid tile. Cull on the union of
        # actual triangle bounds, not tile edges; this also handles vertical walls.
        cells = np.floor(triangles.mean(axis=1)[:, [0, 2]] / 48)
        order = np.lexsort(cells.T)
        starts = np.r_[0, 1 + np.flatnonzero(np.any(np.diff(cells[order], axis=0), axis=1))]
        self.ends = np.r_[starts, len(triangles)]
        tri = triangles[order]
        self.lo = np.minimum.reduceat(tri.min(axis=1), starts, axis=0).T.copy()
        self.hi = np.maximum.reduceat(tri.max(axis=1), starts, axis=0).T.copy()
        self.a, self.e1, self.e2 = tri[:, 0], tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
        self.owners = np.asarray(owners)[order]
        self.sources = None if sources is None else np.asarray(sources)[order]

    def nearest(self, origin, target, *, with_source=False):
        """Optionally return (owner, source index); both modes use exactly the same first face."""
        origin = np.asarray(origin)
        delta = np.subtract(target, origin)
        distance = np.linalg.norm(delta)
        if distance <= .02:
            return None
        direction = delta / distance
        lo = np.full(self.lo.shape[1], .01)
        hi = np.full(self.lo.shape[1], distance - .01)
        for i in range(3):
            if abs(direction[i]) < 1e-14:
                hi[(origin[i] < self.lo[i]) | (origin[i] > self.hi[i])] = -1
                continue
            a, b = (self.lo[i] - origin[i]) / direction[i], (self.hi[i] - origin[i]) / direction[i]
            np.maximum(lo, np.minimum(a, b), out=lo)
            np.minimum(hi, np.maximum(a, b), out=hi)
        groups = np.flatnonzero(lo <= hi)
        if not len(groups):
            return None
        ids = np.concatenate([np.arange(self.ends[g], self.ends[g+1]) for g in groups])
        t, hit = face_intersections(direction, origin-self.a[ids], self.e1[ids], self.e2[ids], distance-.01)
        if not hit.any():
            return None
        # In a coincident-face tie prefer a non-city blocker, then stable asset order.
        closest = t[hit].min()
        tied = ids[hit & (t <= closest + 1e-7)]
        owner = int(self.owners[tied].min())
        if with_source:
            if self.sources is None:
                raise ValueError("Missing triangle source attribution")
            return owner, int(self.sources[tied[self.owners[tied] == owner]].min())
        return owner


def nearshore_endpoint(eye, angle_deg, coast, offshore_m=60):
    """Intersect the rotated west bearing with mapped coast segments, never extrapolate."""
    origin = np.array([eye[0], -eye[2]])
    angle = math.radians(angle_deg)
    bearing = np.array([-math.cos(angle), -math.sin(angle)])
    seg = np.diff(coast, axis=0)
    start = coast[:-1] - origin
    cross = lambda a, b: a[..., 0]*b[..., 1] - a[..., 1]*b[..., 0]
    det = cross(bearing, seg)
    good = abs(det) > 1e-8
    det = np.where(good, det, 1.)
    t, u = cross(start, seg) / det, cross(start, bearing) / det
    candidates = t[good & (t > 0) & (u >= 0) & (u <= 1)]
    if not len(candidates):
        return None
    x, n = origin + (candidates.min() + offshore_m) * bearing
    return (x, SEA_SURFACE_Y, -n)


def ocean_test(mask_path, origin_itm):
    with tifffile.TiffFile(mask_path) as tif:
        page = tif.pages[0]
        mask = page.asarray()
        sx, sy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, west, north, _ = page.tags["ModelTiepointTag"].value
    tf = Transformer.from_crs("EPSG:2039", "EPSG:4326", always_xy=True)

    def is_ocean(x, n):
        lon, lat = tf.transform(x + origin_itm["E0"], n + origin_itm["N0"])
        row, col = np.rint((north-lat)/sy).astype(np.intp), np.rint((lon-west)/sx).astype(np.intp)
        valid = (row >= 0) & (row < mask.shape[0]) & (col >= 0) & (col < mask.shape[1])
        return valid & (mask[row.clip(0, mask.shape[0]-1), col.clip(0, mask.shape[1]-1)] == 1)

    return is_ocean


def nearshore_fan(eye, plot_angle, coast, bounds, is_ocean):
    """Shared ordered targets; an unresolved ray has a reason and is never a geometric miss."""
    x0, n0, x1, n1 = bounds
    for degrees in FAN_DEGREES:
        target = nearshore_endpoint(eye, plot_angle + degrees, coast)
        if target is None:
            yield None, "missing_coast"
        elif not all(x0 <= x <= x1 and n0 <= -z <= n1 for x, _, z in (eye, target)):
            yield None, "outside_region"
        elif not is_ocean(target[0], -target[2]):
            yield None, "not_mask_ocean"
        else:
            yield target, None


def _world(tri, pos, angle):
    c, s = math.cos(angle), math.sin(angle)
    return tri @ np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]]) + pos


def _quad(a, b, c, d):
    return [(a, b, c), (a, c, d)]


def _instance_cap(style):
    # Match the normalized instanced cap in src/scene/CityContext.tsx.
    def ring(r, y):
        return [(-r, y, r), (r, y, r), (r, y, -r), (-r, y, -r)]
    a, b, c, d = base = ring(.5, 0)
    if style == "terracotta":
        w, e = (-.33, 1, 0), (.33, 1, 0)
        return np.array([*_quad(a, b, e, w), (b, c, e), *_quad(c, d, w, e), (d, a, w)])
    edge, lip, deck = ring(.5, .48), ring(.481, .48), ring(.481, .04)
    faces = _quad(*deck)
    for lower, upper in [(base, edge), (edge, lip), (lip, deck)]:
        for i in range(4):
            faces.extend(_quad(lower[i-1], lower[i], upper[i], upper[i-1]))
    if style == "solar":
        for x in (-.15, 0, .15):
            faces.extend(_quad((x-.068, .13, .14), (x+.068, .13, .14), (x+.068, .39, -.14), (x-.068, .39, -.14)))
    return np.array(faces)


def city_triangles(boxes, complex_scene):
    caps = {k: _instance_cap(k) for k in ("flat", "solar", "terracotta")}
    pieces, records = [], []
    for b in boxes:
        index = len(records)
        records.append(b)
        width, height, depth = b["size"]
        pos = np.array(b["pos"])
        body = _world(UNIT_BOX * b["size"], pos, b["rotY"])
        style = b["roof_style"]
        turn = style == "terracotta" and width < depth
        cap = caps[style] * [depth if turn else width, b["roof_rise"] if style == "terracotta" else 1, width if turn else depth]
        roof = _world(cap, pos + [0, height/2, 0], b["rotY"] + (math.pi/2 if turn else 0))
        solids = [body, roof]
        if "core" in b:
            x, z, w, d = b["core"]
            solids.append(_world(UNIT_BOX * [w, CORE_TOP-CORE_BASE, d],
                                 [x, pos[1]+height/2+(CORE_BASE+CORE_TOP)/2, z], b["rotY"]))
        pieces.append((np.concatenate(solids), index))
    if complex_scene is not None:
        features = complex_scene.metadata["complex_buildings"]
        for name, kind in [("CityFacades", "wall"), ("CityRoofs", "roof")]:
            transform, geometry = complex_scene.graph[name]
            mesh = complex_scene.geometry[geometry]
            tri = trimesh.transform_points(mesh.vertices, transform)[mesh.faces]
            end = 0
            for i, f in enumerate(features, len(records)):
                count = f[f"{kind}_triangles"]
                if f[f"first_{kind}_triangle"] != end or count <= 0 or end + count > len(tri):
                    raise ValueError(f"Invalid {name} triangle attribution range")
                pieces.append((tri[end:end+count], i))
                end += count
            if end != len(tri):
                raise ValueError(f"Unattributed {name} triangles")
        records.extend(features)
    return pieces, records


def _vault(v):
    # Same ten-span vault profile as the hero building renderer, including both end faces.
    ts = np.linspace(0, 1, 11)
    us = v["u0"] + ts*(v["u1"] - v["u0"])
    ys = v["y0"] + v["arch_h"] * np.sin(np.pi * ts)**.85 * (.75 + .35*ts)
    result = []
    for i in range(10):
        a, b = us[i:i+2]
        ya, yb = ys[i:i+2]
        z, zz = -v["v0"], -v["v1"]
        result.extend(_quad((a, ya, z), (b, yb, z), (b, yb, zz), (a, ya, zz)))
        for side in (z, zz):
            result.extend(_quad((a, v["y0"], side), (b, v["y0"], side), (b, yb, side), (a, ya, side)))
    result.extend(_quad((us[0], ys[0], z), (us[-1], ys[0], z), (us[-1], ys[0], zz), (us[0], ys[0], zz)))
    return np.array(result)


def project_triangles(plots):
    pieces = []
    for p in plots:
        for b in p["buildings"]:
            local = []

            def box(u0, u1, v0, v1, y0, y1):
                local.append(UNIT_BOX * [u1-u0, y1-y0, v1-v0] + [(u1+u0)/2, (y1+y0)/2, -(v1+v0)/2])

            for v in b["volumes"]:
                kind = v["kind"]
                if kind == "podium_green_roof":  # not a rendered solid
                    continue
                if kind == "vault_roof":
                    local.append(_vault(v))
                    continue
                if kind not in ("unit_slab", "foundation", "parking", "core"):
                    raise ValueError(f"Unrecognised project volume kind: {kind}")
                u0, u1, v0, v1, y0, y1 = [v[k] for k in ("u0", "u1", "v0", "v1", "y0", "y1")]
                inset = .03 if kind == "unit_slab" else 0
                box(u0, u1, v0, v1, y0+inset, y1-inset)
                if kind == "unit_slab":
                    box(u0-.1, u1+.1, v0-.1, v1+.1, y0+.02, y0+.26)
                if "balcony_u0" in v:
                    front, back = v["balcony_u0"], v["balcony_u1"]
                    box(front, back, v0, v1, y0-.28, y0)
                    box(front, front+.24, v0, v1, y0, y0+.28)
                    for side in (v0, v1-.2):
                        box(front, back, side, side+.2, y0, y0+1.1)
            cx, cn = b["center_local"]
            pieces.append((_world(np.concatenate(local), [cx, 0, -cn], b["angle_rad"]), PLANNED))
    return pieces


def _cohort(index, plots, coast, bounds, is_ocean, records, blocked, affected):
    counts = dict(slots=0, rays=0, missing_coast=0, outside_region=0, not_mask_ocean=0, incomplete_fans=0,
                  city_first=0, terrain_first=0, planned_first=0, no_modeled_hit=0)
    sources = Counter()
    for plot in plots:
        for apt in plot["apartments"]:
            eye = apt["balcony_world_3js"]
            seen, tested = set(), 0
            counts["slots"] += 1
            for target, reason in nearshore_fan(eye, plot["ew_angle_deg"], coast, bounds, is_ocean):
                counts["rays"] += 1
                if reason:
                    counts[reason] += 1
                    continue
                tested += 1
                owner = index.nearest(eye, target)
                if owner is None or owner < 0:
                    counts[{None: "no_modeled_hit", TERRAIN: "terrain_first", PLANNED: "planned_first"}[owner]] += 1
                else:
                    counts["city_first"] += 1
                    sources[records[owner]["height_source"]] += 1
                    blocked[owner] += 1
                    seen.add(owner)
            affected.update(seen)  # One count per footprint and modeled slot in this variant.
            counts["incomplete_fans"] += int(tested < len(FAN_DEGREES))
    return {**counts, "city_first_by_height_source": dict(sorted(sources.items()))}


def static_scene(out, boxes, complex_scene):
    static, records = city_triangles(boxes, complex_scene)
    for file, owner in CONTEXT_MESHES:
        mesh = trimesh.load(out / (file + ".glb"), force="mesh", process=False)
        static.append((mesh.triangles, owner))
    return static, records


def variant_scene(projects, variant):
    plots = {project: (data if variant == "base" else data["sheves_scenario"])["plots"]
             for project, data in projects.items()}
    return plots, project_triangles([plot for group in plots.values() for plot in group])


def audit_sightline_blockers(out, terrain, crs, projects, boxes, complex_scene, mask_path):
    """Compare two consistent scenes: both projects at base, then both at their alternate build."""
    static, records = static_scene(out, boxes, complex_scene)
    coast = np.asarray(terrain["coastline_local_en"])
    is_ocean = ocean_test(mask_path, crs["origin_itm"])
    cohorts, blocked, affected = {}, Counter(), Counter()
    for variant in ("base", "alternate"):
        plots, project_pieces = variant_scene(projects, variant)
        pieces = static + project_pieces
        index = FirstHitIndex(np.concatenate([t for t, _ in pieces]),
                              np.concatenate([np.full(len(t), owner, dtype=np.int32) for t, owner in pieces]))
        for project, group in plots.items():
            cohorts[f"{project}_{variant}"] = _cohort(index, group, coast, terrain["regional_bounds_local"],
                                                       is_ocean, records, blocked, affected)
    top = []
    for i in sorted(blocked, key=lambda i: (-blocked[i], -affected[i], str(records[i]["osm_id"])))[:TOP_N]:
        r = records[i]
        oid = r["osm_id"]
        row = dict(osm_id=oid, height_source=r["height_source"], height_m=r.get("height_m", r.get("h")),
                   blocked_rays=blocked[i], affected_apartments=affected[i])
        if "xplan" in r:
            row["xplan"] = r["xplan"]
        if isinstance(oid, int) or (str(oid).startswith("relation/") and str(oid)[9:].isdecimal()):
            row["osm_url"] = "https://www.openstreetmap.org/" + (f"way/{oid}" if isinstance(oid, int) else oid)
        top.append(row)
    scope = {
        "method": "Both projects at base, then both alternatives together (1960 preliminary / 1961 projected). "
                  "Seven plot-rotated local-west bearings −24° through +24°, 8° apart, from each modeled balcony eye "
                  "to 60 m beyond its nearest mapped shoreline intersection at sea level +0.05 m. Endpoints must lie "
                  "inside the regional mesh bounds and in a Copernicus WBM ocean-class (1) cell. Unresolved rays "
                  "are counted separately, never classified as clear or blocked.",
        "occluders": "Nearest two-sided triangle intersection between ray endpoints (1 cm margin), across proposed "
                     "site/regional terrain, roundabouts, retaining walls, civic/other planned GLBs, both projects' "
                     "foundations, parking masses, cores, dwelling shells, deck slabs, cornices and vaults, and "
                     "compiled city instance bodies/caps plus exact-footprint walls/roofs. Coplanar ties prefer non-city.",
        "ranking": f"Top {TOP_N} city footprints across all four cohorts by first-hit rays, then affected slots, "
                   "then lexical footprint ID. Affected apartments counts modeled slots once per footprint per "
                   "project/variant; alternatives overlap, so the sum is not a count of distinct real dwellings.",
        "limitations": "Nearshore water samples, not the horizon or an entire panorama. A first-hit count ranks "
                       "modeled obstructions, not the visibility change from adjusting their heights. Coverage is "
                       "limited to compiled footprints and approximate terrain, heights, balcony positions and roofs. "
                       "No foliage, unmapped buildings, fine project facade/railing/garage details, atmospheric "
                       "visibility, alternative layer toggles or survey verification; no modeled hit is not a "
                       "confirmed sea view.",
        "city_footprints_with_first_hits": len(blocked),
        "cohorts": cohorts,
    }
    return {"top_sightline_blockers": top, "top_sightline_blockers_scope": scope}


def validate_blocker_audit(out, meta, projects, boxes, mask_path):
    """Replay from delivered assets when the source WBM is present; never silently assume water."""
    city = meta["osm_city"]
    try:
        scene = load_city(out / "osm-complex.glb")
        if mask_path.is_file():
            replay = audit_sightline_blockers(out, meta["terrain"], meta["site"]["crs"],
                                               projects, boxes, scene, mask_path)
            if any(city.get(key) != value for key, value in replay.items()):
                return ["City first-hit audit disagrees with a replay on the delivered scene"]
            return []

        # A shipped-only check still verifies all face ranges, evidence joins and sample budgets.
        print("  City audit: source WBM unavailable; checking ranges/aggregates only (no ray replay).")
        _, records = city_triangles(boxes, scene)
        by_id = {r["osm_id"]: r for r in records}
        scope, rows = city["top_sightline_blockers_scope"], city["top_sightline_blockers"]
        if (len(rows) != min(TOP_N, scope["city_footprints_with_first_hits"])
                or len({r["osm_id"] for r in rows}) != len(rows)
                or rows != sorted(rows, key=lambda r: (-r["blocked_rays"], -r["affected_apartments"], str(r["osm_id"])))):
            return ["Invalid top city first-hit ranking"]
        for r in rows:
            src = by_id[r["osm_id"]]
            if (r["height_m"] != src.get("height_m", src.get("h")) or r["height_source"] != src["height_source"]
                    or not 1 <= r["affected_apartments"] <= r["blocked_rays"] <= len(FAN_DEGREES)*r["affected_apartments"]):
                return ["City first-hit record lacks matching delivered evidence or plausible counts"]
        for project, data in projects.items():
            for variant, group in [("base", data), ("alternate", data["sheves_scenario"])]:
                c = scope["cohorts"][f"{project}_{variant}"]
                outcomes = ["missing_coast", "outside_region", "not_mask_ocean", "city_first", "terrain_first",
                            "planned_first", "no_modeled_hit"]
                if (c["slots"] != sum(len(p["apartments"]) for p in group["plots"])
                        or c["rays"] != len(FAN_DEGREES)*c["slots"] or c["rays"] != sum(c[k] for k in outcomes)
                        or c["city_first"] != sum(c["city_first_by_height_source"].values())):
                    return ["City first-hit cohort does not reconcile with the delivered project/variant"]
    except (KeyError, ValueError, TypeError, IndexError, OSError) as exc:
        return [f"Invalid city first-hit audit: {exc}"]
    return []
