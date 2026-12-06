import gzip
import json
import math
import unittest
from types import SimpleNamespace

import numpy as np
from pyproj import Transformer
from shapely.geometry import LineString

from wayfinding_routes import (ASSET, BLOCKED, HERE, JUNCTION_REFS, MAX_GZIP, MODES, NETWORK, ORIGIN,
                               Graph, Network, TerrainProfile, directions, node_allowed)


def fixture(ways, restrictions=(), xy=None, tags=None):
    xy = xy or {n: (n*10, 0) for ns, _ in ways.values() for n in ns}
    return SimpleNamespace(ways=ways, restrictions=restrictions, inside=set(xy), xy=xy, node_tags=tags or {})


class GraphPolicyTests(unittest.TestCase):
    def test_directions_follow_specific_access_and_mode_overrides(self):
        t = {"highway": "residential", "oneway": "-1", "access": "no", "motorcar": "yes", "foot": "designated"}
        self.assertEqual(directions(t, "drive"), (-1,))
        self.assertEqual(directions(t, "walk"), (1, -1))
        self.assertEqual(directions({**t, "motorcar:forward": "no", "oneway:motor_vehicle": "no"}, "drive"), (-1,))
        self.assertEqual(directions({**t, "oneway:foot": "yes"}, "walk"), (1,))
        for highway in ("motorway", "trunk", "trunk_link", "secondary_link"):
            for sidewalk in (None, "separate", "no"):
                self.assertFalse(directions({"highway": highway, "sidewalk": sidewalk}, "walk"))
            self.assertTrue(directions({"highway": highway, "sidewalk:right": "yes"}, "walk"))
            self.assertTrue(directions({"highway": highway, "foot": "yes"}, "walk"))
            self.assertFalse(directions({"highway": highway, "foot": "no", "sidewalk": "right"}, "walk"))
        for mode in MODES:
            for extra in ({"access": "private"}, {"service": "driveway"}, {"highway": "service"},
                          {"motor_vehicle:conditional": "yes @ (Mo-Fr)"}, {"construction": "yes"}):
                self.assertFalse(directions({"highway": "residential", **extra}, mode))
            self.assertFalse(node_allowed({"barrier": "gate"}, mode))
        self.assertTrue(node_allowed({"barrier": "bollard"}, "walk"))
        self.assertFalse(node_allowed({"barrier": "bollard"}, "drive"))
        service = {"highway":"service", "foot":"designated"}
        self.assertEqual(directions(service,"walk"), (1,-1))
        self.assertFalse(directions(service,"drive"))
        self.assertFalse(directions({**service,"service":"driveway"},"walk"))

    def test_no_turn_and_only_turn_across_directed_via_way(self):
        t = {"highway": "residential", "oneway": "yes"}
        net = fixture({10: ([1, 2], t), 20: ([2, 3, 4], t), 30: ([4, 5], t), 40: ([4, 6], t), 50: ([2, 7], t)})
        members = [["from", "way", 10], ["via", "way", 20], ["to", "way", 30]]
        net.restrictions = [[100, 1, members, {"restriction": "no_right_turn"}]]
        cap = Graph(net, "drive").search(1)
        self.assertIsNone(cap.route(5))
        self.assertEqual(cap.route(6)[1], [1, 2, 3, 4, 6])
        self.assertIsNotNone(Graph(net, "walk").search(1).route(5))
        net.restrictions[0][3]["restriction"] = "only_straight_on"
        cap = Graph(net, "drive").search(1)
        self.assertEqual(cap.route(5)[1], [1, 2, 3, 4, 5])
        self.assertIsNone(cap.route(6))
        self.assertIsNone(cap.route(7))

    def test_no_synthetic_gap_or_unverified_crossing_of_trunk(self):
        walk = {"highway": "footway"}
        net = fixture({10: ([1, 2], walk), 20: ([2, 3], walk), 25: ([4, 5], walk),
                       30: ([6, 2, 7], {"highway": "trunk"})},
                      xy={1:(0, 0), 2:(10, 0), 3:(20, 0), 4:(20.001, 0), 5:(30, 0), 6:(10, -10), 7:(10, 10)})
        self.assertIsNone(Graph(net, "walk").search(1).route(3))
        net.node_tags[2] = {"highway": "crossing", "crossing": "marked"}
        graph = Graph(net, "walk").search(1)
        self.assertIsNotNone(graph.route(3))
        self.assertIsNone(graph.route(5))
        self.assertIsNone(graph.route(6))

    def test_coverage_does_not_bridge_a_datum_change_missing_samples_or_deck(self):
        class Surface(TerrainProfile):
            def heights(self, pts, mesh):
                return np.array([x+(0 if mesh else 200) if x < 50 else np.nan for x, _ in pts])
        surface = Surface.__new__(Surface)
        surface.bounds = (-100, -100, 0, 100)
        net = fixture({1: ([1, 2], {}), 2: ([2, 3], {"bridge": "yes"})})
        # A seam crosses the first edge. An unsupported deck and two nodata
        # intervals contribute neither length nor an apparent 200 m climb.
        result = surface.measure([(-20, 0), (10, 0), (20, 0), (50, 0), (60, 0)], [1, 2, 1, 1], net)
        self.assertEqual(result, [20, 10, 30, 0])


