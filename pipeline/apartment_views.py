"""Offline, proposed-scene snapshots; use the output directory of the requested build profile.

Nearshore: each entry is the existing audit's *first* structural surface. For a complete fan the
primary reason is the most frequent blocker (ignoring clear rays); tied counts prefer terrain,
planned, then city, consistent with the audit's coincident-face priority. Seven misses mean none.
Any unmapped/out-of-bounds/non-ocean target makes the primary kind unknown, not all seven clear.
The compact row names the most frequent source in that category; replay exposes all seven sources.

Water extent: see apartment_water for the denser finite, ocean-validated target profiles.
Sun: same structural triangle models as the audit, plus the delivered Carmel crest; compare with
and without the renderer's illustrative pergola beams. Not measured irradiance; excludes foliage,
fine facade/rail/garage detail, future rights and anything beyond modeled geometry. Samples are
discrete instants, not guaranteed lit intervals.
"""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
from time import perf_counter

import numpy as np
import trimesh

from apartment_sun import SAMPLES, SolarIndex, legacy_solar, pergola_triangles, solar_exposure
from apartment_water import (BEARINGS, BANDS, DEPTHS, PROFILE, WaterIndex, encode_kinds, span,
                             water_profile, CLEAR as NONE, CITY, LAND, PROJECT, UNKNOWN)
from city_glb import load_city
from city_sightline_audit import (CONTEXT_MESHES, FAN_DEGREES, PLANNED, TERRAIN, FirstHitIndex,
                                  nearshore_fan, ocean_test, static_scene, variant_scene)


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data"
PRIVATE_OUT = ROOT / "pipeline" / "work" / "gba-noncommercial" / "viewer" / "data"
DEFAULT_MASK = ROOT / "pipeline" / "raw" / "water-mask.tif"
ASSET = "apartment-views.json"
MAX_GZIP = 80_000
VARIANTS = ("base", "alternate")
COUNT_KEYS = ("no_modeled_hit", "city_first", "terrain_first", "planned_first")
FIELDS = ["clear", "city", "terrain", "planned", "trees", "primary_kind", "future_hits", "plan_indices",
          "sun_s_quarters", "sun_w_quarters", "sun_s_mask", "sun_w_mask", "primary_source", "verdict",
          "water_classes", "vertical_run", "summer_96", "winter_96", "summer_beams_96", "winter_beams_96"]
STUDY = {
    "water": "49 plot-rotated local-west bearings -24 to +24 degrees in 1-degree steps; offsets of 60, 250 and "
             "500 m past the first mapped shoreline. Original seven are every eighth bearing at 60 m. Regional "
             "bounds and source WBM class 1 required for every endpoint; unknown never means unobstructed. "
             "First-hit categories use the published city audit's reference triangle scene.",
    "extent": "Horizontal width measures the separation of adjacent open sample centers, not occupied bins. "
              "Vertical extent is the widest consecutive open run on one bearing among 45 independently tested "
              "water targets, every 10 m from 60 through 500 m offshore. No extension through blocked samples; "
              "single samples have zero width. Incomplete coverage has no reported extent. Maxima across axes "
              "need not describe the same patch. Finer gaps can be missed; not a horizon or a guaranteed view.",
    "sun": "Direct geometric light at the modeled standing eye on June/December 21, 2026. All 96 local "
           "quarter-hour instants; geometric altitude >0.5 degrees required. Baseline structural triangles "
           "plus Carmel crest; second alternative also casts against all seven illustrative beams of each "
           "modeled concept pergola. Count of lit samples divided by four estimates hours, not irradiance.",
    "limits": "Proposed reference scene, not current exploration toggles, survey or photographs. Does not test "
              "haze, weather, glazing, trees, fine/unmodeled structures, curvature or distant horizon. Published "
              "city roofs and positions have mixed confidence. Alternatives overlap; not separate inventories.",
}


