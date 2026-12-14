from collections import Counter
from copy import deepcopy
import hashlib
import json
import gzip
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import numpy as np
import trimesh

from apartment_sun import SAMPLES, SolarIndex, pergola_beams, pergola_triangles, solar_angles, sunlight
from apartment_views import (CITY, FIELDS, LAND, NONE, OUT, PROJECT, ROOT, UNKNOWN, FuturePerimeters, TreeCrowns,
                             _validate_row, nearshore_snapshot, primary_kind, validate_apartment_views, validate_shape)
from city_glb import load_city
from apartment_water import BANDS, BEARINGS, PROFILE, WaterIndex, sampled_vertical, span, water_profile
from city_sightline_audit import FirstHitIndex, PLANNED, TERRAIN, _cohort, static_scene, variant_scene


def wall(x, z0, z1, height=10):
    a, b, c, d = (x, 0, z0), (x, height, z0), (x, height, z1), (x, 0, z1)
    return [[a, b, c], [a, c, d]]


def ring(x, z0, z1):
    return [[x, 0, z0], [x, 0, z1], [x-1, 0, z1], [x-1, 0, z0]]


def cell(plan, outline, height=10, **kwargs):
    return {"geometry": "land_use_cell", "plan": plan, "outline_xyz": outline,
            "height_m_above_designated_entrance": height, **kwargs}


