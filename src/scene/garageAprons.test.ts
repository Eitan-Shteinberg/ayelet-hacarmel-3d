import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { Project1961Data } from '../types';
import { garageAprons } from './buildingGeometry';

it('renders the audited final paving edge, including its lateral offset on oblique approaches', () => {
  let oblique = 0, partials = 0;
  for (const project of ['1961','1960']) {
    const data: Project1961Data = JSON.parse(readFileSync(resolve('public','data',`project${project}-architecture.json`),'utf8'));
    for (const variant of [data,data.sheves_scenario!]) for (const plot of variant.plots) for (const b of plot.buildings) {
      const g = b.volumes.find(v => v.garage)!.garage!, mesh = garageAprons([b]);
      const positions = mesh.getAttribute('position'), last = g.stations.length-1;
      const [u0,v0,u1,v1] = g.edges_uv[last], ca = Math.cos(b.angle_rad), sa = Math.sin(b.angle_rad);
      if (g.role === 'threshold_transition_only') partials++;
      if (g.turn_deg !== 0) oblique++;
      for (let j = 0; j < 5; j++) {
        const u = u0+(u1-u0)*j/4, v = v0+(v1-v0)*j/4;
        // The last four front-skirt quads share their upper edge with the last paved row.
        const i = j < 4 ? positions.count-16+4*j+3 : positions.count-2;
        expect(positions.getX(i)).toBeCloseTo(b.center_local[0]+u*ca-v*sa,4);
        expect(positions.getZ(i)).toBeCloseTo(-b.center_local[1]-u*sa-v*ca,4);
        expect(positions.getY(i)).toBeCloseTo(g.stations[last][j],4);
      }
      mesh.dispose();
    }
  }
  expect(oblique).toBeGreaterThan(0);
  expect(partials).toBeGreaterThan(0);
});
