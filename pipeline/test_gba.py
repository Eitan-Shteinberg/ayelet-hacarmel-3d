import gzip
import hashlib
import io
import json
import unittest
from unittest.mock import patch

from pyproj import Transformer
from shapely.geometry import box, mapping
from shapely import from_wkb

from gba_atl08 import envelopes
from gba_match import apply_gba, height_status, match_originals, summarize_gba
from gba_sources import FOOTPRINTS, ODBL, ROI, byte_ranges, cache_read, footprint_subset, height_subset


def polygon(i, p, src="ms"):
    return [src, i, "ISR", p.wkb_hex]


def city(i, p, source="class_prior", height=9, **attributes):
    return dict(id=i, height_m=height, height_source=source, ring=list(p.exterior.coords),
                holes=[list(h.coords) for h in p.interiors], **attributes)


ORIGIN = {"E0": 0, "N0": 0}


class AtlasSourceTests(unittest.TestCase):
    def test_dictionary_key_join_survives_every_byte_boundary(self):
        j = {'msotherISR': {'height': 18, 'var': 1}, 'msA+BISR': {'height': 8, 'var': 0},
             'osmA+BISR': {'height': 50, 'var': None}}
        raw = json.dumps(j).encode()
        s = height_subset((raw[i:i+1] for i in range(len(raw))), ["msA+BISR", "missing"])
        self.assertEqual(s["records"], [["msA+BISR", 8, 0]])
        self.assertEqual(s["missing_roi_keys"], 1)
        with self.assertRaisesRegex(ValueError, "Truncated"):
            height_subset([raw[:-2]], ["msA+BISR"])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            height_subset([b'{"x":{"height":1,"var":0},"x":{"height":2,"var":0}}'], ["x"])

    def test_exact_roi_hit_without_any_vertices_in_roi(self):
        project = Transformer.from_crs(4326, 3857, always_xy=True)
        w, s, e, n = project.transform_bounds(*ROI)
        # A narrow strip spans the entire ROI. Centroid or first-vertex filters can miss it.
        p = box(w-100000, (s+n)/2, e+1, (s+n)/2+2)
        feat = dict(type="Feature", properties={"source": "ms", "id": "edge", "region": "ISR"}, geometry=mapping(p))
        raw = ('{\n"crs": {"name":"urn:ogc:def:crs:EPSG::3857"},\n"features": [\n'
               + json.dumps(feat) + '\n]\n}\n').encode()
        rows = footprint_subset([raw[:50], raw[50:65], raw[65:]])["records"]
        self.assertEqual(rows[0][:3], ["ms", "edge", "ISR"])
        self.assertTrue(from_wkb(rows[0][3]).is_valid)

    def test_pinned_public_cache_cannot_silently_accept_changed_values(self):
        with gzip.open(FOOTPRINTS, "rb") as f:
            raw = f.read()
        with patch("gba_sources.gzip.open", return_value=io.BytesIO(raw + b" ")):
            with self.assertRaisesRegex(ValueError, "Corrupt"):
                cache_read(FOOTPRINTS, ODBL)

    def test_accept_only_ordered_exact_ranges_with_pinned_full_object_hash(self):
        from unittest.mock import MagicMock
        raw = b"abcdefghij"
        spec = {**ODBL, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}

        def get(url, *, params, headers, timeout, stream):
            span = params["range"]
            self.assertEqual(headers["Range"], f"bytes={span}")
            lo, hi = map(int, span.split("-"))
            resp = MagicMock()
            resp.__enter__.return_value = resp
            resp.status_code = 206
            resp.headers = {"Content-Range": f"bytes {span}/{len(raw)}"}
            resp.iter_content.return_value = [raw[lo:hi+1]]
            return resp

        with patch("gba_sources.PAGE", 4), patch("gba_sources.requests.get", side_effect=get):
            self.assertEqual(b"".join(byte_ranges(spec)), raw)
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                list(byte_ranges({**spec, "sha256": "0"*64}))
        with patch("gba_sources.requests.get") as no_range:
            no_range.return_value.__enter__.return_value.status_code = 200
            with self.assertRaisesRegex(ValueError, "identity range"):
                list(byte_ranges(spec))


