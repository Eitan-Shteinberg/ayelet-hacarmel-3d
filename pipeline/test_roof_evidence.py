import hashlib
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np
from shapely.geometry import Point, Polygon, box
import tifffile

from roof_evidence import RoofPhoto, annotate_roofs
from roof_evidence_west import _audit


ORIGIN = {"E0": 198193, "N0": 739794}
W, N = ORIGIN["E0"], ORIGIN["N0"]
META = {"source": "synthetic test only", "attribution": "test", "rights_reference": "test fixture",
        "license": "CC0-1.0", "offline_processing_and_public_derivatives": True,
        "cloud_free_true_ortho_rgb": True, "native_gsd_m": .5, "registration_error_m": .7,
        "acquisition_date": "2025-02-01", "file": "synthetic.tif"}
FOOT = box(2, -18, 18, -2)


def photo(pixels, **overrides):
    return RoofPhoto(pixels, 2039, W, N, .5, .5, None, {**META, **overrides})


def b(poly=FOOT, height=11.5, **override):
    return {"ring": list(poly.exterior.coords), "holes": [list(h.coords) for h in poly.interiors],
            "height_m": height, "btype": "yes", **override}


class RoofEvidenceTests(unittest.TestCase):
    def test_actual_geotiff_tiepoint_and_acquisition_verified_before_classification(self):
        pixels = np.full((40, 40, 3), [177, 107, 68], dtype=np.uint8)
        # Nonzero raster tiepoint prevents an accidental assumption that i=j=0.
        tags = [(33550, "d", 3, (.5, .5, 0), False), (33922, "d", 6, (2, 3, 0, W+1, N-1.5, 0), False),
                (34735, "H", 16, (1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 2039), False)]
        buf = io.BytesIO()
        tifffile.imwrite(buf, pixels, photometric="rgb", metadata=None, extratags=tags)
        data = buf.getvalue()
        meta = {**META, "sha256": hashlib.sha256(data).hexdigest()}
        real_open, opened = Path.open, []

        def mock_open(path, *args, **kwargs):
            if path.name == "test-manifest.json":
                return io.StringIO(json.dumps(meta))
            if path.name == "synthetic.tif":
                opened.append(True)
                return io.BytesIO(data)
            return real_open(path, *args, **kwargs)

        with patch.object(Path, "open", mock_open):
            roof = b()
            result = annotate_roofs([roof], ORIGIN, manifest_path="test-manifest.json")
            self.assertEqual((roof["orthophoto_roof_color"], result["classified"]), ("terracotta", 1))
            self.assertEqual(result["photo"]["sha256"], meta["sha256"])
            meta["offline_processing_and_public_derivatives"] = False
            with self.assertRaisesRegex(ValueError, "verified grant"):
                annotate_roofs([roof], ORIGIN, manifest_path="test-manifest.json")
            self.assertEqual(len(opened), 1, "unlicensed source must not even be opened")
            meta.update(offline_processing_and_public_derivatives=True, sha256="0"*64)
            with self.assertRaisesRegex(ValueError, "hash"):
                RoofPhoto.load("test-manifest.json")

    def test_classification_erodes_edges_and_courtyards_and_respects_final_height(self):
        # Grey outer ground and terracotta courtyard would dominate a bounding-box sampler.
        outer = box(1, -19, 19, -1)
        hole = box(6, -13, 13, -6)
        ring = Polygon(outer.exterior.coords, [hole.exterior.coords])
        pixels = np.full((40, 40, 3), [170, 102, 65], dtype=np.uint8)
        from shapely import contains_xy
        row, col = np.indices((40, 40))
        eligible = contains_xy(ring.buffer(-1.49), (col+.5)*.5, -(row+.5)*.5)
        for color, expected in [([214, 208, 202], "light_flat"), ([133, 129, 125], "grey_flat")]:
            pixels[eligible] = color
            roof, tall, mapped = b(ring), b(ring, 11.51), b(ring, roof_shape="dome")
            with patch.object(RoofPhoto, "load", return_value=photo(pixels, sha256="1"*64)):
                summary = annotate_roofs([roof, tall, mapped], ORIGIN, manifest_path="synthetic")
            self.assertEqual(roof["orthophoto_roof_color"], expected)
            self.assertEqual(tall["orthophoto_roof_color"], expected)
            self.assertNotIn("orthophoto_roof_color", mapped)
            self.assertEqual(summary["decisions_before_mesh"],
                             {"classified": 2, "mapped_shape_precedence": 1})
            self.assertEqual(annotate_roofs([roof], ORIGIN)["classified"], 0)
            self.assertNotIn("orthophoto_roof_color", roof)
        pixels[:]=[177,107,68]
        tall=b(ring,18)
        with patch.object(RoofPhoto,"load",return_value=photo(pixels,sha256="1"*64)):
            result=annotate_roofs([tall],ORIGIN,manifest_path="synthetic")
        self.assertNotIn("orthophoto_roof_color",tall)
        self.assertEqual(result["decisions_before_mesh"],{"warm_colour_on_multi_storey_not_used":1})

    def test_abstains_on_shadow_mixing_masking_coverage_and_too_few_native_pixels(self):
        from shapely.affinity import translate
        p = translate(FOOT, W, N)
        pixels = np.full((40, 40, 4), [177, 107, 68, 255], dtype=np.uint8)
        raster = photo(pixels)
        self.assertEqual(raster.classify(translate(p, -15, 0))[1], "partial_or_outside_crop")
        self.assertEqual(raster.classify(box(W+5, N-10, W+10, N-5))[1], "insufficient_native_support")
        pixels[:, 20:, :3] = [220, 220, 220]
        self.assertEqual(raster.classify(p), (None, "mixed_or_ambiguous_colour"))
        pixels[:, :, :3] = [37, 33, 32]
        self.assertIsNone(raster.classify(p)[0])
        pixels[:, :, :3] = [202, 202, 202]
        pixels[12:28, :, 3] = 0
        self.assertEqual(raster.classify(p), (None, "insufficient_valid_support"))
        pixels[:, :, 3] = 255
        raster.nodata = 202
        self.assertEqual(raster.classify(p), (None, "insufficient_valid_support"))

    def test_no_automatic_additions_from_overlaps_exclusions_or_corroboration(self):
        polys = [box(x, 2, x+7, 10) for x in range(0, 80, 10)]
        checks = [(Point(63, 6), Point(68, 6), 56), (Point(73, 6), Point(74, 6), 55)]
        result = _audit(polys, box(-1, -1, 79, 11), box(-1, -1, 75, 11).union(polys[-1]),
                        polys[1], [polys[2]], [polys[3]],
                        checks, [Point(3, 5)])
        self.assertEqual(result["protected_plan_or_buffer"], 1)
        self.assertEqual(result["construction_nonstanding_or_nonresidential_area"], 1)
        self.assertEqual(result["already_mapped_overlap_or_within_2m"], 1)
        self.assertEqual(result["no_independent_completion_point"], 2)
        self.assertEqual(result["address_label_only_no_completed_building"], 1)
        self.assertEqual(result["no_unique_exact_address_corroboration"], 1)
        self.assertEqual(result["independent_evidence_requires_current_outline_review"], 1)


if __name__ == "__main__":
    unittest.main()