class ReleasedJourneys(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        out = HERE.parent / "public" / "data"
        cls.raw = (out / ASSET).read_bytes()
        cls.release = json.loads(cls.raw)
        origin = json.loads((out / "scene-metadata.json").read_bytes())["site"]["crs"]["origin_itm"]
        transform = Transformer.from_crs(4326, 2039, always_xy=True)

        def project(lon, lat):
            x, n = transform.transform(lon, lat)
            return x-origin["E0"], n-origin["N0"]
        cls.net = Network(json.loads(gzip.decompress(NETWORK.read_bytes())), project)
        cls.graphs = {mode: Graph(cls.net, mode).search(ORIGIN) for mode in MODES}
        cls.places = json.loads((out / "local-wayfinding.json").read_bytes())["items"]

    def test_reference_roles_ranking_gaps_scope_and_gzip_budget(self):
        data, routes = self.release, self.release["routes"]
        self.assertEqual(set(routes), {p["id"] for p in self.places} - BLOCKED)
        self.assertLessEqual(len(gzip.compress(self.raw, 6)), MAX_GZIP)
        for mode in range(2):
            portions = [routes[j][mode] for j in JUNCTION_REFS if isinstance(routes[j][mode], list)]
            self.assertEqual(routes["street-route-4"][mode], min(portions, key=lambda row: row[1]))
        for k in ("matam", "sammy-ofer", "hof-hacarmel"):
            endpoint, metres, mesh, dsm, *_ = routes[k][0]
            p = next(p for p in self.places if p["id"] == k)
            n, w, _, _, gap, role, *_ = data["endpoints"][endpoint]
            self.assertIn(n, self.net.ways[w][0])
            self.assertEqual(role, "stop-road")
            self.assertNotEqual(f"n{n}", p["osm_ref"])
            self.assertLessEqual(gap, 30)
            self.assertGreater(dsm, 0)
            self.assertLessEqual(mesh+dsm, metres+1)
            self.assertEqual(routes[k][1], "disconnected")
        hof = routes["hof-hacarmel"][0]
        self.assertGreater(hof[1] - hof[2] - hof[3], 300)  # no deck height from the DSM beneath the interchange

    def test_every_published_path_replays_on_consecutive_public_nodes_and_inset_follows_it(self):
        for slug, pair in self.release["routes"].items():
            for mode, row in zip(MODES, pair):
                if isinstance(row, str):
                    continue
                with self.subTest(slug=slug, mode=mode):
                    endpoint, metres, _, _, _, _, refs = row
                    target, confirming_way, *_ = self.release["endpoints"][endpoint]
                    self.assertIn(target, self.net.ways[confirming_way][0])
                    _, ns, ways = self.graphs[mode].route(target)
                    xy = [self.net.xy[n] for n in ns]
                    self.assertEqual(ns[0], ORIGIN)
                    self.assertAlmostEqual(metres, sum(math.dist(a, b) for a, b in zip(xy, xy[1:])), delta=.51)
                    for a, b, way in zip(ns, ns[1:], ways):
                        source, tags = self.net.ways[way]
                        legal = directions(tags, mode)
                        self.assertTrue(any((p, q) == (a, b) and 1 in legal or (p, q) == (b, a) and -1 in legal
                                            for p, q in zip(source, source[1:])))
                    line = []
                    for i in refs:
                        packed = self.release["segments"][i]
                        x, y = 0, 0
                        for j in range(0, len(packed), 2):
                            x, y = x+packed[j], y+packed[j+1]
                            if line and j == 0:
                                self.assertEqual(line[-1], (x, y))
                            else:
                                line.append((x, y))
                    self.assertLessEqual(math.dist(xy[-1], line[-1]), .72)
                    self.assertLessEqual(LineString(line).hausdorff_distance(LineString(xy)), 6.72)


if __name__ == "__main__":
    unittest.main()