class TreeCrowns:
    """The live sightline's closed segment vs. mature ellipsoid (not an opaque structural hit)."""

    def __init__(self, trees):
        a = np.array([row[:6] for row in trees], dtype=float).reshape(-1, 6)
        x, ground, z, r, h, species = a.T
        bottom = np.select([species == 0, species == 1, species == 2], [.46, .10, .39], default=0.)
        ry = h*(1-bottom)/2
        if np.any(r <= 0) or np.any(ry <= 0) or not np.isfinite(a).all():
            raise ValueError("Invalid modeled tree crown")
        self.center = np.column_stack([x, ground+h-ry, z])
        self.scale = np.column_stack([r, ry, r])

    def crosses(self, eye, target):
        offset = (eye-self.center)/self.scale
        delta = np.subtract(target, eye)/self.scale
        dot = lambda a, b: np.einsum("ij,ij->i", a, b)
        t = np.clip(-dot(offset, delta)/dot(delta, delta), 0, 1)
        nearest = offset + t[:, None]*delta
        return bool((dot(nearest, nearest) <= 1).any())


def perimeter_sides(cell):
    """Unclipped rendered boundary side triangles; no roof, bounding-box proxy or line decoration."""
    relative, cap = cell["height_m_above_designated_entrance"], cell.get("max_asl_m")
    if relative is None and cap is None:
        raise ValueError("Statutory perimeter missing both height datums")
    faces = []
    for ring in (cell["outline_xyz"], *cell.get("other_rings_xyz", [])):
        original = np.asarray(ring, dtype=float)
        base, top = original.copy(), original.copy()
        if original.ndim != 2 or original.shape[1] != 3 or len(original) < 3:
            raise ValueError("Malformed statutory perimeter")
        top[:, 1] = cap if relative is None else np.minimum(original[:, 1]+relative, np.inf if cap is None else cap)
        if not np.isfinite(original).all() or not np.isfinite(top).all() or np.any(top[:, 1] < original[:, 1]):
            raise ValueError("Invalid statutory height datum")
        base[:, 1] = np.minimum(original[:, 1]+.4, top[:, 1])
        b, c = np.roll(base, -1, axis=0), np.roll(top, -1, axis=0)
        # cellGauge publishes Float32 vertex positions; do all datum arithmetic before rounding.
        faces.append(np.stack([base, b, c, base, c, top], axis=1).reshape(-1, 3, 3).astype(np.float32))
    return np.concatenate(faces)


class FuturePerimeters:
    """Index separately by statutory plan, so a nearer side never hides a second crossed plan."""

    def __init__(self, planning):
        by_plan = {}
        for cell in planning["statutory"]:
            if cell["geometry"] != "land_use_cell":
                raise ValueError("Unrecognized statutory geometry")
            by_plan.setdefault(cell["plan"], []).append(perimeter_sides(cell))
        self.plans = sorted(by_plan)
        self.indices = []
        for plan in self.plans:
            faces = np.concatenate(by_plan[plan])
            self.indices.append(FirstHitIndex(faces, np.zeros(len(faces), dtype=np.int8)))

    def crossings(self, eye, target):
        return [i for i, index in enumerate(self.indices) if index.nearest(eye, target) is not None]


def primary_kind(counts):
    if sum(counts) < len(FAN_DEGREES):
        return UNKNOWN
    kind = max((LAND, PROJECT, CITY), key=lambda k: counts[k])
    return kind if counts[kind] else NONE


def sea_verdict(clear, kind):
    return "unknown" if kind == UNKNOWN else "clear" if clear >= 5 else "partial" if clear >= 2 else "glimpse" if clear else "blocked"


def nearshore_snapshot(eye, angle, coast, bounds, is_ocean, index, records, source_names, trees, future):
    counts = [0]*4
    tree_hits = future_hits = 0
    plan_ids, rays = set(), []
    for target, reason in nearshore_fan(eye, angle, coast, bounds, is_ocean):
        if reason:
            rays.append((UNKNOWN, reason, None))
            continue
        first = index.nearest(eye, target, with_source=True)
        if first is None:
            kind, source, height = NONE, "no_modeled_hit", None
            tree_hits += trees.crosses(eye, target)
            crossed = future.crossings(eye, target)
            future_hits += bool(crossed)
            plan_ids.update(crossed)
        else:
            owner, src = first
            kind = {TERRAIN: LAND, PLANNED: PROJECT}.get(owner, CITY)
            if kind == CITY:
                source, height = str(records[owner]["osm_id"]), records[owner]["height_source"]
            else:
                source, height = source_names[src], None
        counts[kind] += 1
        rays.append((kind, source, height))
    return [*counts, tree_hits, primary_kind(counts), future_hits, sorted(plan_ids)], rays


def _read(out, name):
    return json.loads((out / name).read_bytes())


