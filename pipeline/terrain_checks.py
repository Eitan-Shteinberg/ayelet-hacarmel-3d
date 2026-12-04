"""Stage 5: independent terrain checks on the faces in the released GLBs."""
from __future__ import annotations

import argparse
import io
import json
from pathlib import Path
import subprocess

import numpy as np
from pyproj import Transformer
from scipy.interpolate import RegularGridInterpolator
from scipy.spatial import Delaunay
import shapely
import tifffile
import trimesh

from city_context import lower_city_roof_cells
from marine_shelf import lower_offshore_grid, SEA_SURFACE_Y
from terrain_surface import MeshHeights


ROOT = Path(__file__).resolve().parents[1]
SITE = (-260, -480, 319, 480)  # Actual 3 m lattice ends at 319, not 320.
REGION = (-3500, -2200, 1990, 2240)
SITE_STEP, REG_STEP = 3, 30
PROFILE_N = np.arange(50, 261, 30)
# Rise/run, not adjacent array entries: 5.4 m / 3 m natural, 6 m / 3 m
# engineered (roads, parking and retaining slopes), 30 m / 30 m GLO-30.
# Irregular collar faces get the natural-site limit at their true spacing.
GRADE_LIMIT = {"existing": 1.8, "proposed": 2.0, "coarse": 1.0, "collar": 1.8, "shore": 1.0}
TIN_EDGE_M, FEATHER_M = 75., 100.
DEM_EPS_M = 0.02


def _sides(box):
    x0, n0, x1, n1 = box
    # fixed axis, fixed coordinate, range along side, outward sign
    return {"west": (0, x0, n0, n1, -1), "east": (0, x1, n0, n1, 1),
            "south": (1, n0, x0, x1, -1), "north": (1, n1, x0, x1, 1)}


class Surface:
    def __init__(self, mesh):
        used, faces = np.unique(mesh.faces, return_inverse=True)
        # A GLB primitive may duplicate a vertex for UVs; weld exact XYZ only.
        xyz, inv = np.unique(mesh.vertices[used], axis=0, return_inverse=True)
        self.v = xyz[:, [0, 2, 1]] * [1, -1, 1]  # east, north, ASL
        self.f = inv[faces].reshape(-1, 3)
        if not len(self.f) or not np.isfinite(self.v).all():
            raise ValueError("empty or nonfinite terrain geometry")
        t = self.v[self.f]
        a, b = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        normal = np.cross(a, b)
        self.area2 = normal[:, 2]
        if np.any(self.area2 <= 0):
            raise ValueError("downward or degenerate projected terrain face")
        self.grade = np.hypot(normal[:, 0], normal[:, 1]) / self.area2

        u, v = self.f.ravel(), np.roll(self.f, -1, axis=1).ravel()
        key = np.minimum(u, v)*len(self.v) + np.maximum(u, v)
        keys, inverse, count = np.unique(key, return_inverse=True, return_counts=True)
        balance = np.bincount(inverse, weights=np.where(u < v, 1, -1))
        self.bad_edges = int(np.sum((count > 2) | ((count == 2) & (balance != 0))))
        self.edges = np.column_stack(np.divmod(keys, len(self.v)))
        self.face_edges = inverse.reshape(-1, 3)
        self.rim = self.v[self.edges[count == 1]]
        self.heights = MeshHeights(mesh)

    def segments(self, side):
        axis, at, lo, hi, _ = side
        t = self.rim[:, :, 1-axis]
        keep = ((self.rim[:, :, axis] == at).all(axis=1)
                & (t.min(axis=1) >= lo) & (t.max(axis=1) <= hi))
        r = self.rim[keep][:, :, [1-axis, 2]]
        r = np.where((r[:, 1, 0] > r[:, 0, 0])[:, None, None], r, r[:, ::-1])
        return r[np.lexsort((r[:, 1, 0], r[:, 0, 0]))]

    def knots(self, side):
        """Breakpoints of the actual piecewise-linear mesh along this side."""
        axis, at, lo, hi, _ = side
        a, b = self.v[self.edges].transpose(1, 0, 2)
        u, v = a[:, axis], b[:, axis]
        crossing = (u != v) & ((u-at)*(v-at) <= 0)
        other = 1-axis
        t = (at-u[crossing]) / (v[crossing]-u[crossing])
        knots = np.r_[a[u == at, other], b[v == at, other],
                      a[crossing, other] + t*(b[crossing, other]-a[crossing, other])]
        return knots[(knots >= lo) & (knots <= hi)]


