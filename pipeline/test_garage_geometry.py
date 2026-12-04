import copy
import unittest

import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from garage_checks import check_garage
from garage_geometry import fit_garage, physical_parts
from garage_routes import RouteSurvey


class GarageTests(unittest.TestCase):
    def setUp(self):
        self.grade = lambda x, n: 12 + .015*n
        self.roads = {"501": box(12, -30, 24, 30)}
        self.walls = Polygon()
        self.building = {"code": "1A", "center_local": [0, 0], "angle_rad": 0, "volumes": [
            dict(kind="parking", u0=4, u1=9, v0=-7, v1=7, y0=8.8, y1=11.9, garage_side="east"),
            dict(kind="unit_slab", u0=-8, u1=8, v0=-7, v1=7, y0=11.9, y1=15.1, balcony_u0=-12),
        ]}

    def test_raise_door_without_filling_apartment_and_join_real_frontage(self):
        fit_garage(self.building, "1", self.grade, self.roads, self.walls)
        bay = self.building["volumes"][-1]
        self.assertEqual(bay["garage"]["edges_uv"][-1][::2], [12, 12])
        slab, = (v for v in self.building["volumes"] if v["kind"] == "unit_slab")
        self.assertGreater(len(physical_parts(slab)), 1)
        self.assertEqual(slab["u0"], -8)
        self.assertEqual(check_garage(self.building, "1", self.grade, self.roads, self.walls)[0], [])
        del slab["garage_recess"]
        self.assertIn("garage body intersects unit_slab", check_garage(
            self.building, "1", self.grade, self.roads, self.walls)[0])

    def test_retaining_wall_stops_apron_and_audit_catches_fabricated_full_connection(self):
        self.walls = box(10.55, -30, 11.1, 30)
        fit_garage(self.building, "1", self.grade, self.roads, self.walls)
        bay = self.building["volumes"][-1]
        self.assertEqual(bay["garage"]["extent"], "retaining_wall")
        self.assertEqual(bay["garage"]["search"]["wall_clear"], 0)
        self.assertGreater(bay["garage"]["search"]["grade_ok_ignoring_walls"], 0)
        self.assertLess(max(bay["garage"]["edges_uv"][-1][::2]), 10.55)
        self.assertEqual(check_garage(self.building, "1", self.grade, self.roads, self.walls)[0], [])
        bay["garage"]["extent"] = "road_edge"
        self.assertIn("claimed frontage does not meet the mapped carriageway edge",
                      check_garage(self.building, "1", self.grade, self.roads, self.walls)[0])

    def test_partial_terminal_checks_top_at_each_probe_when_toe_is_still_buried(self):
        self.walls = box(10.55, -30, 11.1, 30)
        fit_garage(self.building,"1",self.grade,self.roads,self.walls)
        g = self.building["volumes"][-1]["garage"]
        self.assertEqual(g["role"], "threshold_transition_only")
        for j in range(5):
            g["stations"][-1][j] += .12
            errors, _ = check_garage(self.building,"1",self.grade,self.roads,self.walls)
            self.assertTrue(any("terminal paving not flush" in e for e in errors))
            self.assertFalse(any("toe not embedded" in e for e in errors))
            g["stations"][-1][j] -= .12

    def test_curved_route_reaches_an_offset_opening_but_cannot_cut_across_neighbor(self):
        self.roads = {"501":box(26,-30,35,30)}
        self.walls = unary_union([box(17,-30,18,2),box(17,12,18,30)])
        self.building["volumes"][0].update(v0=-3,v1=3)
        original = copy.deepcopy(self.building)
        fit_garage(self.building,"1",self.grade,self.roads,self.walls)
        g = self.building["volumes"][-1]["garage"]
        self.assertEqual(g["extent"],"road_edge")
        self.assertGreater(g["turn_deg"],0)
        self.assertGreater(g["clear_width_m"],3.4)
        self.assertEqual(check_garage(self.building,"1",self.grade,self.roads,self.walls)[0],[])
        allowed = box(-25,-4,40,4)
        fit_garage(original,"1",self.grade,self.roads,self.walls,allowed=allowed)
        self.assertEqual(original["volumes"][-1]["garage"]["role"], "threshold_transition_only")

    def test_partial_stop_next_to_rounded_station_has_no_zero_run_panel(self):
        area = box(-25,-25,40,40)
        survey = RouteSurvey(self.building,lambda u,v:(u,v),lambda u,v: 12-u,
                             self.roads["501"],Polygon(),area,Polygon())
        edges = np.array([[[u,-2],[u,2]] for u in (0.,.45,.89999,1.35,1.8,2.25,2.7)])
        _, strip, grade, _ = survey.partial(edges,12.)
        self.assertTrue(np.isfinite(grade))
        self.assertGreater(np.min(np.linalg.norm(np.diff(strip,axis=0),axis=-1)),.02)

    def test_gate_requires_geometry_and_checks_both_edges_and_cheek_toes(self):
        fit_garage(self.building, "1", self.grade, self.roads, self.walls)
        bay = self.building["volumes"][-1]
        edge = bay["v0"]+.3
        def raised_edge(x, n):
            return self.grade(x,n) + (.65 if abs(n-edge) < .02 else 0)
        issues, measures = check_garage(self.building, "1", raised_edge, self.roads, self.walls)
        self.assertLess(measures[0], .25)
        self.assertGreater(measures[1], .45)
        self.assertTrue(any("ungrounded threshold" in e for e in issues))
        missing = copy.deepcopy(self.building)
        del missing["volumes"][-1]["garage"]
        self.assertTrue(check_garage(missing, "1", self.grade, self.roads, self.walls)[0])
        bay["garage"]["stations"][-1][-1] += 1
        self.assertIn("cheek toe not embedded on both faces",
                      check_garage(self.building, "1", self.grade, self.roads, self.walls)[0])


if __name__ == "__main__":
    unittest.main()