def _projects(out):
    return {p: _read(out, f"project{p}-architecture.json") for p in ("1960", "1961")}


def _slot_ids(projects):
    result = {}
    for p, data in projects.items():
        for v in VARIANTS:
            group = (data if v == "base" else data["sheves_scenario"])
            ids = [apt["id"] for plot in group["plots"] for apt in plot["apartments"]]
            if len(set(ids)) != len(ids) or group["total_units"] != len(ids):
                raise ValueError(f"Duplicate or missing source slots in {p}_{v}")
            result[f"{p}_{v}"] = set(ids)
    return result


def _validate_row(row, plan_count):
    if not isinstance(row, list) or len(row) != len(FIELDS):
        raise ValueError("Wrong number of fields per apartment")
    clear, city, terrain, planned, trees, kind, future, ids, summer, winter, smask, wmask, source, verdict = row[:14]
    if any(type(x) is not int or x < 0 for x in (*row[:7], *row[8:12])):
        raise ValueError("Invalid apartment count, kind or mask")
    if (kind == NONE and source is not None) or (kind != NONE and not (isinstance(source, str) and source.strip())):
        raise ValueError("Missing or unexpected primary obstruction identity")
    counts = [clear, city, terrain, planned]
    if (sum(counts) > len(FAN_DEGREES) or kind != primary_kind(counts) or verdict != sea_verdict(clear, kind) or max(trees, future) > clear
            or not isinstance(ids, list) or any(type(i) is not int or not 0 <= i < plan_count for i in ids)
            or ids != sorted(set(ids)) or bool(future) != bool(ids)):
        raise ValueError("Inconsistent nearshore outcome or crossing plans")
    bands, vertical, *masks = row[14:]
    if not isinstance(bands, str) or len(bands) != len(BEARINGS)*len(DEPTHS) or set(bands)-set("01234"):
        raise ValueError("Invalid water classes")
    seven = bands[:49:8]
    if [seven.count(str(c)) for c in range(4)] != counts:
        raise ValueError("Dense water disagrees with original seven nearshore counts")
    if vertical is not None:
        if ("4" in bands or not isinstance(vertical,list) or len(vertical)!=4 or type(vertical[0]) is not int
                or not 0 <= vertical[0] <= 90000):
            raise ValueError("Invalid vertical water extent")
        if vertical != [0, None, None, None]:
            _, b, lo, hi = vertical
            if (not all(type(i) is int for i in (b,lo,hi)) or not 0<=b<len(BEARINGS) or not 0<=lo<hi<len(PROFILE)
                    or any(bands[49*j+b]!="0" for j,k in enumerate(BANDS) if lo<=k<=hi)):
                raise ValueError("Invalid contiguous vertical water run")
    if any(not isinstance(s,str) or len(s)!=24 or set(s)-set("0123456789abcdef") for s in masks):
        raise ValueError("Invalid 96-instant solar encoding")
    for i, (season,n,mask) in enumerate([("summer",summer,smask),("winter",winter,wmask)]):
        sunlight, beams = int(masks[i],16), int(masks[i+2],16)
        daylight = sum(1<<q for q,_,_ in SAMPLES[season])
        sampled_legacy = sum(bit for q,_,bit in SAMPLES[season] if sunlight & (1<<q))
        if sunlight & ~daylight or beams & ~sunlight or n != sunlight.bit_count() or mask != sampled_legacy:
            raise ValueError(f"Inconsistent {season} exposure masks/count")


def validate_shape(data, slot_ids, plans, audits):
    """Shipped-only checks: exact cohort membership, sun/sea budgets and independent audit totals."""
    if (set(data) != {"v", "fields", "plans", "cohorts"} or type(data["v"]) is not int or data["v"] != 2 or data["fields"] != FIELDS
            or data["plans"] != sorted(set(plans)) or set(data["cohorts"]) != set(slot_ids)
            or set(audits) != set(slot_ids)):
        raise ValueError("Invalid apartment asset schema, plans or cohorts")
    for cohort, slots in data["cohorts"].items():
        if not isinstance(slots, dict) or set(slots) != slot_ids[cohort]:
            raise ValueError(f"Missing or unexpected apartment ID in {cohort}")
        totals = [0]*4
        incomplete = 0
        for apt, row in slots.items():
            try:
                _validate_row(row, len(data["plans"]))
            except ValueError as exc:
                raise ValueError(f"{cohort}/{apt}: {exc}") from exc
            totals = [a+b for a, b in zip(totals, row[:4])]
            incomplete += row[5] == UNKNOWN
        audit = audits[cohort]
        if (len(slots) != audit["slots"] or 7*len(slots) != audit["rays"]
                or totals != [audit[k] for k in COUNT_KEYS] or incomplete != audit["incomplete_fans"]
                or audit["rays"]-sum(totals) != sum(audit[k] for k in ("missing_coast", "outside_region", "not_mask_ocean"))):
            raise ValueError(f"{cohort} does not reconcile with the city first-hit audit")


