"""Replay the uphill skyline against shipped faces, independently of the DSM sampler."""
import json

import numpy as np
import trimesh
from PIL import Image
from scipy.ndimage import map_coordinates
from carmel_crest import BOUNDS, CACHE, GLB, MAP, STEP, MAX_LOD_ERROR, axes, region_edge, seam_normals
from crest_sources import MAX_BYTES_PER_OBJECT, S2_URL, dsm_url
from crest_skyline import Skyline, skyline_audit
from terrain_surface import MeshHeights


def load(out, name):
    return trimesh.load(out/name, force="mesh", process=False)


def native_skyline_error(xs, ns, h, audit):
    # Compare the lightweight shipped TIN to a full, un-decimated 30 m
    # triangulation (the same SW–NE diagonal as the existing regional grid).
    x, n = np.meshgrid(xs, ns)
    k = np.arange(h.size).reshape(h.shape)[:-1, :-1].ravel()
    w = len(xs)
    native = Skyline(trimesh.Trimesh(np.column_stack([x.ravel(), h.ravel(), -n.ravel()]),
                     np.vstack([np.column_stack([k, k+1, k+w+1]), np.column_stack([k, k+w+1, k+w])]),
                     process=False))
    return max(abs(max(before, native.hit(r["eye_3js"], az)[0])-after)
               for r in audit["receivers"].values() for az, before, after, *_ in r["samples"])


def seam_rgb_mae(out, region):
    # Match CLAMP_TO_EDGE + GL linear sampling (UV 0/1 is the outer half pixel).
    rgb = [np.asarray(Image.open(out/f).convert("RGB"), np.float32)
           for f in ("terrain-regional.webp", MAP)]
    ns = np.arange(region[1], region[3]+1, 1.)
    def sample(img, col, s, n):
        y = ((n-ns)/(n-s)*len(img)-.5).clip(0, len(img)-1)
        return np.stack([map_coordinates(img[:, col, ch], [y], order=1) for ch in range(3)])
    return float(np.abs(sample(rgb[0], -1, region[1], region[3]) -
                        sample(rgb[1], 0, BOUNDS[1], BOUNDS[3])).mean())