def _regular_rim(segments, side, spacing, extra=()):
    _, _, lo, hi, _ = side
    stations = np.unique(np.r_[np.arange(lo, hi + spacing / 2, spacing), extra])
    return np.array_equal(segments[:, :, 0], np.column_stack([stations[:-1], stations[1:]]))


def _overlap_area(surface, box):
    xy = surface.v[surface.f, :2]
    lo, hi = xy.min(axis=1), xy.max(axis=1)
    candidates = ((hi > box[:2]) & (lo < box[2:])).all(axis=1)
    clipped = shapely.intersection(shapely.polygons(xy[candidates]), shapely.box(*box))
    return float(shapely.area(clipped).sum())


def check_topology(sites, region, site_box, region_box, site_step, region_step, coast=None):
    """Oriented incidence checks the entire collar, including its coarse interface."""
    errors, seams = [], {}
    def area(box):
        return (box[2]-box[0])*(box[3]-box[1])
    def check_partition(label, mesh, expected_area, rim_edges):
        delta = float(mesh.area2.sum()/2 - expected_area)
        if abs(delta) > .001 or rim_edges != len(mesh.rim) or mesh.bad_edges:
            errors.append(f"{label}: footprint area error {delta:+.3f} m²; "
                          f"{len(mesh.rim)-rim_edges} unexpected boundary edges, "
                          f"{mesh.bad_edges} inconsistent interior edges")

    outer_count = 0
    for name, side in _sides(region_box).items():
        outer = region.segments(side)
        outer_count += len(outer)
        extra = [coast[0 if name == "south" else -1, 0]] if coast is not None and name in ("south", "north") else ()
        if not _regular_rim(outer, side, region_step, extra):
            errors.append(f"regional {name}: incomplete outer coarse boundary")
    inner_count = 0
    site_counts = {k: 0 for k in sites}
    for name, side in _sides(site_box).items():
        axis, at, lo, hi, sign = side
        reg = region.segments(side)
        inner_count += len(reg)
        knots = np.unique(np.r_[lo, hi, region.knots(side), *(site.knots(side) for site in sites.values())])
        mid = (knots[1:] + knots[:-1]) / 2
        def sample(surface, along, offset=0.):
            fixed = np.full_like(along, at + sign*offset, dtype=float)
            return surface.heights.sample(fixed, along) if axis == 0 else surface.heights.sample(along, fixed)
        reg_z = sample(region, knots)
        r_out = np.isfinite(sample(region, mid, .01))
        r_in = np.isfinite(sample(region, mid, -.01))
        seams[name] = {}
        for label, site in sites.items():
            segments = site.segments(side)
            site_counts[label] += len(segments)
            diff = abs(reg_z - sample(site, knots))
            common = np.isfinite(diff)
            # Maximum vertical mismatch over all piecewise-linear breakpoints
            # covered on both meshes, including diagnostic comparisons to old skirts.
            max_z = float(diff[common].max()) if common.any() else None
            s_in = np.isfinite(sample(site, mid, -.01))
            s_out = np.isfinite(sample(site, mid, .01))
            wrong = int(np.count_nonzero(~r_out | r_in | ~s_in | s_out))
            matched = _regular_rim(segments, side, site_step) and np.array_equal(reg, segments)
            seams[name][label] = {"edges": len(segments), "regional_edges": len(reg),
                                  "max_dz_m": max_z, "no_common_height": int((~common).sum()),
                                  "wrong_side_intervals": wrong, "exact_edges": matched}
            if not matched or wrong or not common.all() or max_z is None or max_z > .001:
                errors.append(f"{label}/{name} seam: {len(segments)} site / {len(reg)} regional "
                              f"boundary edges (exact XYZ match: {matched}); {wrong} invalid "
                              f"one-sided intervals; max common |ΔZ| {max_z} m")

    overlap = _overlap_area(region, site_box)
    if overlap > .001:
        errors.append(f"Regional triangles intrude {overlap:.3f} m² into the site")
    check_partition("regional", region, area(region_box)-area(site_box), outer_count+inner_count)
    for label, site in sites.items():
        check_partition(label, site, area(site_box), site_counts[label])
    return seams, overlap, errors


