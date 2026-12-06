from copy import deepcopy
import json
import unittest

from shapely.geometry import Point, Polygon

from approved_nearby import ASSET, CACHE, ORIGIN, OUT, check_evidence, validate_approved_nearby


class ApprovedNearbyTests(unittest.TestCase):
    def setUp(self):
        self.evidence = json.loads(CACHE.read_text(encoding="utf8"))

    def test_rejects_hero_provisional_multi_designation_and_unverified_site(self):
        for section, field, value in [
            ("registry", "project_id", 8391), ("registry", "certification_status", "שלב מקדמי"),
            ("registry", "designation_count", 2), ("registry", "building_count", 3),
            ("registry", "main_use_name", "אחר"), ("registry", "X", 197190),
            ("address", "HOUSE_NUM", 58), ("registry", "floors_above_ground", 0),
            ("registry", "certificate_date_a", "01/01/0001"),
            ("cell", "station_desc", "הפקדה"), ("cell", "pl_id", 123), ("rights", "print", 18),
        ]:
            with self.subTest(section=section, field=field), self.assertRaises(ValueError):
                evidence = deepcopy(self.evidence)
                evidence[section][field] = value
                check_evidence(evidence)

    def test_rejects_geometry_reused_at_another_record_or_the_hero_site(self):
        for center in [(198150, 740200), (self.evidence["registry"]["X"], self.evidence["registry"]["Y"])]:
            with self.subTest(center=center), self.assertRaisesRegex(ValueError, "overlap"):
                evidence = deepcopy(self.evidence)
                old = Polygon(evidence["ring_itm"]).centroid
                evidence["ring_itm"] = [[x-old.x+center[0], y-old.y+center[1]] for x, y in evidence["ring_itm"]]
                check_evidence(evidence)

    def test_published_geometry_is_the_certified_point_and_the_draped_plan_cell_not_a_building(self):
        self.assertEqual(validate_approved_nearby(), [])
        data = json.loads((OUT / ASSET).read_text(encoding="utf8"))
        record, = data["stage_a"]
        self.assertNotIn("outline_xyz", record)
        r = self.evidence["registry"]
        self.assertEqual((record["geometry"], record["building_id"]), ("registry_point", r["building_id"]))
        x, _, z = record["point_xyz"]
        self.assertLess(Point(ORIGIN[0]+x, ORIGIN[1]-z).distance(Point(r["X"], r["Y"])), .01)
        cell, = [entry for entry in data["statutory"] if entry["plan"] == "355-0898726" and entry["cell"] == "760"]
        self.assertEqual(cell["geometry"], "land_use_cell")
        drawn = Polygon([(ORIGIN[0]+x, ORIGIN[1]-z) for x, _, z in cell["outline_xyz"]])
        source = Polygon(self.evidence["ring_itm"])
        self.assertLess(drawn.hausdorff_distance(source), .01)
