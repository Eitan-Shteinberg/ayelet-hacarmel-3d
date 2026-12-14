"""Finite water samples, NOT sky/horizon visibility. Scene axes x/east, y/up, z/south.

Cast every 1° across the plot's outward fan. The named offshore bands share the same eye and
first mapped shoreline crossing. For vertical extent also test the intervening water at 10 m
steps: a run ends at the first shadowed sample. No extent is imputed to an isolated sample.
As with horizontal span, there can be smaller gaps between sample centers.
"""
import numpy as np

from apartment_sun import SolarIndex
from city_sightline_audit import nearshore_endpoint, PLANNED, TERRAIN
from marine_shelf import SEA_SURFACE_Y


BEARINGS = np.arange(-24., 25.)
DEPTHS = (60, 250, 500)
PROFILE = np.arange(60, 501, 10)
BANDS = np.searchsorted(PROFILE, DEPTHS)
CLEAR, CITY, LAND, PROJECT, UNKNOWN = range(5)


class WaterIndex(SolarIndex):
    """BVH packet of *vertical fans*. All depths on a bearing share a horizontal direction.

    Cull a node only if its box misses the entire near-to-far angular wedge. For surviving faces
    Möller–Trumbore's determinant and barycentric numerators are linear in the ray slope; evaluate
    them for all sampled dips in bounded arrays. This still tests actual triangles, not a height
    envelope (which would incorrectly fill gaps underneath roofs or above lower foreground).
    """

    def _faces(self, eye, f, far, slopes):
        rays = np.arange(len(f))
        nodes = np.zeros(len(f), dtype=np.intp)
        shallow, steep = slopes.max(axis=1), slopes.min(axis=1)
        for depth, (lo, hi) in enumerate(self.levels):
            if depth:
                right = nodes*2+1
                exists = right < len(lo)
                nodes, rays = np.r_[right-1, right[exists]], np.r_[rays, rays[exists]]
            entry, exit_ = np.zeros(len(rays)), far[rays].copy()
            for axis in (0, 2):
                d = f[rays, axis]
                moving = abs(d) > 1e-14
                a = np.divide(lo[nodes, axis]-eye[axis], d, where=moving, out=np.zeros_like(d))
                b = np.divide(hi[nodes, axis]-eye[axis], d, where=moving, out=np.zeros_like(d))
                entry = np.maximum(entry, np.where(moving, np.minimum(a, b), 0))
                exit_ = np.minimum(exit_, np.where(moving, np.maximum(a, b), np.inf))
                exit_[~moving & ((eye[axis]<lo[nodes, axis]) | (eye[axis]>hi[nodes, axis]))] = -1
            # Eye is above water, so both bounding slopes are negative.
            keep = ((entry <= exit_) & (eye[1]+exit_*steep[rays] <= hi[nodes, 1]+1e-9)
                    & (eye[1]+entry*shallow[rays] >= lo[nodes, 1]-1e-9))
            nodes, rays = nodes[keep], rays[keep]
            if not len(nodes):
                return rays, nodes
        face = (nodes[:, None]*self.LEAF+np.arange(self.LEAF)).ravel()
        rays = np.repeat(rays, self.LEAF)
        keep = face < len(self.a)
        rays, face = rays[keep], face[keep]
        # A horizontal projected crossing is necessary at every dip, including at a vertical wall.
        n = f[rays][:, [2,0]] * [-1,1]
        side = lambda v: np.einsum("ij,ij->i", n, v[:, [0,2]])
        a = side(self.a[face]-eye)
        b, c = a+side(self.e1[face]), a+side(self.e2[face])
        keep = (np.minimum(np.minimum(a,b),c) <= 1e-8) & (np.maximum(np.maximum(a,b),c) >= -1e-8)
        return rays[keep], face[keep]

    def cast(self, eye, f, distances):
        """First structural class at each finite endpoint; caller checks water coverage separately."""
        eye = np.asarray(eye)
        if eye[1] <= SEA_SURFACE_Y or np.any(distances <= 0):
            raise ValueError("Water cast requires positive ranges from an eye above sea level")
        slopes = (SEA_SURFACE_Y-eye[1])/distances
        norms = np.sqrt(1+slopes**2)
        rays, faces = self._faces(eye, f, distances.max(axis=1), slopes)
        nearest = np.full((3, *distances.shape), np.inf)  # terrain, planned, city in tie order
        for start in range(0, len(faces), 1024):
            r, ix = rays[start:start+1024], faces[start:start+1024]
            e1, e2, o = self.e1[ix], self.e2[ix], eye-self.a[ix]
            d, s = f[r], slopes[r]
            along = lambda v: np.einsum("ij,ij->i", v, d)[:, None]+v[:, 1, None]*s
            normal = np.cross(e1, e2)
            det = along(-normal)
            inv = np.divide(1., det, where=abs(det)>1e-10*norms[r], out=np.zeros_like(det))
            q = np.cross(o, e1)
            u, v = along(np.cross(e2, o))*inv, along(q)*inv
            t = np.einsum("ij,ij->i", normal, o)[:, None]*inv
            margin = .01/norms[r]
            hit = (u>=-1e-10) & (v>=-1e-10) & (u+v<=1+1e-10) & (t>=margin) & (t<=distances[r]-margin)
            i, j = np.nonzero(hit)
            owner = self.owners[ix[i]]
            kind = np.where(owner == TERRAIN, 0, np.where(owner == PLANNED, 1, 2))
            np.minimum.at(nearest, (kind, r[i], j), t[i,j])
        closest = nearest.min(axis=0)
        first = (nearest <= closest + 1e-7/norms).argmax(axis=0)
        return np.where(np.isfinite(closest), np.array([LAND, PROJECT, CITY])[first], CLEAR).astype(np.uint8)


