"""Audit actual shipped IDs without network. Opt-in NC build writes ONLY to ignored work/.

    python pipeline/gba_audit.py                   # public geometry-only audit
    python pipeline/gba_audit.py --noncommercial   # private, isolated ML comparison
"""
import argparse
import importlib
import json
import struct

import numpy as np

from building_truth import read_evidence
from statutory_towers import prepare_standing_city
from city_mesh import build_city, released_heights
from city_glb import export_city, load_city
from city_sightline_audit import audit_sightline_blockers
from gba_match import apply_gba, summarize_gba
from gba_sources import HERE, HEIGHTS, source, LOD1, ODBL

VALIDATION = HERE / "gba-evidence" / "validation-totals.json"


def experiment_totals(report):
    """Publish non-reconstructive evaluation statistics, never foreign feature tables or values."""
    return {"source_sha256": LOD1["sha256"], "geometry_sha256": ODBL["sha256"],
            "candidate_buildings": report["delivered"]["n"], "eligible_ml": report["delivered"]["decisions"]["adopted"],
            "research_distribution": report["height_distribution"]["after"],
            "reference_errors": report["cross_check"], "before_numeric_screen": report["cross_check_before_numeric_screen"],
            "atl08": report["atl08"]["counts"], "research_city_first": {
                k: c["city_first"] for k,c in report["sightlines"]["top_sightline_blockers_scope"]["cohorts"].items()}}


def complex_table(path):
    # EXT_meshopt_compression doesn't compress the GLB's scene extras. Read
    # actual shipped identities without depending on a renderer or mesh decoder.
    with path.open("rb") as f:
        magic, version, size, n, kind = struct.unpack("<4sIII4s", f.read(20))
        if magic != b"glTF" or version != 2 or size != path.stat().st_size or kind != b"JSON" or n > size-20:
            raise ValueError("Invalid GLB JSON chunk")
        d = json.loads(f.read(n))
    return d["scenes"][d.get("scene", 0)]["extras"]["complex_buildings"]


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def build_report(noncommercial=False):
    work = HERE / "work"
    pub = HERE.parent / "public" / "data"
    plan = read_json(work / "plan-cells-local.json")
    osm = read_json(work / "osm-context-local.json")
    terrain_type = importlib.import_module("04_build_buildings_and_apartments").TerrainSampler
    with np.load(work / "terrain-grids.npz") as grids:
        terrain = terrain_type(dict(grids))
    osm, truth, *_ = prepare_standing_city(osm,plan,read_evidence(),terrain.existing)
    run = apply_gba(osm, plan["crs"]["origin_itm"], truth, noncommercial=noncommercial)
    baseline_boxes = read_json(pub / "osm-buildings.json")
    baseline_complex = complex_table(pub / "osm-complex.glb")
    if not noncommercial:
        return summarize_gba(run, baseline_boxes, baseline_complex)

    out = HEIGHTS.parent
    (out / "NOTICE.txt").write_text(
        "Private noncommercial research. Do not publish as a cleared combined database, mesh or web build.\n"
        "Filtered, joined and rendered GlobalBuildingAtlas modeled heights; geometry also uses ODbL data.\n"
        "This is not a survey. Files here are not MIT. Source cards / rights / study:\n"
        + "\n".join(f"{source(s)['citation']}: {source(s)['license_card']}\n"
                    f"{s['license']}: {s['license_url']}\n{source(s)['doi']}" for s in [ODBL, LOD1])
        + "\n© OpenStreetMap contributors (https://www.openstreetmap.org/copyright); Microsoft Global ML "
          "Building Footprints (https://github.com/microsoft/GlobalMLBuildingFootprints); "
          "Overture Maps Foundation (https://docs.overturemaps.org/attribution/#buildings).\n"
          "NASA ATL08: https://doi.org/10.5067/ATLAS/ATL08.007; full citation in summary.json.\n",
        encoding="utf-8")
    boxes, scene, _ = build_city(osm, plan["blueline_local"], terrain)
    write_json(out / "osm-buildings.json", boxes)
    export_city(scene, out / "osm-complex.glb")
    boxes = read_json(out / "osm-buildings.json")
    complex_features = complex_table(out / "osm-complex.glb")
    report = summarize_gba(run, boxes, complex_features)
    old = {b["osm_id"]: (b["height_source"], b.get("h", b.get("height_m")))
           for b in [*baseline_boxes, *baseline_complex]}
    if len(old) != len(baseline_boxes)+len(baseline_complex):
        raise ValueError("Duplicate building identity in shipped baseline")
    after = {b["osm_id"] for b in [*boxes, *complex_features]}
    joint = old.keys() & after
    different = [k for k in joint if old[k][0] != run.rows[k]["before_source"]
                 or abs(old[k][1]-run.rows[k]["before_m"]) > .011]
    report["baseline_check"] = dict(shipped_before=len(old), emitted_private_after=len(after), shared=len(joint),
                                    before_only=len(old.keys()-after), after_only=len(after-old.keys()),
                                    differing_baseline_height_or_source=len(different),
                                    same_cohort_and_baseline=old.keys() == after and not different)
    if not report["baseline_check"]["same_cohort_and_baseline"]:
        raise ValueError("Private candidate heights cannot be compared to a different public cohort")
    report["height_distribution"] = released_heights(boxes,scene,{k:v[1] for k,v in old.items()})
    meta = read_json(pub / "scene-metadata.json")
    projects = {pid:read_json(pub / f"project{pid}-architecture.json") for pid in ("1960","1961")}
    report["sightlines"] = audit_sightline_blockers(pub,meta["terrain"],meta["site"]["crs"],projects,boxes,
                                                    load_city(out / "osm-complex.glb"),HERE / "raw" / "water-mask.tif")
    write_json(out / "summary.json", report)
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--noncommercial", action="store_true")
    cli.add_argument("--refresh-validation-totals", action="store_true", help="refresh only the aggregate research metrics used by Stage 04")
    args = cli.parse_args()
    if args.refresh_validation_totals and not args.noncommercial:
        cli.error("opt in to the noncommercial research inputs first")
    report = build_report(args.noncommercial)
    if args.refresh_validation_totals:
        write_json(VALIDATION,experiment_totals(report))
    print(json.dumps({k: report[k] for k in ("before_scene_filter", "delivered", "atlas_polygon_decisions")}, indent=2))
    for key in ("cross_check", "baseline_check"):
        if key in report:
            print(key, json.dumps(report[key], indent=2))
    print("ATL08:", report["atl08"]["counts"], "distinct tall:", report["atl08"]["distinct_rendered_at_least_35m"])