class AtlasMatchTests(unittest.TestCase):
    def test_one_to_one_adoption_and_independent_floor_checks_use_actual_outputs(self):
        p, q, s = (box(x, 0, x+10, 10) for x in (0, 30, 60))
        a = city(1, p, source="glo30_residual")
        b = city(2, q, source="osm_height", height=40., osm_evidence={"height": "40", "building:levels": "12"},
                 si5281_building_id=99)
        c = city(3, s)
        r = match_originals([a, b, c], ORIGIN, {"completed": [{"building_id": 99, "osm_id": 2, "floors": 12}]},
                            [polygon("A", p), polygon("B", q), polygon("C", s)],
                            {"msAISR": [36.72, 4.], "msBISR": [32., 1.], "msCISR": [10., 0.]})
        self.assertEqual((a["height_source"], a["height_m"], a["gba_id"], a["gba_var"]),
                         ("gba_lod1_ml", 36.72, "msAISR", 4.))
        self.assertEqual((b["height_source"], b["height_m"]), ("osm_height", 40.))
        boxes = [{"osm_id": 1, "height_source": "gba_lod1_ml", "h": 36.72, "gba": ["msAISR", 4.]}]
        mesh = [{"osm_id": 2, "height_source": "osm_height", "height_m": 40.}]
        report = summarize_gba(r, boxes, mesh, atl08=False)
        self.assertEqual(report["delivered"]["before"]["at_least_35m"], 1)
        self.assertEqual(report["delivered"]["after"]["at_least_35m"], 2)
        self.assertEqual(report["delivered"]["decisions"]["adopted"], 1)  # feature 3 wasn't rendered
        self.assertEqual(report["cross_check"]["mapped_height_m"]["mae_m"], 8)
        self.assertEqual(report["cross_check"]["si5281_floors_x_3_1m"]["mae_m"], 5.2)
        with self.assertRaisesRegex(ValueError, "disagrees"):
            summarize_gba(r, [{**boxes[0], "h": 5}], mesh, atl08=False)

    def test_splits_merges_and_conflicting_direct_id_are_not_loopholes(self):
        p, q = box(0, 0, 10, 10), box(5, 0, 15, 10)
        a = city("a", p)
        b = city("b", q)
        h = {"msxISR": [20., .5]}
        r = match_originals([a, b], ORIGIN, {}, [polygon("x", p)], h)
        self.assertEqual({v["decision"] for v in r.rows.values()}, {"ambiguous_split_or_merge"})
        r = match_originals([a], ORIGIN, {}, [polygon("x", p), polygon("y", q)], h)
        self.assertEqual(r.rows["a"]["decision"], "ambiguous_split_or_merge")
        self.assertFalse(r.unmatched_polygons)
        r = match_originals([city("a", p, gba_id="msyISR")], ORIGIN, {}, [polygon("x", p)], h)
        self.assertEqual(r.rows["a"]["decision"], "conflicting_source_identity")
        r = match_originals([city("a", p, gba_id="msxISR")], ORIGIN, {}, [polygon("x", box(9, 0, 19, 10))], h)
        self.assertNotEqual(r.rows["a"]["decision"], "adopted")

    def test_invalid_values_and_all_direct_evidence_precede_ml(self):
        p = box(0, 0, 10, 10)
        for src in ("osm_height", "overture_height", "osm_levels", "overture_floors", "si5281_floors"):
            b = city(1, p, source=src, height=12.4)
            r = match_originals([b], ORIGIN, {}, [polygon("x", p)], {"msxISR": [22, 2]})
            self.assertEqual((r.rows[1]["decision"], b["height_source"], b["height_m"]),
                             ("stronger_evidence_retained", src, 12.4))
        for pair in (None, [2.49, 0], [150.01, 0], [10, None], [None, 1], [10, float("nan")],
                     [10, -1], [20, 26], [2.5, 2]):
            self.assertNotEqual(height_status(pair), "accepted")
        for pair in ([2.5, 0], [150, 25]):
            self.assertEqual(height_status(pair), "accepted")

    def test_default_does_not_open_nc_data_or_add_unmatched_polygon(self):
        p = box(0, 0, 10, 10)
        b = city(1, p)
        city_data = {"buildings": [b]}
        records = [polygon("hit", p), polygon("near", box(11, 0, 20, 10)), polygon("distant", box(80, 0, 90, 10))]
        with patch("gba_match.cache_read", return_value={"records": records}) as read:
            r = apply_gba(city_data, ORIGIN, {})
            read.assert_called_once_with(FOOTPRINTS, ODBL)
        self.assertEqual(len(city_data["buildings"]), 1)
        self.assertNotIn("gba_var", b)
        self.assertEqual([x["id"] for x in r.unmatched_polygons], ["distant"])
        self.assertNotIn("height", r.unmatched_polygons[0])

    def test_beam_envelope_not_centroid_and_no_bridges_across_gaps(self):
        rows = [{"segment_id_beg": i, "segment_id_end": i+4, "longitude": x, "latitude": 0}
                for i, x in ((5, 0), (10, 100), (60, 1000))]
        beams = list(envelopes(rows, lambda x, y: (x, y)))
        first = beams[0][1].buffer(7, cap_style="flat")
        self.assertTrue(first.intersects(box(40, 3, 45, 5)))
        self.assertFalse(first.intersects(box(60, 3, 65, 5)))
        self.assertIsNone(beams[-1][1])


if __name__ == "__main__":
    unittest.main()