def water_profile(eye, angle, coast, bounds, is_ocean, index, offsets=BEARINGS):
    x0,n0,x1,n1 = bounds
    eye = np.asarray(eye)
    if not (x0<=eye[0]<=x1 and n0<=-eye[2]<=n1 and eye[1]>SEA_SURFACE_Y):
        return np.full((len(offsets),len(PROFILE)), UNKNOWN, dtype=np.uint8), None
    angles = np.radians(angle+offsets)
    f = np.column_stack([-np.cos(angles), np.zeros_like(angles), np.sin(angles)])
    shore = [nearshore_endpoint(eye, angle+offset, coast, 0) for offset in offsets]
    crossed = np.array([end is not None for end in shore])
    shore_dist = np.array([0 if end is None else np.hypot(end[0]-eye[0], end[2]-eye[2]) for end in shore])
    distances = shore_dist[:, None]+PROFILE
    x, n = eye[0]+f[:, 0, None]*distances, -eye[2]-f[:, 2, None]*distances
    valid = (crossed[:, None] & (x>=x0) & (x<=x1) & (n>=n0) & (n<=n1) & is_ocean(x,n))
    kinds = np.full(distances.shape, UNKNOWN, dtype=np.uint8)
    for start in range(0, len(offsets), 32):
        part = slice(start,start+32)
        if valid[part].any():
            hits = index.cast(eye, f[part], distances[part])
            kinds[part] = np.where(valid[part], hits, UNKNOWN)
    dips = np.degrees(np.arctan2(SEA_SURFACE_Y-eye[1], distances))
    return kinds, sampled_vertical(kinds, dips)


def sampled_vertical(kinds, dips):
    """Widest consecutive depth run on a single bearing; conservative null if any coverage is missing.

    [millidegrees, bearing index, first/last offshore depth index]; don't credit a single point
    with an angular width. Positions are sample centers, not extrapolated bin boundaries.
    """
    if np.any(kinds == UNKNOWN):
        return None
    clear = kinds == CLEAR
    # Find endpoints of the clear runs in each independent bearing, including edge runs.
    edges = np.diff(np.pad(clear.astype(np.int8), ((0,0),(1,1))), axis=1)
    r, lo = np.where(edges == 1)
    _, hi = np.where(edges == -1)
    if not len(lo) or not np.any(hi-lo >= 2):
        return [0, None, None, None]
    hi -= 1
    widths = dips[r, hi]-dips[r, lo]
    i = widths.argmax()
    return [int(round(widths[i]*1000)), int(r[i]), int(lo[i]), int(hi[i])]


def encode_kinds(kinds):
    # One fixed alphabet symbol per sample: gzip shares long runs and repeated neighbouring bands.
    return (kinds[:, BANDS].T.ravel()+ord("0")).astype(np.uint8).tobytes().decode("ascii")


def span(kinds, step):
    """Angular separation of outer sample centers; unknown is not a gap of known width."""
    if np.any(kinds == UNKNOWN):
        return None
    edges = np.diff(np.r_[False, kinds==CLEAR, False].astype(np.int8))
    lengths = np.flatnonzero(edges==-1)-np.flatnonzero(edges==1)
    return float(max(0, lengths.max(initial=0)-1)*step)