def _audits(meta):
    return meta["osm_city"]["top_sightline_blockers_scope"]["cohorts"]


def _static_geometry(out):
    static, records = static_scene(out, _read(out, "osm-buildings.json"), load_city(out / "osm-complex.glb"))
    crest = trimesh.load(out / "terrain-carmel-crest.glb", force="mesh", process=False).triangles
    return static, records, crest


def _solstices(triangles, crest, eyes, plots):
    index = SolarIndex(np.concatenate([triangles, crest]))
    beams = pergola_triangles(plots)
    beam_index = SolarIndex(beams) if len(beams) else None
    seasons = [solar_exposure(index, eyes, SAMPLES[s], beam_index) for s in ("summer","winter")]
    (summer,smask), (winter,wmask) = [legacy_solar(baseline) for baseline,_ in seasons]
    pack = lambda row: np.packbits(row, bitorder="little")[::-1].tobytes().hex()
    masks = [[pack(row) for row in exposure] for i in (0,1) for exposure in (seasons[0][i],seasons[1][i])]
    return np.column_stack([summer,winter,smask,wmask]).tolist(), list(zip(*masks))


def _sensitivity(kinds, vertical, finer, fine_vertical):
    if not np.array_equal(kinds, finer[::2]):
        raise ValueError("Half-degree cast disagrees at coincident bearings")
    result = {}
    for k, step, profile, v in [("one_degree", 1, kinds, vertical), ("half_degree", .5, finer, fine_vertical)]:
        result[k] = {"open": np.count_nonzero(profile[:,BANDS]==NONE, axis=0).tolist(),
                     "largest_span_deg": [span(profile[:,j],step) for j in BANDS],
                     "max_vertical_deg": None if v is None else v[0]/1000}
    return result


def _case_ids(plots):
    # Both projects and scenarios, low/high floors and the review's N/S pair.
    return {plots[0]["apartments"][0]["id"], plots[-1]["apartments"][-1]["id"],
            *(a["id"] for p in plots if str(p["plot"])=="16" for a in p["apartments"]
              if a["floor"]==6 and a["wing"] in ("N","S"))}


def validate_sensitivity(cases, projects, cohorts):
    expected = {f"{p}_{v}/{apt}" for p,data in projects.items() for v in VARIANTS
                for apt in _case_ids((data if v=="base" else data["sheves_scenario"])["plots"])}
    if not isinstance(cases,dict) or set(cases) != expected:
        raise ValueError("Missing or unexpected apartment sensitivity cases")
    for key,case in cases.items():
        cohort,apt = key.split("/",1)
        row = cohorts[cohort][apt]
        bands = np.frombuffer(row[14].encode("ascii"),dtype=np.uint8).reshape(3,49)-ord("0")
        observed = {"open": np.count_nonzero(bands==NONE,axis=1).tolist(),
                    "largest_span_deg": [span(b,1) for b in bands],
                    "max_vertical_deg": None if row[15] is None else row[15][0]/1000}
        if case["one_degree"] != observed:
            raise ValueError(f"{key}: sensitivity does not match the delivered 49 bearings")
        half = case["half_degree"]
        counts, widths, vertical = half["open"], half["largest_span_deg"], half["max_vertical_deg"]
        if (len(counts)!=3 or len(widths)!=3 or
                any(type(n) is not int or not coarse<=n<=coarse+48 for coarse,n in zip(observed["open"],counts)) or
                any(w is not None and (s is None or type(w) not in (int,float) or not 0<=w<=max(0,n-1)*.5
                    or w*2!=int(w*2)) for w,s,n in zip(widths,observed["largest_span_deg"],counts)) or
                (vertical is not None and (row[15] is None or type(vertical) not in (int,float)
                    or not row[15][0]/1000<=vertical<=90))):
            raise ValueError(f"{key}: invalid half-degree sensitivity measurements")


