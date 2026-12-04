import importlib
import unittest

import numpy as np

from terrain_fusion import SurveyResiduals


class RidgeModel(importlib.import_module("03_build_terrain").HybridElevationModel):
    def sample_dem_grid(self, x, n):
        return 40.0 + 140.0*np.maximum(0., 1.-np.abs(x)/100.)


class SurveyFusionTests(unittest.TestCase):
    def test_valley_to_valley_chord_does_not_replace_dem_ridge(self):
        # Two dense patches lie on valley floors on opposite sides of a ridge.
        xy = np.array([(x, y) for x in (-150., -130., 130., 150.) for y in (0., 20., 40.)])
        delta = np.where(xy[:, 0] < 0, 3., -2.)
        pts = np.column_stack((xy, 40.+delta))
        model = RidgeModel(pts, {"elev": None, "lons": None, "lats": None})
        self.assertTrue((~model.survey.valid).any())
        np.testing.assert_allclose(model.sample_existing_grid(*xy.T), pts[:, 2])
        x = np.array([-140., -80., 0., 80., 140.])
        n = np.full_like(x, 10.)
        z = model.sample_existing_grid(x, n)
        dz = z-model.sample_dem_grid(x, n)
        np.testing.assert_allclose(dz[[0, 2, 4]], [3., 0., -2.])
        self.assertEqual(z[2], 180.)  # A hull interpolation would put the ridge near 40 m.
        self.assertTrue(0 < dz[1] < 3 and -2 < dz[3] < 0)

    def test_linear_residual_reaches_edge_continuously_then_fades(self):
        xy = np.array([[0., 0.], [10., 0.], [0., 10.]])
        f = SurveyResiduals(xy, np.array([0., 2., 4.]))
        dz = f.sample(np.array([[2., 3.], [5., 1e-5], [5., -1e-5], [5., -100.], [5., -150.]]))
        self.assertAlmostEqual(dz[0], 1.6)
        np.testing.assert_allclose(dz[1:3], 1., atol=1e-5)
        np.testing.assert_array_equal(dz[3:], 0.)


if __name__ == "__main__":
    unittest.main()
