import unittest

import numpy as np
import trimesh

from marine_shelf import lower_offshore_grid, pin_shoreline, SEA_SURFACE_Y
from terrain_checks import Surface, check_grades, check_marine, check_topology


def grid(lo, hi, step, hole=False):
    a = np.arange(lo, hi+step, step)
    x, n = np.meshgrid(a, a)
    verts = np.column_stack((x.ravel(), np.zeros(x.size), -n.ravel()))
    faces = []
    for r in range(len(a)-1):
        for c in range(len(a)-1):
            if hole and 0 <= a[r] < 6 and 0 <= a[c] < 6:
                continue
            i = r*len(a)+c
            faces.extend([[i, i+1, i+1+len(a)], [i, i+1+len(a), i+len(a)]])
    return trimesh.Trimesh(verts, faces, process=False)


class TerrainChecksTests(unittest.TestCase):
    def setUp(self):
        self.site = Surface(grid(0, 6, 3))
        self.regional = grid(-3, 9, 3, hole=True)

    def audit(self, mesh):
        return check_topology({"existing": self.site}, Surface(mesh),
                              (0, 0, 6, 6), (-3, -3, 9, 9), 3, 3)

    def test_detects_actual_gap_and_overlap_at_the_same_height(self):
        seams, overlap, errors = self.audit(self.regional)
        self.assertEqual(errors, [])
        self.assertEqual(overlap, 0)
        for dx in (-.25, .25):
            with self.subTest(dx=dx):
                mesh = self.regional.copy()
                x, _, z = mesh.vertices.T
                mesh.vertices[(x == 6) & (-z >= 0) & (-z <= 6), 0] += dx
                seams, overlap, errors = self.audit(mesh)
                self.assertTrue(errors)
                self.assertGreater(seams["east"]["existing"]["wrong_side_intervals"], 0)
                self.assertEqual(overlap > 0, dx < 0)

    def test_detects_t_junction_despite_perfect_area_and_heights(self):
        mesh = self.regional
        # Split one regional boundary segment, but leave the site's edge whole.
        for k, face in enumerate(mesh.faces):
            for u, v, w in (np.roll(face, i) for i in range(3)):
                a, b = mesh.vertices[[u, v]]
                if a[0] == b[0] == 6 and {a[2], b[2]} == {0, -3}:
                    mid = len(mesh.vertices)
                    mesh = trimesh.Trimesh(np.vstack([mesh.vertices, (a+b)/2]),
                                           np.vstack([np.delete(mesh.faces, k, axis=0),
                                                      [u, mid, w], [mid, v, w]]), process=False)
                    seams, overlap, errors = self.audit(mesh)
                    east = seams["east"]["existing"]
                    self.assertTrue(errors)
                    self.assertEqual((overlap, east["wrong_side_intervals"], east["max_dz_m"]), (0, 0, 0))
                    self.assertFalse(east["exact_edges"])
                    return
        self.fail("Synthetic regional mesh lacks its intended east rim")

    def test_grade_limits_follow_physical_run_and_catch_sliver_faces(self):
        site, coarse = grid(0, 3, 3), grid(0, 30, 30)
        for m in (site, coarse):
            m.vertices[:, 1] = (m.vertices[:, 0] > 0) * 13.57
        # A long, narrow collar triangle whose edge slopes are individually
        # modest but whose surface changes 4 m across a transverse 1 m run.
        collar = trimesh.Trimesh([[30, 0, 0], [60, 0, 0], [45, 4, -1]], [[0, 1, 2]], process=False)
        inc, errors = check_grades({"existing": Surface(site)}, Surface(trimesh.util.concatenate([coarse, collar])),
                                   (0, 0, 60, 30), 30)
        self.assertEqual(inc["coarse"]["axis"]["dz_m"], inc["existing"]["axis"]["dz_m"])
        self.assertLess(inc["collar"]["max_edge_grade"], 1.)
        self.assertTrue(any("existing: excessive" in e for e in errors))
        self.assertTrue(any("collar: excessive" in e for e in errors))
        self.assertFalse(any("coarse:" in e for e in errors))

    def test_shelf_meets_the_water_at_bends_without_lowering_a_low_land_cell(self):
        axis = np.arange(-90., 91., 30.)
        coast_x = np.array([-15., 15., 15., -15., -15., 15., -15.])
        coast = np.column_stack((coast_x, axis))
        dem = np.full((len(axis), len(axis)), 2., dtype=np.float32)
        dem[1, 4] = 0.  # First land vertex; elevation alone is not an ocean mask.
        wet = axis < coast_x[:, None]
        dem[wet] = 0
        shelf = lower_offshore_grid(dem, axis, coast_x)
        np.testing.assert_array_equal(shelf[~wet], dem[~wet])
        mesh = grid(-90, 90, 30)
        mesh.vertices[:, 1] = shelf.ravel()
        mesh.visual = trimesh.visual.TextureVisuals(uv=(mesh.vertices[:, [0, 2]]*[1, -1]+90)/180)
        original = mesh.vertices.copy()
        joined = pin_shoreline(mesh, axis, axis, coast_x)
        np.testing.assert_array_equal(joined.vertices[:len(original)], original)
        surface = Surface(joined)
        metrics, errors = check_marine(surface, coast)
        self.assertEqual(errors, [])
        self.assertEqual((surface.bad_edges, metrics["shore_edges"]), (0, len(axis)-1))
        self.assertAlmostEqual(surface.area2.sum()/2, 180**2)
        n = np.linspace(axis[0], axis[-1], 181)
        x = np.interp(n, axis, coast_x)
        np.testing.assert_allclose(surface.heights.sample(x, n), SEA_SURFACE_Y, atol=1e-6)
        np.testing.assert_allclose(surface.heights.sample(x-15, n), -3.4, atol=1e-5)
        shallow = joined.copy()
        shallow.vertices[np.flatnonzero(wet.ravel()), 1] = 0
        self.assertTrue(any("too close" in e for e in check_marine(Surface(shallow), coast)[1]))


if __name__ == "__main__":
    unittest.main()
