from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
import trimesh

from vegetation import (
    Cover, MAQUIS, OSM_GREEN, PINE, WC_SCRUB, WC_TREE, _grounding_audit, _overlapping_crowns, _ridge_audit,
)

SOURCE_MAP = Path(__file__).with_name("work") / "worldcover-local.npz"


class VegetationTests(unittest.TestCase):
    def test_ridge_audit_distinguishes_a_missing_stand_from_unmapped_ground(self):
        x, n = np.arange(225, 800, 10), np.arange(-645, 650, 10)
        xx, nn = np.meshgrid(x, n)
        classes = np.where(nn > 0, 10, 20)
        classes[(xx < 320) & (nn < -325)] = 60  # intentionally bare
        cover = SimpleNamespace(xs=x, ns=n, classes=classes, dx=10, dn=10)
        mapped = (classes != 60) & (np.indices(classes.shape)[0] % 5 == 0)
        x, n = xx[mapped], nn[mapped]
        species = np.where(n > 0, PINE, MAQUIS)
        source = np.where(n > 0, WC_TREE, WC_SCRUB)
        self.assertEqual(_ridge_audit(x, n, species, source, cover)[1], [])

        # A dense adjacent grove or unrelated park trees must not compensate
        # for the missing stand north of the old site edge.
        source[(x >= 320) & (x < 420) & (n >= 325)] = OSM_GREEN
        _, errors = _ridge_audit(x, n, species, source, cover)
        self.assertIn("Gap in mapped pine at X=320..420, N=325..650", errors)

    @unittest.skipUnless(SOURCE_MAP.exists(), "optional WorldCover source window is not on disk")
    def test_asset_only_density_denominators_match_worldcover_pixels(self):
        empty = np.empty(0)
        from_raster = _ridge_audit(empty, empty, empty, empty, Cover(SOURCE_MAP))
        self.assertEqual(_ridge_audit(empty, empty, empty, empty, None), from_raster)

    def test_root_check_uses_both_terrain_modes_and_actual_regional_faces(self):
        def face(vertices):
            return trimesh.Trimesh(vertices=vertices, faces=[[0, 1, 2]], process=False)

        meshes = {
            "terrain-site-proposed": face([[0, 8, 0], [3, 14, 0], [0, 20, -3]]),
            "terrain-site-existing": face([[0, 5, 0], [3, 8, 0], [0, 11, -3]]),
            "terrain-regional": face([[5, 5, 0], [9, 13, -2], [5, 15, -5]]),
        }
        x, n = np.array([1., 6., 4.]), np.array([1., 2., 1.])
        roots = [[1, 14, -1, 2, 5, PINE, WC_TREE, 8],
                 [6, 10, -2, 2, 5, PINE, WC_TREE],
                 [4, 9, -1, 2, 5, PINE, WC_TREE]]  # inside overall bounds, not on any face
        with patch("vegetation.trimesh.load", side_effect=lambda path, **_: meshes[path.stem]):
            report = _grounding_audit(roots, x, n, Path("."))
            for mode in ("proposed", "existing"):
                self.assertEqual(report[mode]["off_ground"], 0)
                self.assertEqual(report[mode]["missing_surface"], 1)
            roots[0].pop()  # a proposed-only root now floats above existing terrain
            report = _grounding_audit(roots, x, n, Path("."))
            self.assertEqual(report["existing"]["off_ground"], 1)
            self.assertEqual(report["proposed"]["off_ground"], 0)

    def test_audit_distinguishes_touching_from_interpenetrating_crowns(self):
        x = np.array([0., 2., 4.9])
        n = np.zeros(3)
        self.assertEqual(_overlapping_crowns(x, n, np.array([1., 1., 2.])), 2)


if __name__ == "__main__":
    unittest.main()
