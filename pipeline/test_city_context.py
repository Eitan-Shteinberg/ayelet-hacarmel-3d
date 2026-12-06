from collections import Counter
from types import SimpleNamespace
import unittest

import numpy as np
from shapely.geometry import LineString, Point, Polygon, box

from city_context import RoofRelief, apply_overture_attributes, area_rel, footprint, fuse_overture, lower_city_roof_cells, tagged_height
from city_mesh import IndexedPart, build_city, clay_roof, roof_treatment, solar_array
from city_sightline_audit import city_triangles


class IdentityProjection:
    def transform(self, x, y):
        return x, y


class CityContextTests(unittest.TestCase):
    def test_tower_shapes_and_cores_stay_within_real_footprints_and_source_heights(self):
        # This notch passes the old 1.15 rectangle test, but not the tower limit.
        notch = box(0, 0, 25, 20).difference(box(20, 12, 26, 21))
        hole = box(40, 0, 70, 25).difference(box(44, 5, 65, 17))
        polys = [notch, hole, box(90, 0, 115, 20), box(140, 0, 153, 10)]
        entries = [footprint(i, p, "apartments", "", "osm", 38., "osm_height") for i,p in enumerate(polys)]
        city = {"buildings":entries, "source":{}, "roads":[], "green_areas":[], "dsm_rejections":{}}
        boxes, scene, stats = build_city(city, [], SimpleNamespace(existing=lambda x,n: 12.0))
        self.assertEqual(stats["tower_geometry"]["schematic_cores"], 3)
        self.assertEqual([b["osm_id"] for b in scene.metadata["complex_buildings"]], [0,1])
        self.assertEqual(["core" in b for b in boxes], [True, False])
        pieces, records = city_triangles(boxes, scene)
        for i, record in enumerate(records):
            tris = np.concatenate([a for a, owner in pieces if owner == i])
            self.assertAlmostEqual(tris[:,:,1].max(), 50., delta=.06)
            if record["osm_id"] == 3:
                continue
            at_top = tris[np.all(abs(tris[:,:,1] - 50) <= .06, axis=1)]
            self.assertEqual(len(at_top), 2)
            for tri in at_top:
                self.assertTrue(polys[record["osm_id"]].buffer(-.75).covers(Polygon([(x,-z) for x,_,z in tri])))

    def test_no_inferred_clay_on_towers_or_unobserved_roofs(self):
        b = {"height_m":11.5}
        self.assertEqual(roof_treatment(b, True), ("flat",True,False))
        b["orthophoto_roof_color"] = "terracotta"
        self.assertEqual(roof_treatment(b, True), ("terracotta",True,False))
        self.assertEqual(roof_treatment({**b,"height_m":11.51}, True), ("flat",True,False))
        self.assertEqual(roof_treatment({**b,"roof_shape":"flat"}, True), ("flat",True,True))

    def test_explicit_tag_precedes_floor_estimate(self):
        self.assertEqual(tagged_height({"height": "20 ft", "building:levels": "4"}), (6.096, "osm_height"))
        self.assertEqual(tagged_height({"height": "9–12", "building:levels": "4"}), (12.4, "osm_levels"))

    def test_overture_uses_reciprocal_matches_and_keeps_distinct_footprints(self):
        polys = [box(0, 0, 10, 10), box(10, 0, 20, 10)]
        osm = [{"id": 1, "osm_ref": "w1", "height_m": 9.3, "height_source": "osm_levels"},
               {"id": 2, "osm_ref": "w2", "height_m": None, "height_source": None}]
        def candidate(oid, p, h=None, floors=None):
            return ({"id": oid, "sources": [], "height": h, "num_floors": floors}, "overture/" + oid, p)
        candidates = [candidate("a", polys[0], 24), candidate("b", polys[1], 12, 3),
                      candidate("c", box(20, 0, 32, 10), floors=2)]
        stats = fuse_overture(osm, polys, candidates)
        self.assertEqual([(b["id"], b["height_m"], b["height_source"]) for b in osm],
                         [(1, 9.3, "osm_levels"), (2, 12, "overture_height"), ("overture/c", 6.2, "overture_floors")])
        self.assertEqual(stats["decisions"], {"one_to_one_matches": 2, "distinct_added": 1})

    def test_ambiguous_or_conflicting_overlaps_do_not_steal_an_osm_identity(self):
        for ov_rects, refs in [
                ([box(0, 0, 20, 10)], [None]),  # one fused outline over two OSM buildings
                ([box(0, 0, 9, 10), box(8, 0, 10, 10)], [None, None]),  # two outlines over one OSM building
                ([box(0, 0, 10, 10)], ["w2@5"]),  # near-perfect geometry, wrong upstream way
                ([box(40, 0, 50, 10)], ["w1@4"])]:  # matching upstream way, disjoint geometry
            polys = [box(0, 0, 10, 10), box(10, 0, 20, 10)]
            osm = [{"id": i, "osm_ref": f"w{i}", "height_m": None, "height_source": None} for i in (1, 2)]
            candidates = [({"id": str(j), "height": 80, "sources": [] if not ref else
                            [{"dataset": "OpenStreetMap", "record_id": ref}]}, f"overture/{j}", p)
                          for j, (p, ref) in enumerate(zip(ov_rects, refs))]
            with self.subTest(rects=ov_rects, refs=refs):
                stats = fuse_overture(osm, polys, candidates)
                self.assertEqual([b["id"] for b in osm], [1, 2])
                self.assertTrue(all(b["height_m"] is None for b in osm))
                self.assertNotIn("one_to_one_matches", stats["decisions"])

    def test_sourced_class_and_roof_precede_generic_style_but_not_explicit_osm(self):
        counts = Counter()
        observed = {"class": "library", "roof_shape": "gabled", "roof_height": 2}
        b = {"btype": "yes", "height_m": 12}
        apply_overture_attributes(b, observed, counts, matched=True)
        self.assertEqual((b["btype"], b["class_source"], b["roof_height"]), ("library", "overture", 2))
        self.assertEqual(roof_treatment(b, True), ("terracotta", False, True))
        b = {"btype": "school", "height_m": 10, "roof_shape": "flat", "roof_shape_source": "osm"}
        apply_overture_attributes(b, observed, counts, matched=True)
        self.assertEqual((b["btype"], b["roof_shape_source"]), ("school", "osm"))
        self.assertNotIn("roof_height", b)
        self.assertEqual(roof_treatment(b, True), ("flat", True, True))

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
