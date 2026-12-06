"""Independent elevation checks, offline by default. Does not modify any mesh.

  python pipeline/elevation_audit.py                 # print the metadata summary
  python pipeline/elevation_audit.py --check         # compare to the shipped summary
  python pipeline/elevation_audit.py --refresh-survey # regenerate held-out errors from stages 1/2

Public schema: scene-metadata.json → terrain.elevation_audit (schema 1).
All metric objects have n, mae_m, rmse_m, median_bias_m, p95_abs_m; null
metrics mean zero observations. Signed errors are ALWAYS model minus reference.
Only summaries ship to the viewer. No full altimetry tracks or survey tables.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from pyproj import Transformer
import trimesh

from elevation_sources import BBOX, CACHE, COLLECTION, COLUMNS, DICTIONARY, DOI, GRID_SHA, GRID_URL
from section_controls import road_controls
from terrain_checks import _sample_dem
from terrain_fusion import SurveyResiduals
from terrain_surface import MeshHeights


HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "public" / "data"
WORK = HERE / "work"
SURVEY_CACHE = HERE / "elevation-survey-cv.npz"
SURVEY_FILE = "survey-spots-local.npz"
DEM_FILE = "copernicus-glo30-clip.npz"
FOLDS, BLOCK = 5, 50
ORIGIN = np.array([198193., 739794.])
GLBS = {"existing": "terrain-site-existing.glb", "regional": "terrain-regional.glb",
        "crest": "terrain-carmel-crest.glb", "proposed": "terrain-site-proposed.glb"}
SUMMIT = (35.049868, 32.73073)
SUMMIT_ASL = 546
MAPI = "https://www.gov.il/he/departments/units/products_online_catalog_mapi/govil-landing-page"
GOVMAP = "https://api.govmap.gov.il/docs/standalone/get-layer-features-by-location"
WGS_TO_ITM = Transformer.from_crs(4326, 2039, always_xy=True)


def r3(value):
    return round(float(value), 3)


def metrics(errors):
    errors = np.asarray(errors, dtype=float)
    if not np.isfinite(errors).all():
        raise ValueError("Metrics require finite paired heights")
    values = ((np.mean(abs(errors)), np.sqrt(np.mean(errors**2)), np.median(errors),
               np.percentile(abs(errors), 95)) if errors.size else (None,) * 4)
    return dict(n=errors.size, **dict(zip(("mae_m", "rmse_m", "median_bias_m", "p95_abs_m"),
                                         (r3(v) if v is not None else None for v in values))))


def held_out(xy, z, background):
    """Refit the same residual model with the ENTIRE validation block absent."""
    bx, bn = np.floor(xy / BLOCK).astype(int).T
    folds = (bx + 2*bn) % FOLDS
    prediction = np.full(len(z), np.nan)
    supported = np.zeros(len(z), dtype=bool)
    for fold in range(FOLDS):
        test = folds == fold
        fit = SurveyResiduals(xy[~test], z[~test] - background[~test])
        query = xy[test]
        simplex = fit.tri.find_simplex(query)
        supported[test] = (simplex >= 0) & fit.valid[np.maximum(0, simplex)]
        prediction[test] = background[test] + fit.sample(query)
    if not np.isfinite(prediction).all() or len(np.unique(folds)) != FOLDS:
        raise ValueError("Incomplete out-of-fold predictions")
    return folds, supported, prediction - z


def survey_evidence(work):
    with np.load(work / SURVEY_FILE) as d, np.load(work / DEM_FILE) as clip:
        points = d["pts"]
        if points.shape != (1736, 3) or not np.isfinite(points).all():
            raise ValueError("Expected 1,736 cleaned plan-sheet spot heights")
        tf = Transformer.from_crs(2039, 4326, always_xy=True)
        background = _sample_dem(clip, tf, *points[:, :2].T)
        background = np.where(background < .25, 0., background).astype(np.float32)
    folds, supported, errors = held_out(points[:, :2], points[:, 2], background)
    # Publish derived errors only; no digitized spot-height database or source
    # raster is redistributed. Fingerprint the actual inputs, not ZIP timestamps.
    fingerprint = hashlib.sha256(points.astype("<f8").tobytes() + background.astype("<f4").tobytes())
    return dict(fold=folds.astype("u1"), supported=supported,
                error_mm=np.rint(errors * 1000).astype("<i4"), input_sha256=np.array(fingerprint.hexdigest()))


def survey_summary(work, require_work):
    with np.load(SURVEY_CACHE) as cache:
        frozen = {k: cache[k] for k in cache.files}
    if require_work or all((work / name).is_file() for name in (SURVEY_FILE, DEM_FILE)):
        live = survey_evidence(work)
        if frozen.keys() != live.keys() or any(not np.array_equal(live[k], frozen[k]) for k in live):
            raise ValueError("Spatial hold-out evidence differs from the current survey/GLO-30 inputs or model")
    fold, ok, errors = frozen["fold"], frozen["supported"], frozen["error_mm"] / 1000.
    if not (fold.shape == errors.shape == ok.shape == (1736,) and ok.dtype == bool
            and set(fold) == set(range(FOLDS)) and 0 < sum(ok) < len(ok)):
        raise ValueError("Incomplete held-out survey cache")
    return dict(block_m=BLOCK, folds=FOLDS, fold_sizes=np.bincount(fold).tolist(),
                supported_fraction=round(float(ok.mean()), 4), all=metrics(errors),
                supported=metrics(errors[ok]), outside_support=metrics(errors[~ok]),
                method="Each 50 m local ITM block stays in one fold: (floor(e/50)+2*floor(n/50)) mod 5. "
                       "Refit survey-minus-GLO-30 on four folds; score each spot once. Supported means inside "
                       "a retained training triangle (longest edge ≤75 m); remaining predictions include the "
                       "100 m feather/DEM fallback. Errors cached to 1 mm.",
                limits="Prediction check on the already cleaned, georeferenced sheet labels; not an independent "
                       "vertical datum check, a new field survey, or the full-data GLB training fit.")


def read_segments():
    raw = gzip.decompress(CACHE.read_bytes())
    data = json.loads(raw)
    if (data["schema"] != 1 or data["bbox_wsen"] != list(BBOX) or data["collection"] != COLLECTION
            or data["columns"] != COLUMNS or data["doi"] != DOI or data["geoid"]["sha256"] != GRID_SHA
            or data["geoid"]["url"] != GRID_URL or "vgridshift" not in data["geoid"]["operation"]):
        raise ValueError("Unrecognized ATL08 evidence or vertical operation")
    rows, passes = [], []
    for idx, granule in enumerate(data["granules"]):
        rows.extend(granule["rows"])
        passes.extend([idx] * len(granule["rows"]))
    # Object columns retain beam IDs and null measurements. Every value used
    # downstream is numeric; np.asarray(..., float) maps null to NaN, not zero.
    records = np.asarray(rows, dtype=object)
    if records.ndim != 2 or records.shape[1] != len(COLUMNS):
        raise ValueError("Malformed ATL08 segment evidence")
    arr = {name: records[:, i].astype(float) for i, name in enumerate(COLUMNS) if name != "beam"}
    lon, lat, geoid = arr["longitude"], arr["latitude"], arr["geoid_undulation_m"]
    if not (np.isfinite(geoid).all() and np.ptp(geoid) > 0 and np.all((lon >= BBOX[0]) & (lon <= BBOX[2])
            & (lat >= BBOX[1]) & (lat <= BBOX[3]))):
        raise ValueError("Missing geoid samples or incorrect geographic coverage")
    return data, arr, np.array(passes), hashlib.sha256(raw).hexdigest()


def local(lon, lat):
    e, n = WGS_TO_ITM.transform(lon, lat, errcheck=True)
    return np.asarray(e) - ORIGIN[0], np.asarray(n) - ORIGIN[1]


def surface_stats(mesh_height, ground, good, canopy, canopy_good, passes, rgts):
    ok = good & np.isfinite(mesh_height)
    delta = mesh_height - ground
    # Use the observed ATL08 canopy, not an inferred forest land-cover class.
    low = ok & canopy_good & (canopy < 2)
    forest = ok & canopy_good & (canopy >= 5)
    paired = ok & canopy_good
    r = None
    if paired.sum() >= 3 and np.ptp(canopy[paired]) > 0 and np.ptp(delta[paired]) > 0:
        r = r3(np.corrcoef(canopy[paired], delta[paired])[0, 1])
    return dict(all=metrics(delta[ok]), low_canopy=metrics(delta[low]), forest=metrics(delta[forest]),
                canopy_pearson=dict(n=int(paired.sum()), r=r),
                observed_passes=len(np.unique(passes[ok])), rgts=np.unique(rgts[passes[ok]]).tolist())


def build_summary(out, terrain, work=WORK, require_work=False):
    survey = survey_summary(work, require_work)
    data, a, passes, sha = read_segments()
    granules = data["granules"]
    rgts = np.array([g["rgt"] for g in granules])
    x, n = local(a["longitude"], a["latitude"])
    h, sigma = a["h_te_best_fit"], a["h_te_uncertainty"]
    geoid = a["geoid_undulation_m"]
    ground = h - geoid
    cover, canopy, cs = a["worldcover_2021"], a["h_canopy"], a["h_canopy_uncertainty"]
    terrain_ok = np.isfinite(h) & np.isfinite(sigma) & (sigma >= 0) & (sigma <= 3)
    land = (cover != 80) & (cover != 0)
    canopy_ok = np.isfinite(canopy) & (canopy >= 0) & np.isfinite(cs) & (cs >= 0) & (cs <= 3)
    coast = np.array(terrain["coastline_local_en"])
    xc, nc = local(*SUMMIT)
    samples, summit = {}, {}
    plan = json.loads((HERE / "infrastructure-plan.json").read_bytes())
    controls = road_controls(plan["cells"])
    for name, glb in GLBS.items():
        mesh = trimesh.load(out / glb, force="mesh", process=False)
        faces = MeshHeights(mesh)
        if name == "proposed":
            for c in controls:
                y = r3(faces.sample(c["x"], c["n"]))
                c.update(proposed_m=y, error_m=r3(y - c["elevation_m"]))
        else:
            y = faces.sample(x, n)
            if name == "regional":
                # The exported regional GLB includes an illustrative seabed;
                # its landward edge is the actual, piecewise-linear WBM coast.
                y[x <= np.interp(n, coast[:, 1], coast[:, 0])] = np.nan
            samples[name] = y
            if name == "crest":
                z = float(faces.sample(xc, nc))
                peak = mesh.vertices[mesh.vertices[:, 1].argmax()]
                summit = dict(name="Rom HaCarmel", lon_lat=list(SUMMIT), local_en_m=[r3(xc), r3(nc)],
                              mesh_at_point_m=r3(z), published_asl_m=SUMMIT_ASL,
                              difference_m=r3(z - SUMMIT_ASL), mesh_highest_m=r3(peak[1]),
                              mesh_highest_en_m=[r3(peak[0]), r3(-peak[2])],
                              coordinate_source="Requested topographic comparison point; not a surveyed benchmark",
                              elevation_source="Encyclopaedia Britannica, Mount Carmel (highest point NW of Isfiya)",
                              elevation_url="https://www.britannica.com/place/Mount-Carmel-mountain-ridge-Israel",
                              limits="Named point and rounded published ASL, not a survey benchmark with a known "
                                     "datum or a measurement of the highest vertex anywhere in the mesh.")
        del faces, mesh
    # Resolve a shared boundary once (finest first); never extrapolate across
    # either a hole or the cropped tile edge.
    assigned = np.zeros(len(x), dtype=bool)
    stats = {}
    for name, y in samples.items():
        eligible = land & ~assigned & np.isfinite(y) & np.isfinite(ground)
        stats[name] = surface_stats(y, ground, terrain_ok & eligible, canopy, canopy_ok, passes, rgts)
        unscreened = surface_stats(y, ground, eligible, canopy, np.isfinite(canopy) & (canopy >= 0), passes, rgts)
        stats[name]["before_uncertainty_screen"] = {k: unscreened[k] for k in ("all","low_canopy","forest","canopy_pearson")}
        assigned |= np.isfinite(y)
    atlas = dict(product="ATL08 V007", doi=DOI, dictionary=DICTIONARY, bbox_wsen=list(BBOX),
                 accessed_utc=data["accessed_utc"], acquisition_window=data["window"],
                 cmr_footprints=len(data["discovered_files"]), queried_years=data["sampled_years"],
                 queried_footprints=len(granules), nonempty_passes=len(np.unique(passes)),
                 observed_rgts=np.unique(rgts[passes]).tolist(), bbox_segments=len(x),
                 terrain_qc_segments=int(terrain_ok.sum()), on_land_mesh_segments=int((terrain_ok & land & assigned).sum()),
                 geoid_range_m=[r3(geoid.min()), r3(geoid.max())], evidence_sha256=sha,
                 heights="OpenAltimetry CSV h_te_best_fit is terrain fitted at the nominal 100 m segment midpoint. "
                         "Lon/lat locate the centermost signal photon. h_canopy is relative 98th-percentile height. "
                         "H_EGM2008 = h_WGS84 − N; PROJ EPSG:4979→4326+3855, NGA 2.5′ grid; per-segment N cached.",
                 screening="Mesh minus H_EGM2008 on exact existing, regional land and crest triangles. "
                           "Finite ground and 0–3 m h_te_uncertainty (for the segment mean); exclude WorldCover water/no-data "
                           "and the mapped offshore shelf. Low canopy: h_canopy <2 m; tall canopy: ≥5 m, not a field "
                           "classification of forest. Pearson r compares canopy height and signed elevation residual. "
                           "Canopy comparisons require 0–3 m canopy uncertainty. No trimming by residual; "
                           "not all ATL08 quality flags are present in the CSV.",
                 surfaces=stats)
    return dict(schema=1, sign="model minus reference (metres)", survey_cv=survey, atl08=atlas,
                road_controls=dict(rows=controls, source="Plan 355-0578310, sections 3–6, road cells 501/502",
                                   url="https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf",
                                   limits="Printed design crowns used to construct proposed grading; approximate "
                                          "registered crossing coordinates. A reproduction check, not existing ground truth."),
                summit=summit,
                interpretation="A separate lidar instrument samples narrow, repeatedly visited tracks, not a "
                               "representative area. Footprint, slope, vegetation/buildings, acquisition epoch and "
                               "unverified survey-to-EGM2008 datum differences confound offsets. ATL08 ground finding "
                               "also uses a priori DEM information. Neither a signed track median nor a canopy correlation "
                               "establishes a scene-wide bias or justifies a mesh correction.",
                official_reference=dict(mapi_url=MAPI, govmap_url=GOVMAP,
                                        ilum_url="https://www.gov.il/he/pages/undulation-model",
                                        limits="Survey of Israel (MAPI) lists elevation models in its products catalog. "
                                               "Its ILUM national undulation model is not EGM2008. GovMap documents "
                                               "map/layer queries; the reviewed GovMap request was denied and the MAPI GPS XML "
                                               "request returned an error page. No licensed site DTM or identified benchmark "
                                               "heights/datum were obtained here. No portal pixels, official raster "
                                               "or assumed local datum correction used."))


def validate_elevation(out, terrain, work=WORK):
    try:
        report = build_summary(out, terrain, work)
        if report != terrain.get("elevation_audit"):
            return ["Elevation audit missing/stale: off-line evidence and shipped triangles disagree with metadata"]
        if (report["atl08"]["on_land_mesh_segments"] <= 0 or
                max(abs(c["error_m"]) for c in report["road_controls"]["rows"]) > .06):
            return ["Missing independent land observations or proposed road crowns exceed 0.06 m"]
        mode = ("refitted" if all((work / f).is_file() for f in (SURVEY_FILE, DEM_FILE))
                else "replayed cached out-of-fold errors; source work files unavailable")
        print(f"Elevation audit: 1,736 spatial hold-outs ({mode}); "
              f"{report['atl08']['on_land_mesh_segments']} uncertainty-screened ATL08/land pairs; 7 design crowns.")
    except (ValueError, KeyError, OSError, TypeError) as exc:
        return [f"Invalid elevation audit: {exc}"]
    return []


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--refresh-survey", action="store_true")
    args = parser.parse_args()
    if args.refresh_survey:
        np.savez_compressed(SURVEY_CACHE, **survey_evidence(WORK))
    else:
        terrain = json.loads((OUT / "scene-metadata.json").read_bytes())["terrain"]
        if args.check:
            errors = validate_elevation(OUT, terrain)
            if errors:
                raise SystemExit("\n".join(errors))
            print("Elevation audit matches shipped metadata.")
        else:
            print(json.dumps(build_summary(OUT, terrain), ensure_ascii=False, indent=2, allow_nan=False))