def _increments(surface, face_mask, site=False):
    edges = np.unique(surface.face_edges[face_mask])
    if not len(edges):
        return None
    v = surface.v[surface.edges[edges]]
    de, dn, dz = np.abs(v[:, 1] - v[:, 0]).T
    axis = (de == 0) | (dn == 0)
    length = np.hypot(de, dn)
    def worst(mask):
        if not mask.any():
            return None
        i = np.flatnonzero(mask)[dz[mask].argmax()]
        return {"dz_m": float(dz[i]), "run_m": float(length[i]), "from_en": v[i, 0, :2].tolist(),
                "to_en": v[i, 1, :2].tolist()}
    result = {"axis": worst(axis), "any": worst(length > 0),
              "max_edge_grade": float((dz/length).max()), "max_face_grade": float(surface.grade[face_mask].max())}
    if site:
        result["east_rim_axis"] = worst((dn == 0) & (v[:, :, 0].max(axis=1) == surface.v[:, 0].max()))
    return result


def check_grades(sites, region, region_box=REGION, step=REG_STEP, coast=None):
    tri = region.v[region.f, :2]
    lattice = ((tri - region_box[:2]) % step == 0).all(axis=(1, 2))
    coarse = lattice & (np.ptp(tri, axis=1) == step).all(axis=1)
    metrics = {k: _increments(site, slice(None), site=True) for k, site in sites.items()}
    shore = np.zeros(len(tri), dtype=bool)
    if coast is not None:
        shore = ~coarse & np.any(tri[:, :, 0] == np.interp(tri[:, :, 1], coast[:, 1], coast[:, 0]), axis=1)
        metrics["shore"] = _increments(region, shore)
    metrics.update(coarse=_increments(region, coarse), collar=_increments(region, ~coarse & ~shore))
    errors = []
    for label, site in sites.items():
        xy = site.v[:, :2]
        if (np.any((xy - xy.min(axis=0)) % SITE_STEP != 0)
                or np.any(np.ptp(xy[site.f], axis=1) != SITE_STEP)):
            errors.append(f"{label}: site faces must span one {SITE_STEP} m grid cell")
    for k, m in metrics.items():
        if m is None:
            errors.append(f"Missing {k} terrain faces")
        elif max(m["max_edge_grade"], m["max_face_grade"]) > GRADE_LIMIT[k]:
            errors.append(f"{k}: excessive rise/run (edge {m['max_edge_grade']:.3f}, "
                          f"face {m['max_face_grade']:.3f}, limit {GRADE_LIMIT[k]:.2f})")
    return metrics, errors


