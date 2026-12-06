import csv
import io
from pathlib import Path
import unittest

import numpy as np

from elevation_audit import FOLDS, OUT, WORK, build_summary, held_out, metrics, surface_stats, survey_summary
import json
from elevation_sources import FIELDS, parse_csv


class ElevationAuditTests(unittest.TestCase):
    def test_block_has_no_access_to_its_own_heights(self):
        xy = np.array([(x, y) for x in range(-120, 121, 12) for y in range(0, 121, 12)])
        z = 10 + np.sin(xy[:, 0] / 50) + xy[:, 1] / 10
        bg = np.zeros(len(z))
        fold, _, before = held_out(xy, z, bg)
        self.assertEqual(len(np.unique(fold)), FOLDS)
        for block in np.unique(xy // 50, axis=0):
            self.assertEqual(len(np.unique(fold[((xy // 50) == block).all(axis=1)])), 1)
        validation = fold == 2
        altered = z + 30 * validation
        _, _, after = held_out(xy, altered, bg)
        np.testing.assert_allclose(after[validation] + altered[validation], before[validation] + z[validation])

    def test_csv_requires_verified_terrain_field_and_granule_identity(self):
        name = "ATL08_20190131195921_05250206_007_01.h5"
        row = (10, 14, 35.01, 32.75, 140., 1.2, "3.4028234663852886E38", "", 525, "gt1l", name)
        text = io.StringIO()
        csv.writer(text).writerows((FIELDS, row))
        result = parse_csv(text.getvalue(), name, 525)
        self.assertEqual(result[0][4:8], [140., 1.2, None, None])
        for invalid in (text.getvalue().replace("h_te_best_fit", "h_te_interp"),
                        text.getvalue().replace("_007_", "_006_"),
                        text.getvalue().replace("35.01", "36.01")):
            with self.assertRaises(ValueError):
                parse_csv(invalid, name, 525)

    def test_canopy_strata_and_signed_errors_exclude_missing_heights(self):
        # A mapped forest class cannot substitute for measured canopy height.
        # Third row lies outside the mesh; missing canopy is not zero.
        model = np.array([11., 12., np.nan, 10., 7.])
        result = surface_stats(model, np.repeat(10., 5), np.ones(5, bool),
                               np.array([1., 5., 12., 2., np.nan]),
                               np.array([True, True, True, True, False]), np.array([0, 1, 0, 1, 1]),
                               np.array([525, 228]))
        self.assertEqual(result["low_canopy"], metrics([1]))
        self.assertEqual(result["forest"], metrics([2]))
        self.assertEqual(result["all"], metrics([1, 2, 0, -3]))
        self.assertEqual(result["canopy_pearson"]["n"], 3)
        self.assertIsNone(metrics([])["median_bias_m"])

    def test_offline_fold_evidence_accounts_for_every_spot(self):
        result = survey_summary(Path(__file__).with_name("no-work-cache"), False)
        self.assertEqual(sum(result["fold_sizes"]), 1736)
        self.assertEqual(result["supported"]["n"] + result["outside_support"]["n"], 1736)
        self.assertEqual(result["supported"]["n"], 1492)
        self.assertAlmostEqual(result["all"]["rmse_m"], 1.728, places=3)

    def test_independent_segments_overlap_each_shipped_surface_and_reproduce_summit(self):
        terrain = json.loads((OUT / "scene-metadata.json").read_bytes())["terrain"]
        audit = build_summary(OUT, terrain, WORK)
        atlas = audit["atl08"]
        self.assertEqual((atlas["observed_rgts"], atlas["bbox_segments"]), ([228, 525, 670], 569))
        self.assertEqual(atlas["on_land_mesh_segments"], sum(s["all"]["n"] for s in atlas["surfaces"].values()))
        for s in atlas["surfaces"].values():
            self.assertGreater(s["all"]["n"], 0)
            self.assertLess(abs(s["all"]["median_bias_m"]), 5)  # catches missing/reversed ~20 m geoid
        self.assertIsNone(atlas["surfaces"]["crest"]["low_canopy"]["median_bias_m"])
        self.assertEqual(len(audit["road_controls"]["rows"]), 7)
        self.assertAlmostEqual(audit["summit"]["difference_m"], -10.678, places=2)


if __name__ == "__main__":
    unittest.main()
