"""Survey-minus-DEM interpolation on locally supported triangles, in metres."""
import numpy as np
from scipy.spatial import Delaunay


MAX_SURVEY_EDGE_M = 75.0  # 65 m leaves two holes in these sheets; 75 m retains one hole-free footprint.
FEATHER_M = 100.0


class SurveyResiduals:
    def __init__(self, xy, residual, max_edge_m=MAX_SURVEY_EDGE_M, feather_m=FEATHER_M):
        self.tri = Delaunay(xy)
        self.residual = np.asarray(residual, dtype=float)
        self.feather_m = feather_m
        verts = self.tri.points[self.tri.simplices]
        self.edge_lengths = np.linalg.norm(verts - np.roll(verts, 1, axis=1), axis=2).max(axis=1)
        self.valid = self.edge_lengths <= max_edge_m
        simplices = self.tri.simplices[self.valid]
        if not len(simplices) or not np.isfinite(self.residual).all():
            raise ValueError("No valid local survey support or nonfinite elevation residual")
        # Edges used by exactly one accepted triangle form its exposed boundary.
        edges = np.sort(np.concatenate([simplices[:, [0, 1]], simplices[:, [1, 2]], simplices[:, [2, 0]]]), axis=1)
        pairs, counts = np.unique(edges, axis=0, return_counts=True)
        self.boundary = pairs[counts == 1]
        self.a, b = self.tri.points[self.boundary].transpose(1, 0, 2)
        self.v = b-self.a
        self.length2 = np.sum(self.v**2, axis=1)
        self.low = np.minimum(self.a.min(axis=0), b.min(axis=0)) - feather_m
        self.high = np.maximum(self.a.max(axis=0), b.max(axis=0)) + feather_m

    def sample(self, points):
        points = np.asarray(points, dtype=float)
        ids = self.tri.find_simplex(points)
        inside = (ids >= 0) & self.valid[np.maximum(0, ids)]
        result = np.zeros(len(points))
        transforms = self.tri.transform[ids[inside]]
        weights = np.einsum("ijk,ik->ij", transforms[:, :2], points[inside] - transforms[:, 2])
        rz = self.residual[self.tri.simplices[ids[inside]]]
        result[inside] = rz[:, 2] + np.sum(weights * (rz[:, :2] - rz[:, 2:]), axis=1)

        # Project onto boundary *segments* rather than jumping to the next
        # survey vertex. Blend competing segments in concave bays, with the
        # edge value recovered in the limit at distance zero.
        nearby = np.flatnonzero(~inside & ((points >= self.low) & (points <= self.high)).all(axis=1))
        start, end = self.residual[self.boundary].T
        for offset in range(0, len(nearby), 1024):
            ii = nearby[offset:offset+1024]
            vec = points[ii, None, :] - self.a
            t = np.clip(np.einsum("ijk,jk->ij", vec, self.v)/self.length2, 0, 1)
            d2 = np.sum((vec - t[:, :, None]*self.v)**2, axis=2)
            distance = np.sqrt(d2.min(axis=1))
            use = distance < self.feather_m
            dsq = d2[use]
            kernel = np.maximum(0., 1.-dsq/self.feather_m**2)**2
            w = kernel*np.sqrt(self.length2)/np.maximum(dsq, 1.e-12)**2
            u = distance[use]/self.feather_m
            result[ii[use]] = ((1-u)**2*(1+2*u)
                               * np.sum(w*(start+t[use]*(end-start)), axis=1)/np.sum(w, axis=1))
        return result
