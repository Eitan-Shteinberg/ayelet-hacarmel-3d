from copy import deepcopy
from types import SimpleNamespace
import unittest

from shapely.geometry import Polygon, box

from building_truth import FINAL, apply_building_truth, permit_fields, read_evidence, reconcile_rendered, validate_building_truth
from city_context import footprint, nonstanding
from city_mesh import build_city, roof_treatment


ORIGIN = {"E0": 0, "N0": 0}


def example():
    polygons = [box(0, 0, 10, 20), box(40, 0, 60, 20).difference(box(40, 9, 51, 21))]
    city = {"source": {}, "roads": [], "green_areas": [], "dsm_rejections": {}, "buildings": []}
    ev = {"acquired_utc": "test", "source_url": "registry", "records": [], "plan": {},
          "osm": {"exclusions": [], "standing_refs": ["w1"], "checked_footprints": []},
          "address_check": {"layer": "addresses", "matches": []}}
    for n, p in enumerate(polygons, 1):
        osm = n == 1
        b = footprint(1 if osm else "overture/2", p, "yes", "", "osm" if osm else "overture", 9, "class_prior")
        if osm:
            b["osm_ref"] = "w1"
            ev["osm"]["checked_footprints"].append({"ref": "w1", "tags": {"addr:housenumber": "1", "addr:street": "A"},
                                                   "ring_itm": list(p.exterior.coords)})
        else:
            ev["address_check"]["matches"].append({"building_id": n, "street": "A", "number": n,
                                                   "point_itm": [55, 10], "objectid": 123})
        city["buildings"].append(b)
        ev["records"].append({"project_id": 1, "building_id": n, "floors_above_ground": 8,
                              "building_area": p.area * 8, "certification_status": FINAL, "certificate_date": "01/01/2020",
                              "project_halted": "הבדיקה בוצעה", "designation_count": 1, "X": 5 if osm else 55, "Y": 10,
                              "building_street": "A", "building_address_number": str(n)})
    return city, ev