def replay_apartment_views(out=OUT, meta=None, mask_path=DEFAULT_MASK, *, evidence=None, sensitivity=None):
    """Rebuild every value from the specified profile. Pass an empty dict for per-ray attribution.

    Evidence rays follow FAN_DEGREES and are (kind, GLB/building/OSM ID or unresolved reason,
    city height source or None). The primary source within a winning category is the one with most
    rays; ties use lexical source ID. All-clear fans have no primary obstruction identity.
    """
    out = Path(out)
    if meta is None:
        meta = _read(out, "scene-metadata.json")
    terrain, projects = meta["terrain"], _projects(out)
    coast = np.asarray(terrain["coastline_local_en"])
    bounds = terrain["regional_bounds_local"]
    is_ocean = ocean_test(mask_path, meta["site"]["crs"]["origin_itm"])
    trees = TreeCrowns(_read(out, "carmel-trees.json"))
    future = FuturePerimeters(_read(out, "approved-nearby.json"))
    static, records, crest = _static_geometry(out)
    payload = {"v": 2, "fields": FIELDS, "plans": future.plans, "cohorts": {}}
    for variant in VARIANTS:
        plots, buildings = variant_scene(projects, variant)
        pieces = static + buildings
        triangles = np.concatenate([t for t, _ in pieces])
        source_names = ["city", *(file for file, _ in CONTEXT_MESHES),
                        *(f"project{p}/{b['code']}" for p, group in plots.items() for plot in group for b in plot["buildings"])]
        source_ids = [0]*(len(static)-len(CONTEXT_MESHES)) + list(range(1, len(source_names)))
        owners = np.repeat([owner for _, owner in pieces], [len(t) for t, _ in pieces])
        index = FirstHitIndex(triangles, owners, np.repeat(source_ids, [len(t) for t, _ in pieces]))
        water_index = WaterIndex(triangles, owners)
        slots = []
        for project, group in plots.items():
            cohort = f"{project}_{variant}"
            rows = payload["cohorts"][cohort] = {}
            check_ids = _case_ids(group)
            heights, unknown = Counter(), Counter()
            if evidence is not None:
                evidence[cohort] = {}
            for plot in group:
                for apt in plot["apartments"]:
                    eye = apt["balcony_world_3js"]
                    row, rays = nearshore_snapshot(eye, plot["ew_angle_deg"], coast, bounds, is_ocean, index,
                                                   records, source_names, trees, future)
                    rows[apt["id"]] = row
                    sources = Counter((s, h) for k, s, h in rays if k == row[5])
                    primary = min(sources, key=lambda key: (-sources[key], key))
                    inputs = (eye, plot["ew_angle_deg"], coast, bounds, is_ocean, water_index)
                    profile, vertical = water_profile(*inputs)
                    if not np.array_equal(profile[::8,0], [k for k,_,_ in rays]):
                        raise ValueError(f"{cohort}/{apt['id']}: dense classes disagree with original seven rays")
                    if sensitivity is not None and apt["id"] in check_ids:
                        finer, fv = water_profile(*inputs, offsets=np.arange(-24,24.5,.5))
                        sensitivity[f"{cohort}/{apt['id']}"] = _sensitivity(profile, vertical, finer, fv)
                    slots.append((eye, row, None if row[5] == NONE else primary[0], encode_kinds(profile), vertical))
                    heights.update(h for k, _, h in rays if k == CITY)
                    unknown.update(s for k, s, _ in rays if k == UNKNOWN)
                    if evidence is not None:
                        evidence[cohort][apt["id"]] = {"primary_source": primary, "rays": rays}
            audit = _audits(meta)[cohort]
            if (dict(heights) != audit["city_first_by_height_source"]
                    or any(unknown[k] != audit[k] for k in ("missing_coast", "outside_region", "not_mask_ocean"))):
                raise ValueError(f"{cohort}: city height sources or incomplete ray reasons disagree with audit")
        del index, water_index, inputs
        legacy, masks = _solstices(triangles, crest, np.array([slot[0] for slot in slots]), plots)
        del triangles
        for (_,row,source,water,vertical), values, times in zip(slots, legacy, masks, strict=True):
            row.extend([*values, source, sea_verdict(row[0],row[5]), water, vertical, *times])
    validate_shape(payload, _slot_ids(projects), future.plans, _audits(meta))
    return payload


