"""Export just the eastern Carmel extension; do not rebuild the regional or site assets."""
import argparse
import json
import pathlib

import numpy as np
import trimesh
from PIL import Image
from scipy.spatial import Delaunay
from scipy.ndimage import map_coordinates, maximum_filter
from crest_sources import fetch_grids
from crest_skyline import skyline_audit


ROOT = pathlib.Path(__file__).resolve().parents[1]
BOUNDS = (1990, -3280, 7150, 3320)
STEP = 30
GLB = "terrain-carmel-crest.glb"
MAP = "terrain-carmel-crest.webp"
CACHE = "crest-glo30-s2-v1.npz"
MAX_LOD_ERROR = 5.5


def axes(step):
    w, s, e, n = BOUNDS
    return np.arange(w, e+1, step), np.arange(s, n+1, step)


def sources(work, refresh):
    work.mkdir(parents=True, exist_ok=True)
    if refresh or not (work/CACHE).exists():
        h, rgb, records = fetch_grids(*axes(STEP), *axes(10))
        np.savez_compressed(work/CACHE, h=h, rgb=rgb, records=json.dumps(records))
    with np.load(work/CACHE) as data:
        return data["h"], data["rgb"], json.loads(data["records"].item())


def region_edge(mesh):
    vertices = mesh.vertices[mesh.vertices[:, 0] == BOUNDS[0]]
    vertices = vertices[np.argsort(-vertices[:, 2])]
    if not np.array_equal(-vertices[:, 2], np.arange(-2200, 2241, STEP)):
        raise ValueError("Regional GLB does not have the expected continuous 30 m east rim")
    return vertices


def crest_mesh(xs, ns, h, reg):
    seam = region_edge(reg)
    rows = np.searchsorted(ns, -seam[:, 2])
    seam_delta = float(np.max(np.abs(h[rows, 0]-seam[:, 1])))
    if seam_delta > .01:
        raise ValueError(f"GLO-30 does not match the shipped regional rim: {seam_delta:.3f} m")
    h = h.copy()
    h[rows, 0] = seam[:, 1]
    # Keep measured heights (including the high point), not smoothed quadric
    # decimation. Refine the TIN against *every* 30 m DSM posting, with a
    # strict vertical error budget; retain every shared border vertex/edge.
    j, i = np.indices(h.shape)
    xy = np.column_stack((xs[i.ravel()], ns[j.ravel()]))
    keep = ((j % 4 == 0) | (j == h.shape[0]-1)) & ((i % 4 == 0) | (i == h.shape[1]-1))
    keep[rows, :2] = True
    keep.flat[[np.argmax(h), np.argmin(h)]] = True
    crests = (h == maximum_filter(h, size=9)) & (h >= 525)
    keep |= crests
    for _ in range(32):
        used = np.flatnonzero(keep)
        tri = Delaunay(xy[used])
        face = tri.find_simplex(xy)
        if np.any(face < 0):
            raise ValueError("TIN does not cover the sample grid")
        t = tri.transform[face]
        weights = np.einsum("ijk,ik->ij", t[:, :2], xy-t[:, 2])
        z = h.ravel()[used[tri.simplices[face]]]
        error = np.abs(z[:, 2] + np.sum(weights*(z[:, :2]-z[:, 2:]), axis=1) - h.ravel())
        score = np.flatnonzero(error > MAX_LOD_ERROR)
        if not len(score):
            break
        order = score[np.argsort(-error[score], kind="stable")]
        _, indices = np.unique(face[order], return_index=True)
        keep.flat[order[indices]] = True
    else:
        raise ValueError("Crest TIN did not converge")
    x, n = xy[used].T
    verts = np.column_stack((x, h.ravel()[used], -n))
    uv = np.column_stack(((x-xs[0])/(xs[-1]-xs[0]), (n-ns[0])/(ns[-1]-ns[0])))
    # Spatially order faces before encoding, rather than shipping Qhull's traversal order.
    faces = tri.simplices[np.argsort(tri.simplices.min(axis=1), kind="stable")]
    mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=False,
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=trimesh.visual.material.PBRMaterial()))
    return mesh, {"source_grid_points": h.size, "max_posting_residual_m": round(float(error.max()), 4),
                  "p95_posting_residual_m": round(float(np.percentile(error, 95)), 4),
                  "max_seam_source_delta_m": round(seam_delta, 6)}


def seam_normals(reg, crest):
    # Area-weighted incident face vectors as in THREE.computeVertexNormals,
    # accumulated from *both* half meshes, including the two seam endpoints.
    accum = np.zeros((149, 3))
    for mesh in (reg, crest):
        tri = mesh.triangles
        cross = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
        for corner in range(3):
            v = tri[:, corner]
            take = (v[:, 0] == BOUNDS[0]) & (v[:, 2] >= -2240) & (v[:, 2] <= 2200)
            np.add.at(accum, ((2200-v[take, 2])/STEP).astype(int), cross[take])
    norms = accum / np.linalg.norm(accum, axis=1)[:, None]
    return np.rint(norms[:, [0, 2]]*10000).astype(int).tolist()