class DeckSeaTests(unittest.TestCase):
    def test_vertical_band_breaks_at_an_occluder_between_the_three_named_targets(self):
        eye = np.array([0.,10,0])
        face = np.asarray(wall(-100, -1, 1, .5))+[0,6.5,0]
        coast = np.array([[-100,-200],[-100,200]])
        inputs = (eye, 0, coast, [-1000,-1000,1000,1000])
        index = WaterIndex(face,[PLANNED]*len(face))
        kinds, v = water_profile(*inputs,lambda x,n: True,index,np.array([0]))
        scalar = FirstHitIndex(face,[PLANNED]*len(face))
        expected = [NONE if scalar.nearest(eye,[-100-d,.05,0]) is None else PROJECT for d in PROFILE]
        self.assertEqual(kinds.tolist(), [expected])
        np.testing.assert_array_equal(kinds[0,BANDS], [NONE]*3)
        self.assertIn(PROJECT, expected)
        # Both ends are clear. A floating beam in the middle makes their full angular separation wrong.
        dips = np.degrees(np.arctan2(-9.95, 100+PROFILE))
        mdeg, bearing, lo, hi = v
        self.assertEqual(bearing, 0)
        self.assertTrue(all(k==NONE for k in expected[lo:hi+1]))
        self.assertEqual(mdeg, round(1000*(dips[hi]-dips[lo])))
        self.assertLess(mdeg, 1000*(dips[-1]-dips[0]))
        isolated = np.array([[NONE, PROJECT, NONE]])
        self.assertEqual(sampled_vertical(isolated, np.array([[0,1,2]])), [0,None,None,None])
        self.assertEqual(span(isolated[0],1),0)
        intermediate, missing = water_profile(*inputs,lambda x,n: x!=-330,index,np.array([0]))
        self.assertIsNone(missing)
        self.assertEqual(intermediate[0,17], UNKNOWN)
        np.testing.assert_array_equal(intermediate[0,BANDS],[NONE]*3)

    def test_dense_bounds_missing_coast_and_invalid_water_are_unknown_not_open(self):
        eye = np.array([0.,10,0])
        coast = np.array([[-100.,-1],[-100.,1]])
        idx = WaterIndex(wall(200,-1,1),[PLANNED]*2)
        kinds,v = water_profile(eye,0,coast,[-300,-1000,1000,1000],lambda x,n:x>-200,idx)
        self.assertIsNone(v)
        self.assertTrue(np.all(kinds[0,:] == UNKNOWN))
        self.assertEqual(kinds[24,BANDS].tolist(),[NONE, UNKNOWN, UNKNOWN])
        self.assertIsNone(span(kinds[:,0],1))

    def test_dense_rays_match_scalar_for_source_priority_and_beyond_endpoint(self):
        eye = np.array([0.,10,0])
        tris = [*wall(-150,-30,30), *wall(-120,-3,3), *wall(-120,-3,3), *wall(-250,-200,200)]
        owners = np.repeat([4,TERRAIN,PLANNED,PLANNED],2)
        fast, scalar = WaterIndex(tris,owners), FirstHitIndex(tris,owners)
        a = np.radians(BEARINGS); f = np.column_stack([-np.cos(a),np.zeros_like(a),np.sin(a)])
        ranges = np.tile([105.,135.,155.,240.,340.],(len(a),1))
        got = fast.cast(eye,f,ranges)
        for r,direction in enumerate(f):
            for j,dist in enumerate(ranges[r]):
                t = eye+direction*dist; t[1]=.05
                first = scalar.nearest(eye,t)
                self.assertEqual(got[r,j],{None:NONE,TERRAIN:LAND,PLANNED:PROJECT}.get(first,CITY))

    def test_same_fan_as_first_hit_audit_counts_future_and_foliage_on_misses_only(self):
        index = FirstHitIndex([*wall(-10, .8, 20), *wall(-5, -10, -1.7)], [0, 0, PLANNED, PLANNED], [0, 0, 1, 1])
        eye = [0, 5, 0]
        coast, bounds = np.array([[-100, -100], [-100, 100]]), [-200, -200, 200, 200]
        ocean = lambda x, n: True
        records = [{"osm_id": "relation/123", "height_source": "osm_height"}]
        future = FuturePerimeters({"statutory": [cell("B", ring(-30, -20, 20)), cell("A", ring(-20, -20, 20)),
                                                cell("B", ring(-25, -20, 20))],
                                   "stage_a": [{"plan": "not-a-plan", "point_xyz": [-2, 5, 0]}]})
        trees = TreeCrowns([[-4, 0, 0, 12, 10, 1]])
        row, rays = nearshore_snapshot(eye, 0, coast, bounds, ocean, index, records, ["city", "walls"], trees, future)
        counts = _cohort(index, [{"ew_angle_deg": 0, "apartments": [{"balcony_world_3js": eye}]}], coast, bounds,
                         ocean, records, Counter(), Counter())
        self.assertEqual(row[:4], [counts[k] for k in ("no_modeled_hit", "city_first", "terrain_first", "planned_first")])
        self.assertEqual(row, [3, 3, 0, 1, 3, CITY, 3, [0, 1]])
        self.assertIn((CITY, "relation/123", "osm_height"), rays)
        self.assertIn((PROJECT, "walls", None), rays)
        self.assertEqual(future.plans, ["A", "B"])

    def test_incomplete_even_with_known_hits_and_stable_ties(self):
        eye = [0, 5, 0]
        coast, bounds = np.array([[-100, -25], [-100, 25]]), [-200, -200, 200, 200]
        index = FirstHitIndex(wall(-10, -20, 20), [PLANNED]*2, [0]*2)
        row, rays = nearshore_snapshot(eye, 0, coast, bounds, lambda x, n: n <= 0, index, [], ["planned"],
                                       TreeCrowns([]), FuturePerimeters({"statutory": []}))
        self.assertEqual(row, [0, 0, 0, 2, 0, UNKNOWN, 0, []])
        self.assertEqual(Counter(s for k, s, _ in rays if k == UNKNOWN), {"missing_coast": 4, "not_mask_ocean": 1})
        self.assertEqual([primary_kind(c) for c in ([7, 0, 0, 0], [5, 1, 0, 1], [1, 2, 2, 2], [0, 0, 0, 0])],
                         [NONE, PROJECT, LAND, UNKNOWN])

    def test_ellipsoid_species_and_closed_segment(self):
        eye, target = [0, 2, 0], [-10, 2, 0]
        self.assertFalse(TreeCrowns([[-5, 0, 0, 2, 10, 0]]).crosses(eye, target))
        self.assertTrue(TreeCrowns([[-5, 0, 0, 2, 10, 1]]).crosses(eye, target))
        self.assertFalse(TreeCrowns([[-5, 0, 0, 2, 10, 2]]).crosses(eye, target))
        self.assertFalse(TreeCrowns([[-13, 0, 0, 2, 10, 1]]).crosses(eye, target))

    def test_all_rings_original_clipped_sides_open_top_and_endpoint_margins(self):
        slope = [[-2, 0, -1], [-2, 2, 1], [-3, 2, 1], [-3, 0, -1]]
        future = FuturePerimeters({"statutory": [
            cell("A", slope, 5, max_asl_m=6),
            cell("B", ring(-2, 8, 12), None, max_asl_m=7, other_rings_xyz=[ring(-2, -1, 1)]),
            cell("C", ring(-2, -1, 1), .2)]})
        cast = lambda y, end=-2.5: future.crossings([0, y, 0], [end, y, 0])
        self.assertEqual(cast(5.49), [0, 1])
        self.assertEqual(cast(5.51), [1])
        self.assertEqual(cast(1.39), [1])  # interpolated A base = 1.4; C has zero-height sides
        self.assertEqual(cast(7.01), [])
        self.assertEqual(cast(5, -2.005), [])
        self.assertEqual(future.crossings([-2.5, 12, 0], [-2.5, 0, 0]), [])  # no fictitious lid

    def test_tree_and_future_annotations_match_actual_live_typescript(self):
        fixture = {"eye": [0, 5, 0], "coast": [[-100, -90], [-100, 90]], "angle": 8,
                   "trees": [[-12, 0, 2, 2, 6, 0], [-29, 0, -4, 3, 12, 2]],
                   "cells": [cell("left", ring(-25, -40, -2)), cell("left", ring(-24, -30, -1)),
                             cell("right", ring(-20, 30, 35), None, max_asl_m=6,
                                  other_rings_xyz=[ring(-18, 2, 11)])]}
        js = """
        const fs=require('node:fs'), {buildSync}=require('esbuild');
        const code=buildSync({entryPoints:['src/lib/sightline.ts'],platform:'node',format:'cjs',bundle:true,
                              packages:'external',write:false}).outputFiles[0].text;
        const m={exports:{}};new Function('require','module','exports',code)(require,m,m.exports);
        const f=JSON.parse(fs.readFileSync(0,'utf8'));
        const {result}=m.exports.analyzeSightline({id:'test',balcony_world_3js:f.eye},f.coast,new Map(),
                                                  [],f.angle,f.trees,f.cells);
        console.log(JSON.stringify([result.treesInClearRays,result.futureRisk.crossingClearRays,result.futureRisk.plans]));
        """
        actual = json.loads(subprocess.check_output(["node", "-e", js], cwd=ROOT, input=json.dumps(fixture).encode()))
        future = FuturePerimeters({"statutory": fixture["cells"]})
        index = FirstHitIndex(wall(20, -1, 1), [PLANNED]*2, [0]*2)
        row, _ = nearshore_snapshot(fixture["eye"], fixture["angle"], np.array(fixture["coast"]),
                                    [-200, -200, 200, 200], lambda x, n: True, index, [], ["unused"],
                                    TreeCrowns(fixture["trees"]), future)
        self.assertEqual(row[0], 7)
        self.assertTrue(0 < row[4] < row[0] and 0 < row[6] < row[0])
        self.assertEqual([row[4], row[6], [future.plans[i] for i in row[7]]], actual)


