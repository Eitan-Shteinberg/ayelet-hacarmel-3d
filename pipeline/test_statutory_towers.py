from copy import deepcopy
from dataclasses import replace
import unittest

from shapely.geometry import box
from types import SimpleNamespace
from city_context import footprint
from city_mesh import build_city

from statutory_towers import SOURCE, TowerParcel, apply_parcels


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


if __name__ == "__main__":
    unittest.main()
