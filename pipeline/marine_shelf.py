"""Illustrative submerged geometry for the WBM ocean; not measured bathymetry."""
import numpy as np
import trimesh


SEA_SURFACE_Y = 0.05  # Same plane as the viewer and its nearshore sightline targets.


def lower_offshore_grid(z, xs, coast_x):
    offshore = coast_x[:, None] - xs
    result = z.copy()
    sea = offshore > 0
    result[sea] = -np.clip(2.8 + .04 * offshore[sea], 2.8, 14.)
    return result


def pin_shoreline(mesh, xs, ns, coast_x):
    """Split only the coastal cells; give each water-strip edge an identical terrain edge.

    Lowering just the first sea column would leave the interpolated terrain
    above or below the water's *end* between that column and the first land
    column. Keep all original grid vertices, including low dry-land samples.
    """
    land = np.searchsorted(xs, coast_x)
    if np.any(land == 0) or np.any(land == len(xs)) or not np.all((xs[land-1] < coast_x) & (coast_x < xs[land])):
        raise ValueError("Expected each mapped shore station strictly between sea and land grid vertices")
    left = np.minimum(land[:-1], land[1:]) - 1
    right = np.maximum(land[:-1], land[1:])
    centers = mesh.triangles_center
    rows = np.searchsorted(ns, -centers[:, 2]) - 1
    replace = (centers[:, 0] > xs[left[rows]]) & (centers[:, 0] < xs[right[rows]])
    verts = np.vstack([mesh.vertices, np.column_stack((coast_x, np.full(len(ns), SEA_SURFACE_Y), -ns))])
    shore_ids = np.arange(len(ns)) + len(mesh.vertices)
    nodes = {(e, -z): i for i, (e, _, z) in enumerate(mesh.vertices) if xs[left.min()] <= e <= xs[right.max()]}
    faces = []

    def join(bottom, top):
        i = j = 0
        while i + 1 < len(bottom) or j + 1 < len(top):
            if j + 1 == len(top) or (i + 1 < len(bottom) and verts[bottom[i+1], 0] < verts[top[j+1], 0]):
                faces.append((bottom[i], bottom[i+1], top[j]))
                i += 1
            else:
                faces.append((bottom[i], top[j+1], top[j]))
                j += 1

    for r, (lo, hi) in enumerate(zip(left, right)):
        def strips(j):
            west = [nodes[x, ns[j]] for x in xs[lo:land[j]]]
            east = [nodes[x, ns[j]] for x in xs[land[j]:hi+1]]
            # Keep the first submerged row connected around shoreline bends:
            # otherwise a long diagonal can create a shallow shoal between rows.
            return west, [west[-1], shore_ids[j]], [shore_ids[j], east[0]], east

        for bottom, top in zip(strips(r), strips(r+1)):
            join(bottom, top)

    uv = np.column_stack(((coast_x-xs[0])/(xs[-1]-xs[0]), (ns-ns[0])/(ns[-1]-ns[0])))
    visual = trimesh.visual.TextureVisuals(uv=np.vstack([mesh.visual.uv, uv]), material=mesh.visual.material)
    return trimesh.Trimesh(verts, np.vstack([mesh.faces[~replace], faces]), visual=visual, process=False)