def check_marine(region, coast):
    """Audit the exported triangles against the water strip, even without source caches."""
    x, n, z = region.v.T
    offshore = np.interp(n, coast[:, 1], coast[:, 0]) - x
    distances = offshore[region.f]
    submerged, deep = offshore > 0, offshore > REG_STEP/2
    if not deep.any():
        return {}, ["Regional mesh has no offshore shelf beyond 15 m"]
    shore = np.flatnonzero(offshore == 0)
    vertex_ids = {tuple(region.v[i, :2]): i for i in shore}
    ids = [vertex_ids.get(tuple(p), -1) for p in coast]
    expected = {tuple(sorted(pair)) for pair in zip(ids[:-1], ids[1:])}
    actual = {tuple(edge) for edge in region.edges[(offshore[region.edges] == 0).all(axis=1)]}
    # Extremum on a clipped planar face is either an original vertex or
    # an edge's intersection with the 15 m offshore line (including bends).
    e0, e1 = region.edges.T
    cut = (offshore[e0]-15)*(offshore[e1]-15) < 0
    i, j = e0[cut], e1[cut]
    cross_z = z[i] + (z[j]-z[i])*(15-offshore[i])/(offshore[j]-offshore[i])
    max_surface = np.max(np.r_[cross_z, z[offshore >= 15]])
    # Check that *edges*, not just isolated points, follow the sea's eastern boundary.
    metrics = {"ocean_vertices": int(submerged.sum()), "beyond_15m_vertices": int(deep.sum()),
               "seabed_range_m": [float(z[submerged].min()), float(z[submerged].max())],
               "max_vertex_beyond_15m_m": float(z[deep].max()), "max_surface_from_15m_m": float(max_surface),
               "min_water_clearance_from_15m_m": float(SEA_SURFACE_Y-max_surface),
               "shore_edges": len(expected & actual), "expected_shore_edges": len(coast)-1,
               "straddling_faces": int(((distances.min(axis=1) < 0) & (distances.max(axis=1) > 0)).sum()),
               "shore_error_m": float(np.max(abs(z[shore]-SEA_SURFACE_Y))) if len(shore) else None}
    errors = []
    if metrics["max_vertex_beyond_15m_m"] > -2.5 or max_surface > -2.5 or z[submerged].max() > -2.5:
        errors.append("Offshore terrain is too close to the rendered water; require seabed <= -2.5 m")
    if -1 in ids or expected != actual or metrics["straddling_faces"] or metrics["shore_error_m"] is None or metrics["shore_error_m"] > 1e-5:
        errors.append("Beach triangles must share every mapped coastline edge with the +0.05 m water strip")
    return metrics, errors


def _sample_dem(clip, transformer, x, n):
    lon, lat = transformer.transform(x+198193., n+739794.)
    lons, lats = clip["lons"], clip["lats"]
    # Match the source raster's defined edge extension, but sample independently
    # of the terrain builder (in particular, do not replay its survey fusion).
    at = np.stack([np.clip(lat, lats.min(), lats.max()), np.clip(lon, lons.min(), lons.max())], axis=-1)
    return RegularGridInterpolator((lats, lons), clip["elev"])(at)


def _background(work, xy, clip, tf):
    """Reconstruct only approved marine/urban edits to raw Copernicus samples."""
    xs = np.arange(REGION[0], REGION[2]+1, REG_STEP)
    ns = np.arange(REGION[1], REGION[3]+1, REG_STEP)
    xx, nn = np.meshgrid(xs, ns)
    raw = _sample_dem(clip, tf, xx, nn)
    dem = np.where(raw < .25, 0., raw).astype(np.float32)
    osm = json.loads((work / "osm-context-local.json").read_text(encoding="utf-8"))
    city = lower_city_roof_cells(dem, xs, ns, osm, (-290, -510, 350, 510))
    with tifffile.TiffFile(work.parent / "raw" / "water-mask.tif") as tif:
        page = tif.pages[0]
        sx, sy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, west, north, _ = page.tags["ModelTiepointTag"].value
        lon, lat = tf.transform(xx+198193., nn+739794.)
        ocean = page.asarray()[np.rint((north-lat)/sy).astype(int), np.rint((lon-west)/sx).astype(int)] == 1
    if not ocean[:, 0].all() or not (~ocean).any(axis=1).all():
        raise ValueError("no mapped western coastline on a GLO-30 transect")
    land = np.argmax(~ocean, axis=1)
    coast_x = (xs[land-1] + xs[land]) * .5
    city = lower_offshore_grid(city, xs, coast_x)
    x, n = xy.T
    source = _sample_dem(clip, tf, x, n)
    background = np.where(source < .25, 0., source)
    ij = (xy-REGION[:2])/REG_STEP
    on_grid = (ij == np.rint(ij)).all(axis=1)
    i, j = ij[on_grid].astype(int).T
    background[on_grid] = city[j, i]
    background[(x == np.interp(n, ns, coast_x)) & np.isin(n, ns)] = SEA_SURFACE_Y
    return source, background


