from copy import deepcopy
from dataclasses import replace
import gzip
import json
import unittest

from shapely.affinity import translate
from shapely.geometry import box
from types import SimpleNamespace
from city_context import footprint
from city_mesh import build_city

from statutory_plan_sources import GEOMETRY, REVIEW, _parse
from statutory_towers import SOURCE, TowerParcel, apply_parcels, load_parcels


ORIGIN = {"E0": 198193, "N0": 739794}
PARCEL = TowerParcel("sample-plan", "101", "test", "residential", "standing_candidate",
                    box(198193, 739794, 198293, 739884), 70.7, 21, "fixture", 35, "0"*64, 1)


def building(key=1, p=None, **extra):
    p = box(10, 10, 35, 28) if p is None else p
    return {"id":key, "ring":list(p.exterior.coords), "height_m":9., "height_source":"class_prior",
            "current_osm":{"ref":f"w{key}", "version":1,"geometry_iou":1, "ordinary_compatible":True,"building":"yes"}, "btype":"yes", **extra}


class StatutoryTowerTests(unittest.TestCase):
    def test_main_building_only_no_height_overrides_or_shed_towers(self):
        for source in ("class_prior", "glo30_residual", "osm_height", "si5281_floors", "osm_levels", "overture_height"):
            with self.subTest(source=source):
                main = building(height_source=source)
                shed = building(2, box(60, 10, 69, 19))
                service = building(3, box(40, 20, 65, 40), btype="garage")
                apply_parcels([main, shed, service], ORIGIN, [replace(PARCEL, flat_light_roof=True)])
                self.assertEqual(main["height_m"], 70.7 if source in ("class_prior","glo30_residual") else 9)
                self.assertEqual(main["plan_rights"]["page"],35)
                self.assertEqual(main["plan_roof_finish"], "flat_light_aggregate")
                for b in (shed,service):
                    self.assertEqual(b["height_source"], "class_prior")
                    self.assertNotIn("plan_rights", b)

    def test_partial_overlap_duplicate_cells_and_empty_renewal_lots_do_not_make_towers(self):
        for parcel, b in [(replace(PARCEL,mode="future_only"),building()),
                          (replace(PARCEL,asl_m=91.12),building()),
                          (PARCEL,building(current_osm=None)),
                          (PARCEL,building(p=box(-4,1,30,20))),
                          (replace(PARCEL,use="employment"),building()),
                          (PARCEL,building(p=box(5,5,12,75)))]:
            with self.subTest(mode=parcel.mode,b=b["ring"]):
                apply_parcels([b], ORIGIN, [parcel])
                self.assertNotEqual(b["height_source"],SOURCE)
        b = building()
        self.assertEqual(apply_parcels([b],ORIGIN,[PARCEL,replace(PARCEL,plan="overlapping-amendment")])
                         ["decisions"], {"crosses_cells_or_amendment":1})
        self.assertFalse(apply_parcels([],ORIGIN,[PARCEL])["occupied"])

    def test_ambiguous_same_plot_principal_blocks_require_documented_multiplicity(self):
        blocks=[building(),building(2,box(50,20,75,38))]
        a=deepcopy(blocks)
        self.assertEqual(apply_parcels(a,ORIGIN,[PARCEL])["decisions"],{"competing_primary_footprints":2})
        apply_parcels(blocks,ORIGIN,[replace(PARCEL,max_buildings=2)])
        self.assertTrue(all(b["height_source"]==SOURCE for b in blocks))

    def test_legal_source_and_polygon_coverage_survive_tower_export(self):
        # A notched 70 m block loses its corner if the pre-existing low-rise 1.15 ratio is used.
        p=box(10,10,35,30).difference(box(30,23,37,32))
        b=building(p=p,**{k:v for k,v in footprint(1,p,"yes","","osm",9.,"class_prior").items() if k not in ("id","ring")})
        apply_parcels([b],ORIGIN,[PARCEL])
        model={"buildings":[b],"source":{},"roads":[],"green_areas":[],"dsm_rejections":{}}
        boxes,scene,stats=build_city(model,[],SimpleNamespace(existing=lambda x,n:14.))
        self.assertFalse(boxes)
        row,=scene.metadata["complex_buildings"]
        self.assertEqual((row["height_source"],row["xplan"],row["height_m"],row["core"]), (SOURCE,["sample-plan","101"],70.7,True))
        self.assertAlmostEqual(float(scene.bounds[1,1]),84.7,places=4)
        audit,=stats["tall_height_audit_at_least_35m"]
        self.assertEqual((audit["plan_rights"]["page"],audit["plan_rights"]["standing_osm"]), (35,["w1",1]))

    def test_street_wall_row_is_not_one_tower_per_cell_or_a_right_for_every_annex(self):
        cell=replace(PARCEL,profile="six_storey_block",height_m=22.7,floors=6)
        group=[building(),building(2,box(40,5,62,24)),building(3,box(70,8,84,19))]
        apply_parcels(group,ORIGIN,[cell])
        self.assertEqual([b["height_m"] for b in group],[22.7,22.7,9])

    def test_mismatched_print_mixed_building_and_civic_id_cannot_be_promoted(self):
        original, geo = json.loads(REVIEW.read_bytes()), gzip.decompress(GEOMETRY.read_bytes())
        for case, plan in (("edition", "355-0895417"), ("mixed", "355-0956623"), ("use", "355-0713404"),
                           ("filing", "355-0713404"), ("standing_special", "355-0713404"),
                           ("standing", "355-1276682"), ("objectid", "355-1276682"), ("plot", "355-1276682")):
            with self.subTest(case=case), self.assertRaises(ValueError):
                manifest = deepcopy(original)
                p = next(p for p in manifest["plans"] if p["plan"] == plan)
                if case == "objectid":
                    # A real public road and a real residential cell, under exactly the same editions.
                    ids = p["layer4_objectids"]
                    ids["101"], ids["201"] = ids["201"], ids["101"]
                elif case == "plot":
                    p["rmi_plot_ids"].remove("201")
                elif case == "standing":
                    p["rows"][0]["mode"] = "standing_candidate"
                elif case == "standing_special":
                    p["status"] = "current"
                    p["rows"][0]["mode"] = "standing_candidate"
                elif case == "filing":
                    p["preliminary_filing"]["point_itm"] = [198193, 739794]
                elif case == "use":
                    p["rows"][0]["max_floors"] = p["preliminary_filing"]["floors_above_ground"]
                else:
                    p["status"] = "future_only"
                    p["rows"][0].update(mode="future_only", max_floors=30, max_height_m=100)
                _parse(manifest, geo)

    def test_new_gauges_require_full_terrain_and_keep_distinct_height_datums_and_versions(self):
        from approved_nearby import OUT, _expected
        cells, _ = load_parcels()
        audited = {"355-"+n for n in ("0895417","1108448","1276682","0956623","0713404","0707208",
                                       "0916502","0912535","0869735","0236117","0615005","0833863")}
        future = [c for c in cells if c.plan in audited and c.mode == "future_only"]
        self.assertEqual({c.key for c in future}, {("355-1276682","201"), ("355-0916502","101"), ("355-0713404","2001")})
        self.assertFalse(any(c.plan in audited and c.mode == "standing_candidate" for c in cells))
        candidates = [dict(plan=c.plan, cell=c.cell, reason="redevelopment_or_unconfirmed_phase") for c in future]
        def export(parcels):
            d = _expected(OUT, parcels, candidates)
            return {r["plan"]: r for r in d["statutory"] if r["plan"] in audited}, d["withheld"]
        result, excluded = export(future)
        self.assertFalse(excluded)
        for c in future:
            r = result[c.plan]
            self.assertEqual((r["objectid"],r["pdf_sha256"],r["regulations_print"],r["drawing_print"]),
                             (c.objectid,c.pdf_sha256,c.edition,c.drawing_edition))
            self.assertEqual((r["rights_url"],r["height_m_above_designated_entrance"],r["floors_above_designated_entrance"]),
                             (f"{c.pdf_url}#page={c.page}",c.height_m,c.floors))
        self.assertEqual(result["355-1276682"]["max_asl_m"],174.5)
        self.assertNotIn("max_asl_m",result["355-0916502"])
        sheltered = result["355-0713404"]
        self.assertEqual((sheltered["geometry"], sheltered["display_scope"], sheltered["massing_profile"]),
                         ("land_use_cell", "perimeter_maximum_only", "recessed_tower_over_four_storey_base"))
        self.assertEqual((sheltered["floors_above_designated_entrance"], sheltered["height_m_above_designated_entrance"],
                          sheltered["max_asl_m"]), (22, 81.6, 109.95))
        # A perfectly valid official right still cannot be drawn across a terrain boundary.
        shifted = [replace(c,geometry=translate(c.geometry, xoff=10000)) if c.plan=="355-1276682" else c for c in future]
        result, excluded = export(shifted)
        self.assertEqual(set(result),{"355-0916502","355-0713404"})
        self.assertEqual(excluded,{"outside_terrain_or_datum":1})


if __name__ == "__main__":
    unittest.main()
