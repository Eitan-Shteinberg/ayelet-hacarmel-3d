"""Terrain-only uphill profiles from exact intersections with the delivered triangulation."""
import numpy as np
import shapely
import trimesh


def cross(a, b):
    return a[..., 0]*b[..., 1]-a[..., 1]*b[..., 0]


class Skyline:
    def __init__(self, mesh):
        self.edges = mesh.vertices[mesh.edges_unique] * [1, 1, -1]
        self.en = self.edges[:, :, [0, 2]]
        self.tree = shapely.STRtree(shapely.linestrings(self.en))

    def hit(self, eye, az):
        # On each triangle the height is affine in r; (height-eye)/r
        # is monotone. The exact maximum is therefore at a face edge.
        xy, y0 = np.array([eye[0], -eye[2]]), eye[1]
        direction = np.array([np.sin(np.radians(az)), np.cos(np.radians(az))])
        direction[np.abs(direction) < 1e-14] = 0
        ray = shapely.LineString([xy, xy+direction*20000])
        ids = self.tree.query(ray, predicate="intersects")
        a = self.en[ids, 0] - xy
        ab = self.en[ids, 1] - self.en[ids, 0]
        den = cross(direction, ab)
        # Collinear edges contribute their endpoints through incident nonparallel edges.
        valid = np.abs(den) > 1e-10
        ids, a, ab, den = ids[valid], a[valid], ab[valid], den[valid]
        r, u = cross(a, ab)/den, cross(a, direction)/den
        valid = (r > .0001) & (u >= -1e-8) & (u <= 1+1e-8)
        if not valid.any():
            return -np.inf, 0.
        r, u, heights = r[valid], u[valid], self.edges[ids[valid], :, 1]
        slopes = (heights[:, 0]+u*(heights[:, 1]-heights[:, 0])-y0)/r
        i = slopes.argmax()
        return float(np.degrees(np.arctan(slopes[i]))), float(r[i])


def skyline_audit(out, glb, presets):
    site, region, crest = (Skyline(trimesh.load(out/f, force="mesh", process=False))
                           for f in ("terrain-site-proposed.glb", "terrain-regional.glb", glb))
    audit = {"method": "Exact triangle-edge intersections at 1-degree compass bearings; proposed terrain only, "
                       "camera preset eye ASL (not its target). All modeled faces; unmodeled areas unknown.",
             "columns": ["bearing_deg", "before_deg", "after_deg", "before_distance_m", "after_distance_m"],
             "receivers": {}}
    for key in ("west_uphill", "street5_eye"):
        eye = presets[key]["pos"]
        rows = []
        for az in range(45, 136):
            before = max(site.hit(eye, az), region.hit(eye, az))
            after = max(before, crest.hit(eye, az))
            rows.append([az, round(before[0], 4), round(after[0], 4),
                         round(before[1], 2), round(after[1], 2)])
        audit["receivers"][key] = {"eye_3js": eye, "samples": rows}
    return audit
