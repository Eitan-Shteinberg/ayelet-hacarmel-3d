import json
import unittest
from pathlib import Path

import numpy as np

from infrastructure import ASSET, AUDIT_PLAN, Ground, Masks, audit, local_plan, read


class InfrastructureTests(unittest.TestCase):
    def test_triangle_overlay_finds_ridge_inside_tread(self):
        ground = Ground.__new__(Ground)
        axis = np.arange(4.)
        heights = np.zeros((4, 4))
        heights[2, 1] = 2.
        ground.grids = [(axis, axis, heights)]
        quad = np.array([[.15, .55], [2.85, .55], [2.85, 2.4], [.15, 2.4]])
        h, weights = ground.panel_samples(quad)
        self.assertAlmostEqual(max(h), 2.)
        self.assertLess(max(ground.at(*p) for p in quad), 1.)
        self.assertAlmostEqual(weights[np.argmax(h)], (1.-.15)/2.7)

    def test_audit_rejects_lamp_in_landing_and_a_floating_side(self):
        out = Path(__file__).resolve().parents[1] / "public" / "data"
        masks = Masks(out, *local_plan(read(AUDIT_PLAN)["cells"]),
                      read(out / "scene-metadata.json")["terrain"]["coastline_local_en"])
        ground = Ground(out)
        data = read(out / ASSET)
        landing = (masks.crossings.intersection(masks.parcels["501"].buffer(-1))
                   .intersection(masks.corridor.buffer(-1)).difference(masks.asphalt.buffer(1))
                   .difference(masks.junctions.buffer(1)))
        pos = next(part.representative_point() for part in landing.geoms
                   if masks.clear_solid(part.representative_point(), 1) and masks.clearance(part.representative_point()) > 1)
        self.assertGreater(masks.asphalt.distance(pos), 1)
        x, n = pos.coords[0]
        data["lamps"]["501"][0] = [x, ground.at(x, n), -n, 0]
        p = data["walk"]["panels"][4]
        p[3] = p[1] - .005
        report = {"errors": []}
        audit(data, masks, ground, report)
        issues = json.dumps(report["errors"])
        self.assertIn("violates clearance envelope", issues)
        self.assertIn("Stone panel", issues)


if __name__ == "__main__":
    unittest.main()