def check_sources(work, existing, region):
    result, errors = {}, []
    survey_file = work / "survey-spots-local.npz"
    if not survey_file.exists():
        return {"skipped": "survey spots unavailable (mesh-only checks ran)"}, errors
    with np.load(survey_file) as data:
        pts = data["pts"]
    obs = existing.heights.sample(pts[:, 0], pts[:, 1])
    mask = np.isfinite(obs)
    inside_site = ((pts[:, :2] >= SITE[:2]) & (pts[:, :2] <= SITE[2:])).all(axis=1)
    median, p95 = np.percentile(abs(obs[mask]-pts[mask, 2]), [50, 95]) if mask.any() else [np.inf]*2
    result["survey"] = {"covered": int(mask.sum()), "total": len(pts),
                        "median_abs_m": float(median), "p95_abs_m": float(p95)}
    if ((int(mask.sum()), len(pts)) != (1301, 1736) or not np.array_equal(mask, inside_site)
            or median > .05 or p95 > .37):
        errors.append(f"Shipped existing triangles: survey fit {result['survey']} "
                      "(require 1301/1736, median ≤0.05 m, p95 ≤0.37 m)")

    # Reconstruct the measured footprint independently of the builder's mask.
    tin = Delaunay(pts[:, :2])
    triangles = pts[tin.simplices, :2]
    longest = np.linalg.norm(triangles-np.roll(triangles, 1, axis=1), axis=2).max(axis=1)
    supported = longest <= TIN_EDGE_M
    tri = tin.simplices[supported]
    if not len(tri):
        return result, errors + ["Survey has no locally supported triangles"]
    parts = shapely.get_parts(shapely.coverage_union_all(shapely.polygons(triangles[supported])))
    n_tin, n_used = len(np.unique(tin.simplices)), len(np.unique(tri))
    components, holes = len(parts), int(shapely.get_num_interior_rings(parts).sum())
    rejected = int((~supported).sum())
    kept_max = float(longest[supported].max())
    result["support"] = {"components": components, "holes": holes, "discarded_spots": len(pts)-n_tin,
                         "isolated_after_filter": n_tin-n_used, "accepted_triangles": len(tri),
                         "rejected_triangles": rejected, "max_kept_edge_m": kept_max}
    if ((components, holes, n_tin, n_used, len(tri), rejected) != (1, 0, 1736, 1736, 3353, 93)
            or abs(kept_max-74.813) > .01):
        errors.append(f"Pinned survey support changed: {result['support']}")

    required = [work / "copernicus-glo30-clip.npz", work / "osm-context-local.json",
                work.parent / "raw" / "water-mask.tif"]
    missing = [p.name for p in required if not p.exists()]
    if missing:
        result["skipped"] = "regional source audit unavailable: " + ", ".join(missing)
        return result, errors
    tf = Transformer.from_crs(2039, 4326, always_xy=True)
    xy = region.v[:, :2]
    with np.load(required[0]) as clip:
        raw, background = _background(work, xy, clip, tf)
        survey_dem = _sample_dem(clip, tf, pts[:, 0], pts[:, 1])
        px = np.full_like(PROFILE_N, 340)
        p_dem = _sample_dem(clip, tf, px, PROFILE_N)
        result["east_profile_raw_dem_m"] = p_dem.round(4).tolist()
        result["east_profile_shipped_minus_raw_m"] = (region.heights.sample(px, PROFILE_N)-p_dem).round(4).tolist()

    # Distance to actual boundary segments, not spots, bbox, or convex hull.
    simplex = tin.find_simplex(xy)
    outside = (simplex < 0) | ~supported[np.maximum(0, simplex)]
    sides = np.sort(np.stack([tri, np.roll(tri, -1, axis=1)], axis=2).reshape(-1, 2), axis=1)
    pairs, counts = np.unique(sides, axis=0, return_counts=True)
    boundary = pairs[counts == 1]
    segments = shapely.linestrings(pts[boundary, :2])
    probes = shapely.points(xy[outside])
    near = shapely.STRtree(segments).nearest(probes)
    distance = shapely.distance(probes, segments[near])
    envelope = (pts[:, 2] - survey_dem)[boundary]
    u = np.clip(distance/FEATHER_M, 0, 1)
    falloff = (1-u)**2*(1+2*u)
    actual = region.v[outside, 2]
    diff = actual - background[outside]
    beyond = distance >= FEATHER_M
    bad = (diff < min(0, envelope.min())*falloff - DEM_EPS_M) | (diff > max(0, envelope.max())*falloff + DEM_EPS_M)
    def stats(dev, where):
        if not len(dev):
            return {"vertices": 0}
        i = np.abs(dev).argmax()
        return {"vertices": len(dev), "p95_abs_m": float(np.percentile(abs(dev), 95)),
                "max_abs_m": float(abs(dev[i])), "max_at_en": where[i].tolist()}
    result["regional"] = {"outside_vs_raw": stats(actual - raw[outside], xy[outside]),
                          "outside_vs_modified_dem": stats(diff, xy[outside]),
                          "beyond_feather": stats(diff[beyond], xy[outside][beyond]),
                          "known_correction_vertices": int(np.count_nonzero(abs(background[outside]-raw[outside]) > DEM_EPS_M)),
                          "envelope_violations": int(bad.sum())}
    if bad.any() or not beyond.any():
        errors.append(f"Regional terrain departs from source outside the measured footprint: "
                      f"{bad.sum()} vertices exceed the measured residual envelope; beyond "
                      f"{FEATHER_M:g} m require modified DEM within {DEM_EPS_M:g} m")
    return result, errors


