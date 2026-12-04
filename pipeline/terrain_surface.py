"""Queries and stitching for the exported, Y-up terrain triangles."""
import numpy as np
import shapely
import trimesh


def grid_height(xs, ns, grid, x, n):
    """Interpolate the exported SW–NE triangle pair, not a bilinear surface."""
    i = max(0, min(len(xs)-2, int(np.searchsorted(xs, x) - 1)))
    j = max(0, min(len(ns)-2, int(np.searchsorted(ns, n) - 1)))
    a, b = (x-xs[i])/(xs[i+1]-xs[i]), (n-ns[j])/(ns[j+1]-ns[j])
    return float((1-max(a, b))*grid[j, i] + min(a, b)*grid[j+1, i+1]
                 + max(0, a-b)*grid[j, i+1] + max(0, b-a)*grid[j+1, i])


class MeshHeights:
    """Height of the faces actually present. Holes do not extrapolate."""
    def __init__(self, mesh):
        triangles = mesh.triangles
        xy = triangles[:, :, [0, 2]] * [1, -1]
        self.tree = shapely.STRtree(shapely.polygons(xy))
        self.origin = xy[:, 0]
        self.base = triangles[:, 0, 1]
        self.gradient = np.linalg.solve(xy[:, 1:] - self.origin[:, None],
                                        (triangles[:, 1:, 1] - self.base[:, None])[:, :, None])[:, :, 0]

    def sample(self, x, n):
        x, n = np.broadcast_arrays(x, n)
        xy = np.column_stack((x.ravel(), n.ravel()))
        query, face = self.tree.query(shapely.points(xy), predicate="intersects")
        z = np.full(len(xy), np.nan)
        z[query] = self.base[face] + np.einsum("ij,ij->i", xy[query]-self.origin[face], self.gradient[face])
        return z.reshape(x.shape)


def _sides(ids):
    # Counterclockwise in local (east,north); adjacent sides share the corner ID.
    return [ids[0, :], ids[:, -1], ids[-1, ::-1], ids[::-1, 0]]


def stitch_regional(mesh, xs, ns, sx, sn, site_z):
    """Replace whole coarse cells by a non-overlapping annulus with the site's exact boundary."""
    # Keep the first useful coarse station on each side. A one-third-cell
    # minimum avoids near-zero-width triangles without skipping the ridge at X=340.
    mx, mn = (xs[1]-xs[0])/3, (ns[1]-ns[0])/3
    left = np.searchsorted(xs, sx[0]-mx, side="right") - 1
    right = np.searchsorted(xs, sx[-1]+mx)
    bottom = np.searchsorted(ns, sn[0]-mn, side="right") - 1
    top = np.searchsorted(ns, sn[-1]+mn)
    if not (0 <= left < right < len(xs) and 0 <= bottom < top < len(ns)):
        raise ValueError("Site must lie inside the regional mesh with room for a transition")

    faces = mesh.faces
    ci, ri = faces % len(xs), faces // len(xs)
    remove = ((ci.min(axis=1) >= left) & (ci.max(axis=1) <= right)
              & (ri.min(axis=1) >= bottom) & (ri.max(axis=1) <= top))
    coarse = np.arange(len(mesh.vertices)).reshape(len(ns), len(xs))
    outer = _sides(coarse[bottom:top+1, left:right+1])
    fine = _sides(np.arange(site_z.size).reshape(site_z.shape))
    perimeter = np.unique(np.concatenate(fine))
    j, i = np.divmod(perimeter, len(sx))
    verts = np.vstack((mesh.vertices, np.column_stack((sx[i], site_z[j, i], -sn[j]))))
    collar = []
    for outside, site_ids in zip(outer, fine):
        inside = len(mesh.vertices) + np.searchsorted(perimeter, site_ids)
        a = b = 0
        # Merge two ordered sequences of stations. Each advance consumes one
        # boundary edge, so neither the 3 m nor 30 m side has a T-junction.
        while a+1 < len(outside) or b+1 < len(inside):
            if b+1 == len(inside) or ((a+1)*(len(inside)-1) <= (b+1)*(len(outside)-1) and a+1 < len(outside)):
                collar.append((outside[a], outside[a+1], inside[b]))
                a += 1
            else:
                collar.append((outside[a], inside[b+1], inside[b]))
                b += 1

    uv = np.column_stack(((verts[:, 0]-xs[0])/(xs[-1]-xs[0]), (-verts[:, 2]-ns[0])/(ns[-1]-ns[0])))
    stitched = trimesh.Trimesh(vertices=verts, faces=np.vstack((faces[~remove], collar)), process=False,
                               visual=trimesh.visual.TextureVisuals(uv=uv, material=mesh.visual.material))
    stitched.remove_unreferenced_vertices()
    return stitched


def rim_normals(model, sx, sn):
    ids = np.unique(np.concatenate(_sides(np.arange(len(sx)*len(sn)).reshape(len(sn), len(sx)))))
    j, i = np.divmod(ids, len(sx))
    x, n = sx[i], sn[j]
    h = float(sx[1]-sx[0])
    dzx = (model.sample_existing_grid(x+h, n)-model.sample_existing_grid(x-h, n))/(2*h)
    dzn = (model.sample_existing_grid(x, n+h)-model.sample_existing_grid(x, n-h))/(2*h)
    den = np.sqrt(1+dzx**2+dzn**2)
    return np.column_stack((x, n, np.rint(-dzx/den*1000), np.rint(dzn/den*1000))).astype(int).tolist()
