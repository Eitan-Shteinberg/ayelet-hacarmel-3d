import io
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import trimesh
from crest_skyline import Skyline
from crest_sources import range_get, read_mosaic


class CrestSourceTests(unittest.TestCase):
    def test_refuses_ignored_shifted_truncated_or_changed_range_without_full_get(self):
        for status, content_range, data, tag in [
                (200, "", b"unused", '"v"'), (206, "bytes 5-7/20", b"xyz", '"v"'),
                (206, "bytes 4-6/20", b"xy", '"v"'), (206, "bytes 4-6/20", b"xyz", '"changed"')]:
            with self.subTest(status=status, span=content_range, etag=tag, bytes=len(data)):
                response = MagicMock(status_code=status, headers={"Content-Range": content_range, "ETag": tag},
                                     raw=io.BytesIO(data))
                session = MagicMock()
                session.get.return_value.__enter__.return_value = response
                with self.assertRaises(ValueError):
                    range_get(session, "source", 4, 3, '"v"')
                self.assertEqual(session.get.call_args.kwargs["headers"]["If-Match"], '"v"')
                if status != 206 or tag != '"v"' or content_range != "bytes 4-6/20":
                    self.assertEqual(response.raw.tell(), 0)

    def test_interpolates_postings_across_meridian_not_clamped_at_either_edge(self):
        # A continuous ramp: E034 ends at height 3600, E035 starts at 3601.
        def fake_range(session, url, start, size, etag=None):
            return (b"34" if "E034" in url else b"35"), '"v"', 8_000_000
        def fake_tiff(header):
            degree = int(header.read())
            tags = dict(GeographicTypeGeoKey=4326, GTRasterTypeGeoKey=2, ModelPixelScale=[1/3600]*2,
                        ModelTiepoint=[0, 0, 0, degree, 33, 0])
            page = SimpleNamespace(geotiff_tags=tags, tilewidth=1024, tilelength=1024, imagewidth=3600,
                                   imagelength=3600, is_tiled=True, samplesperpixel=1, compression=8,
                                   predictor=3, dtype=np.float32, dataoffsets=[65536]*16, databytecounts=[2]*16)
            cm = MagicMock()
            cm.__enter__.return_value = SimpleNamespace(byteorder="<", pages=[page])
            return cm
        def fake_decode(blob, *_):
            first = (3072 if blob == b"34" else 3600) + 1
            return np.broadcast_to(np.arange(first, first+1024)[None, :, None], (1024, 1024, 1))
        with patch("crest_sources.range_get", side_effect=fake_range), patch("crest_sources._decode", side_effect=fake_decode), \
                patch("crest_sources.tifffile.TiffFile", side_effect=fake_tiff), patch("crest_sources.TO_WGS84") as tf:
            tf.transform.return_value = (np.array([[35-.5/3600, 35+.5/3600]]), np.array([[32.8, 32.8]]))
            z, records = read_mosaic(None, [0, 30], [0])
        np.testing.assert_allclose(z.ravel(), [3600.5, 3601.5])
        self.assertEqual([r["tile_count"] for r in records], [1, 1])

    def test_exact_skyline_finds_narrow_triangle_crossing_between_radial_samples(self):
        surface = Skyline(trimesh.Trimesh([[300.4, 92, -1], [300.4, 92, 1], [301, 55, 0]],
                                          [[0, 1, 2]], process=False))
        angle, distance = surface.hit([0, 2, 0], 90)
        self.assertAlmostEqual(distance, 300.4)
        self.assertAlmostEqual(angle, np.degrees(np.arctan(90/300.4)))
        self.assertEqual(surface.hit([0, 2, 0], 45), (-np.inf, 0.))