class DeckSunTests(unittest.TestCase):
    def test_seven_beams_match_the_typescript_renderer_helper(self):
        p = json.loads((OUT/"project1961-architecture.json").read_bytes())
        v = next(v for plot in p["plots"] for b in plot["buildings"] for v in b["volumes"] if v.get("has_pergola"))
        fixtures = [v, {**v,"has_pergola": False}, {**v,"balcony_u1":v["balcony_u0"]+.4},
                    {k:a for k,a in v.items() if k!="y1"}]
        js = """
        const {buildSync}=require('esbuild'),fs=require('fs');
        const code=buildSync({entryPoints:['src/lib/pergola.ts'],platform:'node',format:'cjs',bundle:true,
                              write:false}).outputFiles[0].text;
        const m={exports:{}};new Function('module','exports',code)(m,m.exports);
        console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(m.exports.pergolaBeams)));
        """
        expected = json.loads(subprocess.check_output(["node","-e",js],cwd=ROOT,input=json.dumps(fixtures).encode()))
        self.assertEqual([len(g) for g in expected],[7,0,0,7])
        for vol,boxes in zip(fixtures,expected):
            np.testing.assert_allclose(pergola_beams(vol),boxes)

    def test_solstice_ephemeris_against_installed_js_suncalc_at_every_local_quarter(self):
        # Read the viewer's actual site, but resolve both local offsets independently via IANA/Intl.
        js = r"""
        const {buildSync}=require('esbuild'), SunCalc = require('suncalc');
        const code=buildSync({entryPoints:['src/lib/solar.ts'],platform:'node',format:'cjs',bundle:true,
                              packages:'external',write:false}).outputFiles[0].text;
        const m={exports:{}};new Function('require','module','exports',code)(require,m,m.exports);
        const {solarAngles,SITE_LAT,SITE_LON}=m.exports;
        const zone = new Intl.DateTimeFormat('en', {timeZone:'Asia/Jerusalem',timeZoneName:'shortOffset'});
        const result = [5,11].map(month => Array.from({length:96}, (_,q) => {
          const clock = Date.UTC(2026,month,21,0,q*15);
          const gmt = zone.formatToParts(clock).find(p=>p.type==='timeZoneName').value;
          const instant = new Date(clock-Number(gmt.slice(3))*3600000);
          const {altitude,azimuth} = SunCalc.getPosition(instant,SITE_LAT,SITE_LON);
          const displayed=solarAngles(month===5?'summer':'winter',q/4);
          return [altitude*180/Math.PI,(azimuth*180/Math.PI+540)%360,displayed.altitudeDeg,displayed.azimuthCompassDeg];
        }));
        console.log(JSON.stringify(result));
        """
        oracle = json.loads(subprocess.check_output(["node", "-e", js], cwd=ROOT))
        for season, day in zip(("summer", "winter"), oracle):
            eligible = {q for q, _, _ in SAMPLES[season]}
            for q, (a, b, app_alt, app_az) in enumerate(day):
                altitude, azimuth = solar_angles(season, q)
                self.assertLessEqual(abs(altitude-app_alt), .2)
                self.assertLessEqual(abs((azimuth-app_az+180) % 360-180), .2)
                self.assertLessEqual(abs(altitude-a), .2)
                self.assertLessEqual(abs((azimuth-b+180) % 360-180), .2)
                self.assertEqual(q in eligible, a > .5)
                if q in eligible:
                    _, d, bit = next(v for v in SAMPLES[season] if v[0] == q)
                    ar, br = np.radians([a, b])
                    np.testing.assert_allclose(d, [np.cos(ar)*np.sin(br), np.sin(ar), -np.cos(ar)*np.cos(br)], atol=.0035)
                    self.assertEqual(bit, 1 << ((q-24)//2) if 24 <= q < 80 and q % 2 == 0 else 0)

    def test_packet_sunlight_matches_scalar_first_hits_including_remote_and_slender_obstacles(self):
        rng = np.random.default_rng(7)
        tris = np.concatenate([rng.normal(size=(149, 3, 3))*3, wall(3200, -500, 500, 200),
                               [[[0, 0, -100], [0, 0, 100], [0, 5, -100]]]])
        index = SolarIndex(tris)
        scalar = FirstHitIndex(tris, np.zeros(len(tris), dtype=int))
        eyes = np.concatenate([rng.normal(size=(66, 3))*3, [[2, 1, 0], [2, 201, 0]]])
        for vec in [[1, 0, 0], [-1, 0, 0], [1, .01, .1], [.7, .56, -.6], [-.2, .9, .4]]:
            d = vec/np.linalg.norm(vec)
            expected = [scalar.nearest(eye, eye+d*10000) is not None for eye in eyes]
            np.testing.assert_array_equal(index.blocked(eyes, d), expected)

    def test_counts_whole_day_but_mask_samples_only_instants(self):
        index = SolarIndex(wall(-2, -5, 5))
        toward, away = np.array([-1., 0, 0]), np.array([1., 0, 0])
        samples = [(23, away, 0), (24, toward, 1), (25, away, 0), (26, away, 2), (80, away, 0)]
        count, mask = sunlight(index, [[0, 3, 0], [0, 3, 8]], samples)
        self.assertEqual(count.tolist(), [4, 5])
        self.assertEqual(mask.tolist(), [2, 3])
        zero, dark = sunlight(index, [[0, 3, 0]], [(24, toward, 1)])
        self.assertEqual((zero[0], dark[0]), (0, 0))


class DeckAssetTests(unittest.TestCase):
    def test_public_original_fields_and_independent_review_fixtures(self):
        cohorts = json.loads((OUT / "apartment-views.json").read_bytes())["cohorts"]
        # Canonical digest of the 13 original measurement/evidence columns in the release before v2.
        legacy = {k:{apt:row[:13] for apt,row in slots.items()} for k,slots in cohorts.items()}
        digest = hashlib.sha256(json.dumps(legacy,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        self.assertEqual(digest,"44221dc6ce24e55f94889970149a9104486fe12cebeb2eee7a08770478d73d7b")
        counts = lambda row:[row[14][j:j+49:8].count("0") for j in (0,49,98)]
        for cohort,exp in (("1961_alternate",[42,105,105]),("1960_alternate",[107,181,181])):
            got = np.sum(np.array([counts(row) for row in cohorts[cohort].values()])>0,axis=0)
            self.assertEqual(got.tolist(),exp)
        n,s = [cohorts["1961_alternate"][f"sh-p16-f06-{wing}"] for wing in ("n","s")]
        self.assertEqual([counts(n),counts(s)],[[0,6,6],[1,5,5]])
        self.assertEqual([int(h,16).bit_count()/4 for h in n[16:]], [6.5,4.5,5.75,4.0])
        self.assertEqual(sum(r[16]!=r[18] for k,rs in cohorts.items() if k.endswith("_alternate") for r in rs.values()),240)

    def test_shipped_slots_reconcile_to_all_cohorts(self):
        self.assertEqual(validate_apartment_views(OUT, replay=False), [])
        cohorts = json.loads((OUT / "apartment-views.json").read_bytes())["cohorts"]
        self.assertEqual(sum(map(len, cohorts.values())), 547)

    def test_without_water_mask_still_replays_plausible_all_shaded_row(self):
        path = OUT / "apartment-views.json"
        data = json.loads(path.read_bytes())
        row = next(r for r in data["cohorts"]["1960_base"].values() if r[8] or r[9])
        row[8:12] = [0, 0, 0, 0]  # a valid shape, but false for this deck
        row[16:] = ["0"*24]*4
        raw = json.dumps(data, separators=(",", ":")).encode()
        meta = json.loads((OUT / "scene-metadata.json").read_bytes())
        meta["apartment_views"]["gzip_bytes"] = len(gzip.compress(raw, compresslevel=6))
        read_bytes = Path.read_bytes
        with patch.object(Path, "read_bytes", lambda p: raw if p == path else read_bytes(p)):
            errors = validate_apartment_views(OUT, meta, replay=False)
        self.assertTrue(any("solstices disagree" in error for error in errors), errors)

    def test_same_id_can_have_different_outcomes_in_two_cohorts(self):
        slots = {"1960_base": {"a"}, "1960_alternate": {"a"}}
        audits = {}
        cohorts = {}
        for k, clear in zip(slots, (7, 0)):
            audits[k] = dict(slots=1, rays=7, incomplete_fans=0, no_modeled_hit=clear, city_first=7-clear,
                             terrain_first=0, planned_first=0, missing_coast=0, outside_region=0, not_mask_ocean=0)
            cohorts[k] = {"a": [clear, 7-clear, 0, 0, 0, NONE if clear else CITY, 0, [], 0, 0, 0, 0,
                                 None if clear else "relation/123", "clear" if clear else "blocked",
                                 ("0" if clear else "1")*147, [100,24,0,44] if clear else [0,None,None,None],
                                 *(["0"*24]*4)]}
        data = {"v": 2, "fields": FIELDS, "plans": [], "cohorts": cohorts}
        validate_shape(data, slots, [], audits)
        cohorts["1960_alternate"] = cohorts["1960_base"]
        with self.assertRaisesRegex(ValueError, "reconcile"):
            validate_shape(data, slots, [], audits)

    def test_actual_deck_solstices_against_scalar_full_scene_first_hit_in_each_cohort(self):
        read = lambda name: json.loads((OUT / name).read_bytes())
        rows = read("apartment-views.json")["cohorts"]
        projects = {p: read(f"project{p}-architecture.json") for p in ("1960", "1961")}
        static, _ = static_scene(OUT, read("osm-buildings.json"), load_city(OUT / "osm-complex.glb"))
        crest = trimesh.load(OUT / "terrain-carmel-crest.glb", force="mesh", process=False).triangles
        for variant in ("base", "alternate"):
            groups, buildings = variant_scene(projects, variant)
            triangles = np.concatenate([crest, *(t for t, _ in static + buildings)])
            index = FirstHitIndex(triangles, np.zeros(len(triangles), dtype=int))
            beams = pergola_triangles(groups)
            beam_index = FirstHitIndex(beams, np.zeros(len(beams), dtype=int))
            for p, plots in groups.items():
                apt = plots[0]["apartments"][-1]
                eye = np.asarray(apt["balcony_world_3js"])
                # Beyond every actual mesh (including a distant sliver of crest), not a fixed radius.
                length = np.linalg.norm(np.max(np.abs(triangles-eye), axis=(0, 1)))+1
                values = []
                row = rows[f"{p}_{variant}"][apt["id"]]
                for i,samples in enumerate(SAMPLES.values()):
                    hits = []
                    baseline, with_beams = 0, 0
                    for q,d,bit in samples:
                        lit = index.nearest(eye, eye+d*length) is None
                        hits.append((lit, bit))
                        if lit:
                            baseline |= 1<<q
                            if beam_index.nearest(eye,eye+d*length) is None:
                                with_beams |= 1<<q
                    self.assertEqual([int(row[j+i],16) for j in (16,18)], [baseline,with_beams])
                    values.append((sum(lit for lit, _ in hits), sum(bit for lit, bit in hits if lit)))
                self.assertEqual(rows[f"{p}_{variant}"][apt["id"]][8:12],
                                 [values[0][0], values[1][0], values[0][1], values[1][1]])

    def test_zero_sun_is_valid_but_missing_oversized_or_impossible_samples_are_not(self):
        row = [7, 0, 0, 0, 1, NONE, 2, [0, 1], 0, 0, 0, 0, None, "clear", "0"*147,
               [100,24,0,44], *(["0"*24]*4)]
        _validate_row(row, 2)
        for field, value in [(4, 8), (5, UNKNOWN), (6, 8), (7, []), (7, [1, 0]), (7, [0, 0]),
                             (7, [1, 2]), (8, None), (9, 40), (10, 1), (10, 1 << 28), (11, 1),
                             (12, "invented obstruction"), (13, "partial"), (14, "1"*147), (14, "0"*146+"4"),
                             (15, [1,24,2,2]), (16, "f"*24), (18, "1"*24)]:
            bad = deepcopy(row)
            bad[field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                _validate_row(bad, 2)


if __name__ == "__main__":
    unittest.main()