def build_apartment_views(out=OUT, meta=None, mask_path=DEFAULT_MASK):
    """Stage 04, after both architectures, city, trees and approved-nearby have been delivered."""
    sensitivity = {}
    payload = replay_apartment_views(out, meta, mask_path, sensitivity=sensitivity)
    raw = (json.dumps(payload, separators=(",", ":"), allow_nan=False)+"\n").encode()
    size = len(gzip.compress(raw, compresslevel=6, mtime=0))
    if size > MAX_GZIP:
        raise ValueError(f"{ASSET} needs {size} gzip bytes; v2 budget is {MAX_GZIP}")
    (Path(out) / ASSET).write_bytes(raw)
    return {"asset": ASSET, "slots": sum(map(len, payload["cohorts"].values())), "gzip_bytes": size,
            "version": 2, "method": STUDY, "bearing_sensitivity": sensitivity}


def _unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key in apartment asset")
    return result


def refresh_delivered_study(out):
    """Targeted Stage 04: same build as the full stage, without touching unrelated geometry/assets."""
    meta = _read(out, "scene-metadata.json")
    info = meta["apartment_views"] = build_apartment_views(out, meta)
    (out / "scene-metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return info


def validate_apartment_views(out=OUT, meta=None, mask_path=DEFAULT_MASK, *, replay=True):
    """Stage 05: replay everything by default. Without WBM, replay=False still verifies every solstice."""
    try:
        out = Path(out)
        if meta is None:
            meta = _read(out, "scene-metadata.json")
        raw = (out / ASSET).read_bytes()
        data = json.loads(raw, object_pairs_hook=_unique_keys)
        size = len(gzip.compress(raw, compresslevel=6, mtime=0))
        if size > MAX_GZIP:
            raise ValueError("Apartment gzip budget exceeded")
        plans = [c["plan"] for c in _read(out, "approved-nearby.json")["statutory"]]
        projects = _projects(out)
        validate_shape(data, _slot_ids(projects), plans, _audits(meta))
        summary = {"asset": ASSET, "slots": sum(map(len, data["cohorts"].values())), "gzip_bytes": size,
                   "version": 2, "method": STUDY}
        info = meta.get("apartment_views", {})
        if not isinstance(info,dict) or any(info.get(k)!=v for k,v in summary.items()):
            raise ValueError("Apartment metadata disagrees with the delivered asset")
        validate_sensitivity(info.get("bearing_sensitivity"), projects, data["cohorts"])
        if replay:
            sensitivity = {}
            if (data != replay_apartment_views(out, meta, mask_path, sensitivity=sensitivity)
                    or info["bearing_sensitivity"] != sensitivity):
                raise ValueError("Apartment asset disagrees with the delivered geometry replay")
        else:
            static, _, crest = _static_geometry(out)
            for variant in VARIANTS:
                plots, buildings = variant_scene(projects, variant)
                slots = [(a["balcony_world_3js"], data["cohorts"][f"{p}_{variant}"][a["id"]])
                         for p, group in plots.items() for plot in group for a in plot["apartments"]]
                eyes, expected = zip(*slots)
                old, masks = _solstices(np.concatenate([t for t, _ in static + buildings]), crest, np.asarray(eyes), plots)
                if any(r[8:12]!=base or r[16:]!=list(full) for r,base,full in zip(expected,old,masks,strict=True)):
                    raise ValueError(f"Apartment {variant} solstices disagree with the delivered geometry replay")
    except (OSError, ValueError, TypeError, KeyError, IndexError) as exc:
        return [f"Invalid apartment views: {exc}"]
    return []


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--private-gba", action="store_true", help="operate only on the isolated private viewer")
    cli.add_argument("--validate", action="store_true", help="replay; never changes the asset")
    args = cli.parse_args()
    directory = PRIVATE_OUT if args.private_gba else OUT
    start = perf_counter()
    if args.validate:
        errors = validate_apartment_views(directory)
        if errors:
            raise SystemExit("; ".join(errors))
        print(f"Verified {directory / ASSET}")
    else:
        info = refresh_delivered_study(directory)
        print(f"Built {info['slots']} apartment profiles, {info['gzip_bytes']:,} gzip bytes.")
    print(f"{perf_counter()-start:.1f}s elapsed")