def validate_terrain(data_dir, work_dir, revision=None):
    meshes = {}
    if revision:
        revision = subprocess.check_output(
            ["git", "rev-parse", "--verify", "--end-of-options", revision+"^{commit}"], cwd=ROOT, text=True).strip()
    try:
        for name in ("existing", "proposed", "regional"):
            filename = f"terrain-{'site-' if name != 'regional' else ''}{name}.glb"
            source = (io.BytesIO(subprocess.check_output(["git", "show", f"{revision}:public/data/{filename}"], cwd=ROOT))
                      if revision else data_dir / filename)
            meshes[name] = Surface(trimesh.load(source, file_type="glb", force="mesh", process=False))
    except ValueError as exc:
        return {"errors": [f"{name}: {exc}"]}
    metadata = (subprocess.check_output(["git", "show", f"{revision}:public/data/scene-metadata.json"], cwd=ROOT)
                if revision else (data_dir / "scene-metadata.json").read_bytes())
    coast = np.asarray(json.loads(metadata)["terrain"]["coastline_local_en"])
    if not np.array_equal(coast[:, 1], np.arange(REGION[1], REGION[3]+1, REG_STEP)):
        return {"errors": ["Coastline does not cover the regional transects"]}
    reg = meshes.pop("regional")
    seams, overlap, errors = check_topology(meshes, reg, SITE, REGION, SITE_STEP, REG_STEP, coast)
    grades, grade_errors = check_grades(meshes, reg, coast=coast)
    marine, marine_errors = check_marine(reg, coast)
    sources, source_errors = check_sources(work_dir, meshes["existing"], reg)
    profile = reg.heights.sample(340., PROFILE_N)
    if not np.isfinite(profile).all():
        errors.append("Regional mesh does not cover the complete eastern profile")
    return {"seams": seams, "regional_site_overlap_m2": overlap, "increments": grades,
            "east_profile_m": profile.tolist(), "sources": sources, "marine": marine,
            "errors": errors + grade_errors + source_errors + marine_errors}