def validate_crest(out, scene, work):
    terrain = scene["terrain"]
    data = terrain.get("carmel_crest", {})
    if not data or not all((out/f).is_file() for f in (GLB, MAP)):
        return ["Missing Carmel crest mesh, albedo or metadata"]
    errors = []
    reg, mesh = load(out, "terrain-regional.glb"), load(out, GLB)
    v = mesh.vertices
    bounds = [v[:, 0].min(), -v[:, 2].max(), v[:, 0].max(), -v[:, 2].min()]
    if (list(BOUNDS) != bounds or bounds != data["bounds_local"] or data["grid_step_m"] != STEP
            or data["vertical_scale"] != 1 or data["glb"] != GLB or data["albedo"] != MAP
            or data["triangles"] != len(mesh.faces) or terrain["triangles"]["carmel_crest"] != len(mesh.faces)
            or np.any((v[:, 0]-BOUNDS[0]) % STEP) or np.any((-v[:, 2]-BOUNDS[1]) % STEP)):
        errors.append("Crest extent, scale, sampling or triangle declaration differs from shipped mesh")
    peak = v[v[:, 1].argmax()]
    if (not 525 <= peak[1] <= 543 or data["peak_m"] != round(float(peak[1]), 4)
            or data["peak_local_en"] != [peak[0], -peak[2]]):
        errors.append("Incorrect measured Carmel high point")
    summit = data["interior_high_point"]
    x, n = summit["local_en"]
    posting = v[(v[:, 0] == x) & (v[:, 2] == -n)]
    if not (BOUNDS[0] < x < BOUNDS[2] and BOUNDS[1] < n < BOUNDS[3] and len(posting) == 1
            and 525 <= posting[0, 1] <= peak[1] and round(float(posting[0, 1]), 4) == summit["m"]):
        errors.append("Interior Carmel high point was lost during simplification")
    seam = region_edge(reg)
    west = v[(v[:, 0] == BOUNDS[0]) & (v[:, 2] >= -2240) & (v[:, 2] <= 2200)]
    if not np.array_equal(seam, west[np.argsort(-west[:, 2])]):
        errors.append("Crest vertex gap at the regional seam")
    # Check edges, not just vertices: a long edge skimming a retained posting is a T-junction.
    for m in (reg, mesh):
        ids = np.bincount(m.edges_unique_inverse) == 1
        edges = m.vertices[m.edges_unique[ids]]
        rim = edges[np.all((edges[:, :, 0] == BOUNDS[0]) & (edges[:, :, 2] <= 2200)
                           & (edges[:, :, 2] >= -2240), axis=1)]
        if (not np.array_equal(np.sort(rim[:, :, 2].min(axis=1)), np.arange(-2240, 2200, STEP))
                or not np.all(np.abs(rim[:, 1, 2]-rim[:, 0, 2]) == STEP)):
            errors.append("Noncoincident or nonmanifold 30 m joined edges")
    if seam_normals(reg, mesh) != data["seam_normals_xz_10000"]:
        errors.append("Crest seam normals do not represent the joined faces")
    tri = mesh.triangles
    area = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])[:, 1]/2
    if (area.min() <= 0 or area.sum() != (BOUNDS[2]-BOUNDS[0])*(BOUNDS[3]-BOUNDS[1])
            or not np.isfinite(v).all() or np.bincount(mesh.edges_unique_inverse).max() > 2):
        errors.append("Overlapping, missing, inverted or degenerate crest faces")
    uv = np.column_stack(((v[:, 0]-BOUNDS[0])/(BOUNDS[2]-BOUNDS[0]),
                          (-v[:, 2]-BOUNDS[1])/(BOUNDS[3]-BOUNDS[1])))
    if not np.allclose(mesh.visual.uv, uv, atol=1e-6, rtol=0):
        errors.append("Crest albedo not registered to its own ITM rectangle")
    mae = seam_rgb_mae(out, terrain["regional_bounds_local"])
    if mae > 6:
        errors.append(f"Fallback crest albedo seam MAE too high: {mae:.2f}/255")
    for name in ("dsm", "sentinel2"):
        records = data["sources"][name]
        urls = [dsm_url(i) if name == "dsm" else S2_URL.replace("E034", f"E{i:03}") for i in (34, 35)]
        if ([r["url"] for r in records] != urls or any(not r["etag"] or r["tile_count"] < 1 or not
                65536 < r["range_bytes"] <= min(MAX_BYTES_PER_OBJECT, r["object_bytes"]-1) for r in records)):
            errors.append(f"Missing bounded two-tile {name} acquisition evidence")
    audit = skyline_audit(out, GLB, scene["camera_presets"])
    if (work/CACHE).is_file():
        with np.load(work/CACHE) as cache:
            xs, ns = axes(STEP)
            h = cache["h"]
            err = np.abs(MeshHeights(mesh).sample(*np.meshgrid(xs, ns))-h)
            if (not np.isfinite(err).all() or err.max() > MAX_LOD_ERROR+.01 or
                    abs(err.max()-data["lod"]["max_posting_residual_m"]) > .01 or
                    json.loads(cache["records"].item()) != data["sources"]):
                errors.append("Delivered mesh disagrees with acquired DSM grid")
            delta = native_skyline_error(xs, ns, h, audit)
            print(f"  Crest skyline vs full 30 m source grid: worst absolute difference {delta:.4f} deg")
            if delta > .1:
                errors.append("Crest simplification changed the actual DSM skyline by more than 0.1 deg")
    if audit != data["skyline_audit"]:
        errors.append("Before/after uphill skyline does not replay from delivered meshes")
    print(f"Carmel crest: {len(mesh.faces)} triangles, peak {peak[1]:.3f} m, "
          f"148 x 30 m joined edges, offline seam RGB MAE {mae:.2f}/255")
    for key, receiver in audit["receivers"].items():
        rows = np.array(receiver["samples"])
        change = rows[:, 2]-rows[:, 1]
        print(f"  {key}: {sum(change>0)} of {len(rows)} higher; largest change {change.max():.4f} deg "
              f"at {rows[change.argmax(), 0]:.0f} deg")
    return errors
