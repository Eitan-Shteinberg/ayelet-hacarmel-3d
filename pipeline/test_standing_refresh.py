import unittest

from shapely import STRtree
from shapely.geometry import box, mapping

from city_context import footprint
from standing_refresh import disused, refresh_standing


def feature(ref, p, typ="house", **attrs):
    return {"ref": ref, "ring_itm": list(p.exterior.coords), "holes_itm": [list(r.coords) for r in p.interiors],
            "tags": {"building": typ}, "version": 2, "timestamp": "2026-11-01", "wholly_in_roi": True, **attrs}


def run(originals, rows, exclusions=(), protect=True, raw=()):
    src = {"source": {"checked_utc": "2026-12-06"}, "footprints": rows, "exclusions": exclusions}
    city = {"buildings": originals}
    report = refresh_standing(city, {"E0": 0, "N0": 0}, snapshot=src, raw_overture=(STRtree(raw), set()),
                              blueline_local=[mapping(box(100, 100, 150, 150))] if protect else None)
    return city["buildings"], report


class StandingRefreshTest(unittest.TestCase):
    def test_add_only_new_ordinary_explicit_mapped_residences_outside_controls(self):
        footprints = [feature("w1", box(0, 0, 20, 15)), feature("w2", box(30, 0, 40, 15), "yes"),
                      feature("w3", box(50, 0, 70, 20), incompatible_use=True),
                      feature("w4", box(70, 40, 90, 60)), feature("w5", box(110, 110, 130, 130)),
                      feature("w6", box(150, 0, 160, 10), "garage")]
        b, r = run([], footprints, [feature("w7", box(75, 45, 80, 50))])
        self.assertEqual([v["id"] for v in b], [1])
        self.assertEqual(r["added_refs"], ["w1"])
        self.assertEqual((b[0]["current_osm"]["version"], b[0]["height_source"]), (2, "class_prior"))
        self.assertFalse(run([], footprints, protect=False)[0])
        self.assertFalse(run([], footprints[:1], raw=[box(5, 5, 8, 8)])[0])

    def test_identity_and_original_polygon_cannot_be_replaced_by_box_or_centroid(self):
        ring = box(0, 0, 30, 20).difference(box(10, 5, 20, 15))
        old = footprint("overture/a", ring, "yes", "", "overture", 18, "overture_height")
        b, audit = run([old], [feature("r9", ring, "yes")])
        self.assertEqual(audit["added_refs"], [])
        proof = b[0]["current_osm"]
        self.assertEqual((proof["ref"], proof["geometry_iou"], proof["residential_use"]), ("r9", 1, False))
        self.assertEqual(b[0]["height_m"], 18)
        self.assertNotIn("current_osm", old)
        for incompatible in ([feature("r9", ring.envelope)], [feature("w1", ring), feature("w2", ring)]):
            b, audit = run([old], incompatible)
            self.assertEqual(audit["added_refs"], [])
            self.assertNotIn("current_osm", b[0])
        b, audit = run([{**old, "upstream_osm_refs": ["w51"]}], [feature("r9", ring)])
        self.assertNotIn("current_osm", b[0])

    def test_disused_lifecycle_prefixes_block_ref_and_new_geometry(self):
        self.assertTrue(disused({"building": "house", "abandoned:building": "house"}))
        self.assertTrue(disused({"building": "house;disused"}))
        self.assertFalse(disused({"building": "house", "abandoned": "no"}))
