import unittest

import numpy as np
from shapely.geometry import LineString, Point, Polygon, box

from city_context import RoofRelief, area_rel, lower_city_roof_cells, tagged_height
from city_mesh import IndexedPart, clay_roof, solar_array


class IdentityProjection:
    def transform(self, x, y):
        return x, y


class CityContextTests(unittest.TestCase):
    def test_explicit_tag_precedes_floor_estimate(self):
        self.assertEqual(tagged_height({"height": "20 ft", "building:levels": "4"}), (6.096, "osm_height"))
        self.assertEqual(tagged_height({"height": "9–12", "building:levels": "4"}), (12.4, "osm_levels"))

    def test_residual_requires_a_resolved_roof_and_gentle_ground(self):
        coords = np.arange(-150., 151., 30.)
        x, y = np.meshgrid(coords, coords)
        poly = box(-25, -25, 25, 25)
        for slope, expected_reason in [(.05, None), (.25, "slope_or_rough_ground")]:
            z = 50 + slope * x + 8 * ((abs(x) < 25) & (abs(y) < 25))
            model = RoofRelief({"elev": z, "lons": coords, "lats": coords}, IdentityProjection(), (0, 0), [poly], poly.bounds)
            estimate, reason = model.estimate(poly)
            self.assertEqual(reason, expected_reason)
            if estimate:
                self.assertAlmostEqual(estimate[0], 8)
                self.assertAlmostEqual(estimate[1][2], 50)
                b = {"ring": list(poly.exterior.coords), "centroid": [0, 0], "height_m": 8,
                     "height_source": "glo30_residual", "ground_plane": estimate[1]}
                g = lower_city_roof_cells(z, coords, coords, {"buildings": [b]}, (-140, -140, -100, -100))
                self.assertAlmostEqual(g[5, 5], 50)
                self.assertTrue(np.allclose(g[[0, -1]], z[[0, -1]]))
                protected = lower_city_roof_cells(z, coords, coords, {"buildings": [b]}, (-50, -50, 50, 50))
                self.assertEqual(protected[5, 5], z[5, 5])
            else:
                self.assertIsNone(estimate)

    def test_split_relation_rings_and_courtyard_roof(self):
        ways = {1: LineString([(0, 0), (12.8, 0), (12.8, 10)]), 2: LineString([(12.8, 10), (0, 10), (0, 0)]),
                3: LineString(box(3, 3, 6, 6).exterior.coords)}
        relation = {"members": [{"type": "way", "ref": i, "role": "inner" if i == 3 else "outer"} for i in ways]}
        poly = area_rel(relation, ways)
        self.assertEqual(len(poly.interiors), 1)
        mesh = IndexedPart()
        mesh.top(poly, 14, (200, 190, 170, 255))
        triangles = [[(mesh.vertices[i][0], -mesh.vertices[i][2]) for i in f] for f in mesh.faces]
        self.assertAlmostEqual(sum(Polygon(t).area for t in triangles), 128 - 9)
        self.assertTrue(all(poly.covers(Polygon(t)) for t in triangles))
        mesh = IndexedPart()
        mesh.walls(box(0, 0, 12.8, 10), 0, 6.2)
        for ids in mesh.faces[::2]:
            a, b, c = ids
            self.assertAlmostEqual(np.linalg.norm(np.subtract(mesh.vertices[b], mesh.vertices[a])),
                                   12.8 * (mesh.attributes[b][0] - mesh.attributes[a][0]))
            self.assertAlmostEqual(mesh.attributes[b][1] - mesh.attributes[c][1], 1)
        self.assertIsNone(area_rel(relation, {1: ways[1], 3: ways[3]}))

    def test_roof_variants_stay_inside_courtyard_outline_and_height(self):
        poly = box(0, 0, 18, 12).difference(box(7, 3, 10, 7))
        clay = IndexedPart()
        clay_roof(clay, poly, poly.minimum_rotated_rectangle, 7.5, 9.0, (178, 107, 72, 255))
        self.assertAlmostEqual(max(v[1] for v in clay.vertices), 9)
        panels = IndexedPart()
        self.assertTrue(solar_array(panels, poly.buffer(-.25), 8.52))
        self.assertLess(max(v[1] for v in panels.vertices), 9)
        for mesh in (clay, panels):
            for f in mesh.faces:
                outline = [(mesh.vertices[i][0], -mesh.vertices[i][2]) for i in f]
                projected = Polygon(outline)
                if projected.area > 1e-8:
                    self.assertTrue(poly.covers(projected))
                else:
                    self.assertTrue(all(poly.covers(Point(p)) for p in outline))


if __name__ == "__main__":
    unittest.main()