def print_report(result):
    if "seams" not in result:
        return
    print("Terrain seam max |ΔZ| m (existing/proposed; regional/site edge counts):")
    for side, pair in result["seams"].items():
        rows = [pair[k] for k in ("existing", "proposed")]
        dz = "/".join("n/a" if r["max_dz_m"] is None else f"{r['max_dz_m']:.4f}" for r in rows)
        print(f"  {side:5}: {dz} m; {rows[0]['regional_edges']}/{rows[0]['edges']} edges")
    print(f"  Regional overlap with site: {result['regional_site_overlap_m2']:.3f} m²")
    for kind, m in result["increments"].items():
        if m is not None:
            axis = m["axis"]
            max_axis = f"{axis['dz_m']:.3f}/{axis['run_m']:.2f}" if axis else "n/a"
            print(f"  {kind:8} max |ΔZ|/run m: axis {max_axis}, "
                  f"any edge {m['any']['dz_m']:.3f}/{m['any']['run_m']:.2f}; "
                  f"max rise/run edge {m['max_edge_grade']:.3f}, face {m['max_face_grade']:.3f} (limit {GRADE_LIMIT[kind]})")
            if m.get("east_rim_axis"):
                e = m["east_rim_axis"]
                print(f"           last east-facing site step: {e['dz_m']:.3f}/{e['run_m']:.2f} m")
    print("  East profile ASL (E=340; N=50,80,…,260):", ", ".join(f"{h:.3f}" for h in result["east_profile_m"]))
    sources = result["sources"]
    if "survey" in sources:
        s = sources["survey"]
        print(f"  Survey fit {s['covered']}/{s['total']}: median/p95 |error| "
              f"{s['median_abs_m']:.5f}/{s['p95_abs_m']:.5f} m (limits 0.05/0.37)")
    if "support" in sources:
        s = sources["support"]
        print(f"  75 m survey TIN: {s['components']} component(s), {s['holes']} holes; "
              f"{s['discarded_spots']} discarded spots, {s['isolated_after_filter']} isolated; "
              f"{s['accepted_triangles']}/{s['rejected_triangles']} triangles kept/rejected, "
              f"longest kept edge {s['max_kept_edge_m']:.3f} m")
    if "regional" in sources:
        r = sources["regional"]
        print("  East profile minus raw GLO-30:", ", ".join(f"{d:+.3f}" for d in sources["east_profile_shipped_minus_raw_m"]), "m")
        for label, key in [("Outside measured footprint vs raw GLO-30", "outside_vs_raw"),
                           ("After mapped marine/urban edits", "outside_vs_modified_dem"),
                           ("Beyond 100 m feather vs edited DEM", "beyond_feather")]:
            s = r[key]
            if s["vertices"]:
                print(f"  {label}: {s['vertices']} mesh vertices; p95 {s['p95_abs_m']:.5f}, "
                      f"max {s['max_abs_m']:.5f} m at {s['max_at_en']}")
        print(f"  {r['known_correction_vertices']} known DEM edits >{DEM_EPS_M} m; "
              f"{r['envelope_violations']} residual-envelope violations")
    if "skipped" in sources:
        print("  Source check skipped:", sources["skipped"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compare", metavar="GIT_REF", help="also measure prior GLB blobs in memory (no checkout)")
    args = parser.parse_args()
    for ref in ([args.compare, None] if args.compare else [None]):
        print(f"=== Terrain: {ref or 'current release'} ===")
        report = validate_terrain(ROOT / "public" / "data", ROOT / "pipeline" / "work", ref)
        print_report(report)
        for message in report["errors"]:
            print(f"  ERROR: {message}")
    raise SystemExit(bool(report["errors"]))
