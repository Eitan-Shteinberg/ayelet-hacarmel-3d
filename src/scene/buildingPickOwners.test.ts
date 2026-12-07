import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { Project1961Data } from '../types';
import { buildingPickOwners } from './buildingPickOwners';

it.each(['1960','1961'])('resolves every roof to the supporting dwelling in both active plans of project %s', id => {
  const project: Project1961Data = JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
  for (const plan of [project,project.sheves_scenario!]) for (const p of plan.plots) for (const b of p.buildings) {
    const owners = buildingPickOwners(p,b);
    for (const roof of b.volumes.filter(v => v.kind === 'vault_roof')) {
      const owner = owners.forVolume(roof);
      expect(owner).toMatchObject({plot:p.plot,building:b.code});
      const slab = b.volumes.find(v => v.kind === 'unit_slab' && v.slot_id === owner!.id)!;
      expect(slab.y1).toBeCloseTo(roof.y0,2);
      expect(Math.min(slab.v1,roof.v1) - Math.max(slab.v0,roof.v0)).toBeGreaterThan(0);
    }
    // Missing slot data must never borrow a twin's dwelling or manufacture an ID.
    const unresolved = buildingPickOwners({...p,apartments:p.apartments.filter(a => a.building !== b.code)},b);
    expect(unresolved.entry).toBeUndefined();
    expect(b.volumes.every(vol => !unresolved.forVolume(vol))).toBe(true);
  }
});