def bake_map(rgb, reg_path, region, path):
    # S2 is sampled north-up with the same exposure as the regional fallback.
    # Within one posting, feather to the actual regional edge (including its
    # slope/land-cover tint). The renderer also matches the *active* Esri edge.
    out = rgb.copy()[::-1]
    xs, ns = axes(10)
    _, s, _, n = region
    ns = ns[::-1]
    mask = (ns >= s) & (ns <= n)
    img = np.asarray(Image.open(reg_path).convert("RGB"), np.float32)
    py = ((n-ns[mask])/(n-s)*len(img)-.5).clip(0, len(img)-1)
    edge = np.stack([map_coordinates(img[:, -1, ch], [py], order=1) for ch in range(3)], axis=-1)
    for i, x in enumerate(xs[:3]):
        a = (x-xs[0])/30
        out[mask, i] = np.rint((1-a)*edge + a*out[mask, i])
    Image.fromarray(out).save(path, format="WEBP", quality=52, method=6)


def export_crest(out, work, terrain, refresh=False):
    h, rgb, records = sources(work, refresh)
    xs, ns = axes(STEP)
    region = trimesh.load(out/"terrain-regional.glb", force="mesh", process=False)
    crest, lod = crest_mesh(xs, ns, h, region)
    crest.export(out/GLB)
    bake_map(rgb, out/"terrain-regional.webp", terrain["regional_bounds_local"], out/MAP)
    peak = crest.vertices[np.argmax(crest.vertices[:, 1])]
    interior = (h == maximum_filter(h, size=9))
    interior[[0, -1], :] = interior[:, [0, -1]] = False
    j, i = np.unravel_index(np.where(interior, h, -np.inf).argmax(), h.shape)
    data = {"bounds_local": list(BOUNDS), "grid_step_m": STEP, "peak_m": round(float(peak[1]), 4),
            "peak_local_en": [int(peak[0]), int(-peak[2])], "triangles": len(crest.faces),
            "interior_high_point": {"local_en": [int(xs[i]), int(ns[j])], "m": round(float(h[j, i]), 4)},
            "glb": GLB, "albedo": MAP, "vertical_scale": 1,
            "source": "Copernicus GLO-30 DSM (EGM2008); bilinear RasterPixelIsPoint samples in local ITM.",
            "attribution": "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence "
                           "and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; "
                           "all rights reserved.",
            "acquisition": "Full-resolution intersecting TIFF blocks only, plus 64 KiB headers. Every HTTP "
                           "response verified as 206 with exact byte range and a consistent object ETag and length.",
            "limits": "Surface includes canopy/buildings, not a surveyed bare-earth summit. "
                      "Adaptive triangles interpolate between retained 30 m postings. No terrain beyond the tiles.",
            "albedo_source": "ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) "
                             "processed by ESA WorldCover consortium. CC BY 4.0. RGB median composite; "
                             "10 m ITM sampling; regional edge blended over 30 m.",
            "sources": records, "lod": lod, "seam_normals_xz_10000": seam_normals(region, crest)}
    terrain["carmel_crest"] = data
    terrain["triangles"]["carmel_crest"] = len(crest.faces)
    terrain["glb_sizes_kb"].update({f: round((out/f).stat().st_size/1024, 1) for f in (GLB, MAP)})
    print(f"Carmel crest: {peak.tolist()}, {len(crest.faces)} triangles; {lod}")


def merge_crest_metadata(scene, out, built=None):
    terrain = scene["terrain"]
    if built is not None:
        terrain["carmel_crest"] = built["carmel_crest"]
        terrain["triangles"]["carmel_crest"] = built["triangles"]["carmel_crest"]
        terrain["glb_sizes_kb"].update({f: built["glb_sizes_kb"][f] for f in (GLB, MAP)})
    for f in (GLB, MAP):
        scene["asset_sizes_kb"][f] = terrain["glb_sizes_kb"][f]
    terrain["carmel_crest"]["skyline_audit"] = skyline_audit(out, GLB, scene["camera_presets"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true", help="reacquire bounded source windows")
    args = parser.parse_args()
    out, work = ROOT/"public"/"data", ROOT/"pipeline"/"work"
    terrain_path, scene_path = work/"terrain-meta.json", out/"scene-metadata.json"
    # Also works from a clean checkout: the shipped regional GLB is the seam authority.
    built = (json.loads(terrain_path.read_text(encoding="utf-8")) if terrain_path.exists()
             else json.loads(scene_path.read_text(encoding="utf-8"))["terrain"])
    export_crest(out, work, built, args.refresh)
    terrain_path.write_text(json.dumps(built, indent=2), encoding="utf-8")
    scene = json.loads(scene_path.read_text(encoding="utf-8"))
    merge_crest_metadata(scene, out, built)
    scene_path.write_text(json.dumps(scene, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
