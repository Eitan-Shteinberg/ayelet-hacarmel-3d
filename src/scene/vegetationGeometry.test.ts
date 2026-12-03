import { describe, expect, it } from 'vitest';
import { makeVegetationGeometry, type Species } from './vegetationGeometry';

describe('instanced vegetation prototypes', () => {
  for (const kind of [0, 1, 2, 3] as Species[]) {
    it(`fits species ${kind} inside its placement clearance with a sunlit crown`, () => {
      const geometry = makeVegetationGeometry(kind);
      const p = geometry.getAttribute('position'), c = geometry.getAttribute('color');
      const radius = Array.from({ length: p.count }, (_, i) => Math.hypot(p.getX(i), p.getZ(i)));
      const height = Array.from({ length: p.count }, (_, i) => p.getY(i));
      expect(Math.max(...radius)).toBeCloseTo(1, 5);
      expect(Math.max(...height)).toBeCloseTo(1, 5);
      expect(Math.min(...height)).toBeLessThan(0);
      const luminance = (i: number) => 0.21*c.getX(i) + 0.72*c.getY(i) + 0.07*c.getZ(i);
      const avg = (values: number[]) => values.reduce((a, b) => a+b, 0) / values.length;
      expect(avg(height.flatMap((h, i) => h > 0.8 ? [luminance(i)] : [])))
        .toBeGreaterThan(avg(height.flatMap((h, i) => h < 0.5 ? [luminance(i)] : [])));
      expect(geometry.index!.count / 3).toBeLessThanOrEqual(140);
      geometry.dispose();
    });
  }
});
