import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { duskEmission, lampGeometries, stoneWalkGeometry, type Infrastructure } from './infrastructureGeometry';

describe('proposed infrastructure render envelopes', () => {
  it('keeps the complete pole and head inside the audited clearance, and dims the LED in daylight', () => {
    for (const g of lampGeometries()) {
      const p = g.getAttribute('position');
      const maxRadius = Math.max(...Array.from({ length: p.count }, (_, i) => Math.hypot(p.getX(i), p.getZ(i))));
      expect(maxRadius).toBeLessThan(.94);
      g.dispose();
    }
    expect(duskEmission(-5)).toBeGreaterThan(duskEmission(0));
    expect(duskEmission(0)).toBeGreaterThan(duskEmission(4));
    expect(duskEmission(7)).toBe(0);
  });

  it('keeps every rail, side skirt and tread inside the serialized pedestrian strip', () => {
    const data: Infrastructure = JSON.parse(readFileSync(resolve('public', 'data', 'proposed-infrastructure.json'), 'utf8'));
    const [west, east] = data.walk.edges;
    const ring = [west[0], east[0], east[1], west[1]];
    const g = stoneWalkGeometry(data.walk), p = g.getAttribute('position');
    let min = Infinity;
    for (let i = 0; i < p.count; i++) {
      for (let j = 0; j < 4; j++) {
        const [x, n] = ring[j], next = ring[(j+1)%4];
        const ex = next[0]-x, en = next[1]-n;
        const inward = (ex*(-p.getZ(i)-n) - en*(p.getX(i)-x)) / Math.hypot(ex, en);
        min = Math.min(min, inward);
      }
    }
    expect(min).toBeGreaterThan(-.00001);
    g.dispose();
  });
});
