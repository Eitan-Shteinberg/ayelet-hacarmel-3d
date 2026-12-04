import unittest

import numpy as np
import trimesh

from terrain_checks import Surface, check_grades, check_topology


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


if __name__ == "__main__":
    unittest.main()
