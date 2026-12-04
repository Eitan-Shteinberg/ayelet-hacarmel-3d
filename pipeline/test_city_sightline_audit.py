from collections import Counter
import unittest

import numpy as np

from city_sightline_audit import FirstHitIndex, PLANNED, TERRAIN, _cohort, nearshore_endpoint


def wall(x, z_min, z_max):
    a, b, c, d = (x, 0, z_min), (x, 10, z_min), (x, 10, z_max), (x, 0, z_max)
    return [a, b, c], [a, c, d]


class FirstHitAuditTests(unittest.TestCase):
    def test_only_first_surface_gets_credit_and_slots_deduplicate_within_variant(self):
        # Two complete city walls loaded far-first. Three rays meet planned mass first;
        # one meets terrain first. The remaining three hit the same nearer city footprint.
        index = FirstHitIndex([*wall(-30, -40, 40), *wall(-10, -20, 20),
                               *wall(-5, .35, 10), *wall(-4, -10, -1.5)],
                              [1, 1, 0, 0, PLANNED, PLANNED, TERRAIN, TERRAIN])
        blocked, affected = Counter(), Counter()
        plots = [{"ew_angle_deg": 0, "apartments": [{"balcony_world_3js": [0, 5, 0]}]}]
        coast = np.array([[-100, -100], [-100, 100]])
        for _ in range(2):  # same slot in two alternative scenes
            counts = _cohort(index, plots, coast, [-200, -200, 200, 200], lambda x, n: True,
                             [{"height_source": "class_prior"}, {"height_source": "osm_height"}], blocked, affected)
            self.assertEqual((counts["city_first"], counts["planned_first"], counts["terrain_first"]), (3, 3, 1))
            self.assertEqual(counts["city_first_by_height_source"], {"class_prior": 3})
        self.assertEqual(dict(blocked), {0: 6})
        self.assertEqual(dict(affected), {0: 2})
        self.assertIsNone(index.nearest([0, 5, 0], [-8, 5, 0]))  # ignore a footprint beyond the endpoint

    def test_unmapped_bearing_and_nonwater_endpoint_are_not_clear_rays(self):
        coast = np.array([[-100, -25], [-100, 25]])
        self.assertIsNone(nearshore_endpoint([0, 5, 0], 24, coast))
        target = nearshore_endpoint([0, 5, 0], 8, coast)
        self.assertGreater(target[2], 0)  # positive plot rotation looks south of west
        self.assertLess(target[0], -100)
        counts = _cohort(None, [{"ew_angle_deg": 8, "apartments": [{"balcony_world_3js": [0, 5, 0]}]}],
                         coast, [-200, -200, 200, 200], lambda x, n: False, [], Counter(), Counter())
        self.assertEqual((counts["missing_coast"], counts["not_mask_ocean"], counts["incomplete_fans"]), (4, 3, 1))
        self.assertEqual((counts["no_modeled_hit"], counts["city_first"]), (0, 0))


if __name__ == "__main__":
    unittest.main()
