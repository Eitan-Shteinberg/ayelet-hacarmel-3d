import copy
import gzip
import json
import math
import unittest
from unittest.mock import patch

import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from wayfinding import (ASSET, GEOMETRY_ASSET, ROUTE_ASSET, OUT, SNAPSHOT, Evidence, build, build_junctions, canonical,
                        encode, public_road, read, road_name, roof_at, validate_schema)


class WayfindingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = read(OUT / ASSET)
        cls.geometry = read(OUT / GEOMETRY_ASSET)
        cls.items = {p["id"]: p for p in cls.data["items"]}
        cls.ev = Evidence(json.loads(gzip.decompress(SNAPSHOT.read_bytes())), read(OUT / "scene-metadata.json"))

    def test_offline_build_matches_shipped_bytes(self):
        # A fresh checkout contains shipped meshes and the pinned evidence, not stage 01/02 caches.
        with patch("wayfinding.HERE", OUT / "no-stage-cache"):
            data, geometry, routes, _ = build()
        validate_schema(data, geometry)
        self.assertEqual(encode(data), (OUT / ASSET).read_bytes())
        self.assertEqual(encode(geometry), (OUT / GEOMETRY_ASSET).read_bytes())
        self.assertEqual(encode(routes), (OUT / ROUTE_ASSET).read_bytes())

    def test_real_names_and_road_class_exclusions(self):
        streets = [p for p in self.items.values() if p["kind"] == "street"]
        names = {p["name_he"] for p in streets}
        self.assertEqual(len(names), len(streets))
        for variant in ["ז'בוטינסקי", "ז׳בוטינסקי", "אריאל שרון", "שדרות אריאל שרון", 'אצ"ל', "כביש 2", "כביש 4"]:
            self.assertIn(canonical(variant), names)
        self.assertTrue(names.isdisjoint({"לאה גולדברג", "רחל המשוררת", "מרים ילן-שטקליס", "ואדי טירה"}))
        self.assertEqual(sum(p["name_en"] == "Etzel" for p in streets), 1)
        for bad in ({"highway": "construction"}, {"highway": "footway"}, {"highway": "track"},
                    {"highway": "service"}, {"construction": "yes"}, {"access": "private"},
                    {"motor_vehicle": "no"}, {"motorcar:conditional": "no @ (weekends)"}):
            self.assertFalse(public_road({"highway": "residential", **bad}))

    def test_anchors_and_paths_follow_actual_source_ways_not_street_centroids(self):
        p = self.items["street-sderot-ariel-sharon"]
        ways = [self.ev.line(i) for i, (_, t) in self.ev.ways.items()
                if public_road(t) and road_name(t) == p["name_he"]]
        source = unary_union(ways)
        self.assertGreater(len(p["anchors_local"]), 4)
        paths = self.geometry["road_paths"][p["id"]]
        self.assertGreater(len(paths), 1)
        for x, n, _ in p["anchors_local"]:
            self.assertLess(source.distance(Point(x, n)), .08)
        # All interpolated pieces, including their interiors, stay near a real
        # source line. A synthetic join across separated ways would fail.
        for line in map(LineString, paths):
            self.assertTrue(source.buffer(3.4).covers(line))

    def test_omitted_named_road_is_a_suppressor_not_a_phantom_nearby_name(self):
        # Gordon, an unselected street off Nathan Elbaz, has a real shared junction.
        xy = self.ev.node_junction(703428289, ("גורדון", "נתן אלבז"))
        self.assertFalse(any(p["name_he"] == "גורדון" for p in self.data["items"]))
        self.assertLess(min(LineString(q).distance(Point(xy)) for q in self.geometry["unnamed_roads"]), 1)

    def test_osm_topology_and_official_road_pair_are_both_required(self):
        ev = self.ev
        self.assertEqual(ev.node_junction(2143168890, ("כביש 4", "הרצל")), ev.xy[2143168890])
        p = self.items["entrance-north"]
        self.assertGreater(self.data["regional_bounds_local"][3] - p["pos_local"][1], 25)
        self.assertLess(self.data["regional_bounds_local"][3] - p["pos_local"][1], 28)
        # Suggested Ariel Sharon crossing is actually the fork west to HaHotrim.
        with self.assertRaisesRegex(ValueError, "does not join"):
            ev.node_junction(12610780590, ("כביש 4", "שדרות אריאל שרון"))
        conflict = copy.copy(ev)
        conflict.data = {**ev.data, "mot_signals": []}
        with self.assertRaisesRegex(ValueError, "official junction"):
            build_junctions(conflict, None)

    def test_signed_north_and_both_reference_points(self):
        changed = copy.deepcopy(self.data)
        changed["public_road_origin"]["pos_local"][1] *= -1
        with self.assertRaisesRegex(ValueError, "WGS84/local ITM"):
            validate_schema(changed, self.geometry)
        d = self.data
        self.assertEqual(d["neighborhood_origin"]["pos_local"], [0, 0])
        self.assertEqual(d["public_road_origin"]["source_url"].split("/")[-1], "703428276")
        self.ev.node_junction(703428276, ("הברוש", "האלון"))
        self.assertGreater(math.dist(d["public_road_origin"]["pos_local"], [0, 0]), 400)

    def test_stop_codes_and_coordinates_match_independent_transport_inventory(self):
        d, ev = self.data, self.ev
        tags = {i: t for i, _, t in ev.data["arrival_tags"]}
        official = {str(r["StationId"]): r for r in ev.data["mot_stops"]}
        for slug in ("matam", "sammy-ofer", "hof-hacarmel"):
            place = self.items[slug]
            i = int(place["osm_ref"][1:])
            stop = official[tags[i]["ref"]]
            self.assertLess(math.dist(place["pos_local"], ev.project(stop["Long"], stop["Lat"])), 6)
            self.assertFalse(place["in_model"])
            self.assertNotIn("y_asl_m", place)
            self.assertGreater(place["pos_local"][1], d["regional_bounds_local"][3])

    def test_planned_cells_do_not_borrow_existing_road_names(self):
        a, b = self.data["planned_streets"]
        self.assertEqual((a["id"], b["id"]), ("planned-street-3", "planned-street-5"))
        for street, other in ((a, b), (b, a)):
            poly = Polygon(self.geometry["planned_surfaces"][street["id"]][0])
            self.assertTrue(all(poly.contains(Point(p[:2])) for p in street["anchors_local"]))
            self.assertTrue(all(not poly.contains(Point(p[:2])) for p in other["anchors_local"]))

    def test_roof_anchor_samples_local_triangle_instead_of_entire_mesh_max(self):
        triangles = np.array([[[0, 30, 0], [10, 40, 0], [0, 30, -10]],
                              [[20, 90, 0], [30, 100, 0], [20, 90, -10]],
                              [[0, 20, 0], [10, 20, 0], [0, 30, 0]]], dtype=float)
        self.assertAlmostEqual(roof_at(triangles, 2, 3), 32)
        with self.assertRaisesRegex(ValueError, "misses its delivered roof"):
            roof_at(triangles, 15, 5)

    def test_orientation_only_landmarks_match_their_released_osm_footprints(self):
        marked = {p["osm_ref"]: p for p in self.items.values() if p.get("orientation_only")}
        self.assertEqual(set(marked), {"w638294876", "w1000904203"})
        for osm, p in marked.items():
            refs, _ = self.ev.ways[int(osm[1:])]
            self.assertTrue(Polygon([self.ev.xy[n] for n in refs]).contains(Point(p["pos_local"])))
            self.assertIn("להתמצאות בלבד", p["subtitle_he"])
            self.assertIn("orientation only", p["subtitle_en"])
        # Education Ministry institution 383927 is street-geocoded, not a surveyed roof.
        official = np.subtract([196970, 740112], self.ev.origin)
        self.assertLess(math.dist(official, marked["w1000904203"]["pos_local"]), 60)
        invalid = copy.deepcopy(self.data)
        next(p for p in invalid["items"] if p["id"] == "hahotrim-school").pop("orientation_only")
        with self.assertRaisesRegex(ValueError, "orientation-only"):
            validate_schema(invalid, self.geometry)


if __name__ == "__main__":
    unittest.main()