class BuildingTruthTests(unittest.TestCase):
    def test_completed_join_survives_both_asset_representations_and_only_once(self):
        city, ev = example()
        ev["records"].append({**ev["records"][0], "building_id": 3, "certification_status": "שלב מקדמי"})
        audit = apply_building_truth(city, ORIGIN, ev)
        boxes, scene, _ = build_city(city, [], SimpleNamespace(existing=lambda x, y: 0))
        audit = reconcile_rendered(audit, boxes, scene)
        self.assertEqual([(b["si5281_building_id"], b["height_source"], b["h"]) for b in boxes],
                         [(1, "si5281_floors", 24.8)])
        rows = scene.metadata["complex_buildings"]
        self.assertEqual([(b["si5281_building_id"], b["height_m"]) for b in rows], [(2, 24.8)])
        self.assertEqual([r["decision"] for r in audit["completed"]], ["fitted_floors"] * 2)
        self.assertEqual(audit["stage_counts"]["שלב מקדמי"], 1)
        self.assertEqual(reconcile_rendered(audit, [], scene)["completed"][0]["decision"], "not_rendered")

    def test_metric_height_is_not_a_floor_estimate_and_floor_disagreement_is_retained(self):
        for tags, source, height, verdict in [
            ({"height": "31", "building:levels": "8"}, "osm_height", 31, "direct_height_retained"),
            ({"building:levels": "7"}, "osm_levels", 21.7, "mapped_floors_conflict"),
            ({"building:levels": "8"}, "si5281_floors", 24.8, "corroborated_floors"),
        ]:
            city, ev = example()
            ev["osm"]["checked_footprints"][0]["tags"].update(tags)
            a = apply_building_truth(city, ORIGIN, ev)["completed"][0]
            self.assertEqual((city["buildings"][0]["height_source"], a["decision"]), (source, verdict))
            self.assertAlmostEqual(city["buildings"][0]["height_m"], height)
            self.assertEqual(a["mapped_levels"], tags["building:levels"])
        city, ev = example()
        city["buildings"][1].update(height_source="overture_height", height_m=27, overture_id="2")
        a = apply_building_truth(city, ORIGIN, ev)["completed"][1]
        self.assertEqual((a["decision"], a["height_minus_estimate_m"]), ("direct_height_retained", 2.2))

    def test_proximity_alone_cannot_join_addresses_and_changed_shapes_or_duplicate_identities(self):
        for kind, reason in [("number", "no_exact_address"), ("shape", "current_footprint_not_verified"),
                             ("area", "floor_area_inconsistent"), ("duplicate", "duplicate_identity"),
                             ("gap", "outside_footprint_tolerance"), ("overlap", "ambiguous_footprint"),
                             ("no_cert", "incomplete_or_multi_designation")]:
            city, ev = example()
            r = ev["records"][0]
            if kind == "number":
                r["building_address_number"] = "99"
            elif kind == "shape":
                ev["osm"]["checked_footprints"][0]["ring_itm"] = list(box(0, 0, 20, 20).exterior.coords)
            elif kind == "area":
                r["building_area"] /= 4
            elif kind == "duplicate":
                ev["records"].append({**r, "building_id": 99})
            elif kind == "gap":
                r["X"] = -3
            elif kind == "overlap":
                city["buildings"].append(deepcopy(city["buildings"][0]))
            else:
                r["certificate_date"] = ""
            with self.subTest(kind=kind):
                self.assertEqual(apply_building_truth(city, ORIGIN, ev)["completed"][0]["decision"], reason)
                self.assertNotIn("si5281_building_id", city["buildings"][0])

    def test_construction_and_ruins_cannot_return_as_overture_mass(self):
        for t in ({"building": "yes;construction"}, {"building": "apartments", "construction": "residential"},
                  {"building": "yes", "landuse": "residential;construction"}, {"ruins:building": "house"}):
            self.assertTrue(nonstanding(t))
        self.assertFalse(nonstanding({"building": "yes", "construction": "no", "building:condition": "poor"}))
        city, ev = example()
        ev["osm"]["exclusions"] = [{"ref": "w90", "reason": "construction_area",
                                     "ring_itm": list(box(35, -3, 70, 30).exterior.coords)}]
        audit = apply_building_truth(city, ORIGIN, ev)
        self.assertEqual([b["id"] for b in city["buildings"]], [1])
        self.assertEqual(audit["osm"]["withheld"], {"construction_area": 1})
        self.assertEqual(roof_treatment({"roof_shape": "dome"}, 250, 2, True), ("flat", True, False))

    def test_pinned_public_evidence_and_dated_registry_are_reconcilable_offline(self):
        e = read_evidence()
        # Derive test footprints from the actual pinned OSM geometry, not from claimed matches.
        city = {"buildings": []}
        for f in e["osm"]["checked_footprints"]:
            p = Polygon(f["ring_itm"], f.get("holes_itm"))
            b = footprint(f["ref"], p, "yes", "", "osm", 9, "class_prior")
            city["buildings"].append(dict(b, osm_ref=f["ref"]))
        audit = apply_building_truth(city, ORIGIN, e)
        verdicts = {r["building_id"]: r for r in audit["completed"]}
        fitted = {bid: v["osm_id"] for bid, v in verdicts.items() if v["decision"] == "corroborated_floors"}
        self.assertEqual(fitted, {1191: "w744303065", 1192: "w744303046"})
        self.assertEqual({r["decision"] for bid, r in verdicts.items() if bid not in fitted},
                         {"no_exact_address", "outside_footprint_tolerance"})
        permits = [permit_fields(e, pid) for pid in (5745, 8391)]
        self.assertEqual((permits[0]["updated"], permits[0]["building_updated"], permits[0]["designation_updated"]),
                         ("16/02/2025", "24/03/2025", "16/02/2026"))
        self.assertEqual((permits[0]["certificate_date"], permits[0]["reported_units"], permits[0]["filing_stage"]),
                         ("01/12/2024", 190, "שלב מקדמי"))
        rendered = [{**b, "osm_id": b["id"]} for b in city["buildings"]]
        self.assertFalse(validate_building_truth({"building_truth": audit}, rendered, permits, e))
        rendered.append(next(b for b in rendered if "si5281_building_id" in b))
        self.assertTrue(validate_building_truth({"building_truth": audit}, rendered, permits, e))
