import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { BuildingBounds, Project1961Data } from '../types';
import { balconyBays, bayFinishes, boxParts, commonAreaFinishes, facadeDetails, garageAprons, greenRoofDetails, prototypeFamily } from './buildingGeometry';

const projects = ['1961', '1960'].map(id =>
  JSON.parse(readFileSync(resolve('public', 'data', `project${id}-architecture.json`), 'utf8')) as Project1961Data);
const volume = (s: BuildingBounds) => (s.u1-s.u0)*(s.v1-s.v0)*(s.y1-s.y0);

describe('architecture render geometry', () => {
  it('cuts only the actual intersection at the back of affected twin apartments', () => {
    let count = 0;
    for (const variant of [projects[0], projects[0].sheves_scenario!]) {
      for (const b of variant.plots.find(p => p.plot === '1')!.buildings) {
        const bay = b.volumes.find(v => v.garage)!;
        const cut = { ...bay, y1: bay.y1! };
        for (const v of b.volumes.filter(v => v.garage_recess)) {
          expect(v.garage_recess).toMatchObject(Object.fromEntries(
            (['u0','u1','v0','v1','y0','y1'] as const).map(k => [k, cut[k]])));
          const slab = { ...v, y0: v.y0+.03, y1: v.y1!-.03 };
          const intersection = (a: BuildingBounds) => Math.max(0, Math.min(a.u1,cut.u1)-Math.max(a.u0,cut.u0))*
            Math.max(0, Math.min(a.v1,cut.v1)-Math.max(a.v0,cut.v0))*Math.max(0, Math.min(a.y1,cut.y1)-Math.max(a.y0,cut.y0));
          const parts = boxParts(slab, v.garage_recess);
          expect(parts.every(p => intersection(p) === 0)).toBe(true);
          expect(parts.reduce((s,p) => s+volume(p), 0)).toBeCloseTo(volume(slab)-intersection(slab), 7);
          expect(parts.some(p => p.u0 === slab.u0)).toBe(true);
          count++;
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(4);
  });

  it('keeps real O16 planted-area geometry on the podium, outside occupied rooms in both layouts', () => {
    for (const variant of [projects[1], projects[1].sheves_scenario!]) {
      for (const b of variant.plots.flatMap(p => p.buildings)) {
        const roof = b.volumes.find(v => v.kind === 'podium_green_roof')!;
        const details = greenRoofDetails(roof, b.volumes);
        expect(details.length).toBeGreaterThan(0);
        for (const [u,y,v,du,dy,dv] of details) {
          expect(u-du/2).toBeGreaterThanOrEqual(roof.u0-.001);
          expect(u+du/2).toBeLessThanOrEqual(roof.u1+.001);
          expect(v-dv/2).toBeGreaterThanOrEqual(roof.v0-.001);
          expect(v+dv/2).toBeLessThanOrEqual(roof.v1+.001);
          expect(y-dy/2).toBeGreaterThanOrEqual(roof.y0-.001);
          for (const s of b.volumes.filter(s => s.kind === 'unit_slab' && s.floor === 1)) {
            expect(u+du/2 <= s.u0+.001 || u-du/2 >= s.u1-.001 ||
              v+dv/2 <= s.v0+.001 || v-dv/2 >= s.v1-.001).toBe(true);
          }
        }
      }
    }
  });

  it('gives each family its own façade profile without changing structural shells', () => {
    const seen = new Map<string,string>();
    for (const project of projects) for (const p of project.plots) for (const b of p.buildings) {
      const family = prototypeFamily(b.prototype), s = b.volumes.find(v => v.kind === 'unit_slab' && v.floor === b.floors)!;
      const details = facadeDetails(family,s);
      expect(details.length).toBeGreaterThan(0);
      expect(details.length).toBeLessThanOrEqual(4);
      expect(details.some(([u]) => u > s.u1)).toBe(true);
      expect(details.every(([,y,,du,dy,dv]) => Math.min(du,dy,dv)>0 && y > s.y0 && y < s.y1!)).toBe(true);
      seen.set(family, details.map((d) => `${d[6]}:${d[3]}`).join(','));
    }
    expect(new Set(seen.values()).size).toBe(4);
  });

  it('separates the living slider from a smaller shuttered bedroom and keeps finish geometry bounded', () => {
    let largest = 0;
    for (const project of projects) for (const v of [project,project.sheves_scenario!]) for (const p of v.plots) for (const b of p.buildings) {
      const family = prototypeFamily(b.prototype);
      for (const slab of b.volumes.filter(s => s.kind === 'unit_slab')) {
        const bays = balconyBays(family,slab);
        for (const bay of bays) {
          expect(bay.doorW/(bay.hi-bay.lo)).toBeGreaterThanOrEqual(.5-1e-10);
          expect(bay.doorW/(bay.hi-bay.lo)).toBeLessThanOrEqual(.60);
          expect(Math.abs(bay.doorV-bay.bedV) - (bay.doorW+bay.bedW)/2).toBeGreaterThan(.1);
        }
        const detail = bayFinishes(family,slab);
        expect(detail.every(([,y,,du,dy,dv]) => Math.min(du,dy,dv)>0 && y > slab.y0 && y < slab.y1!)).toBe(true);
        largest = Math.max(largest,detail.length);
      }
      const roof = b.volumes.find(v => v.kind === 'vault_roof')!;
      expect(commonAreaFinishes(family,roof,b)).toHaveLength(2);
      if (family === 'E' || family === 'B')
        expect(commonAreaFinishes(family,b.volumes.find(v => v.garage)!,b)).toHaveLength(2);
      if (family === 'A') expect(commonAreaFinishes(family,b.volumes.find(v => v.kind === 'core')!,b).length).toBeGreaterThan(0);
    }
    expect(largest).toBeLessThan(56);
  });

  it('batches the audited landings with sky-facing winding on both east and west mouths', () => {
    for (const project of projects) for (const v of [project,project.sheves_scenario!]) {
      const buildings = v.plots.flatMap(p => p.buildings), batch = garageAprons(buildings);
      const indices = batch.getIndex()!, pos = batch.getAttribute('position');
      let firstTriangle = 0;
      for (const b of buildings) {
        const garage = b.volumes.find(s => s.garage)!, rows = garage.garage!.stations.length;
        const points = [0,1,2].map(k => new Vector3().fromBufferAttribute(pos,indices.getX(firstTriangle*3+k)));
        expect(points[0].y).toBeCloseTo(garage.y0, 3);
        expect(points[1].sub(points[0]).cross(points[2].sub(points[0])).y).toBeGreaterThan(0);
        firstTriangle += (rows-1)*20 + 12; // per row: 4 pavement + 6 cheek quads; at end: 2 cheek + 4 toe quads
      }
      expect(firstTriangle*3).toBe(indices.count);
      expect(Number.isFinite(batch.boundingSphere?.radius)).toBe(true);
      batch.dispose();
    }
  });
});
