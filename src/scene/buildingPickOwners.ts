import type { ApartmentSlot, Building1961, BuildingVolume, Plot1961 } from '../types';

export type BuildingPick = ApartmentSlot | {plot:string; building:string; id?:undefined};

export function buildingPickOwners(plot: Plot1961, building: Building1961) {
  const slots = new Map(plot.apartments.filter(a => a.plot === plot.plot && a.building === building.code)
    .map(a => [a.id, a]));
  const slabs = building.volumes.filter(vol => vol.kind === 'unit_slab');
  const shared = {plot:plot.plot, building:building.code};
  return {
    shared,
    forVolume(vol: BuildingVolume): BuildingPick {
      if (vol.kind === 'unit_slab') return slots.get(vol.slot_id ?? '') ?? shared;
      if (vol.kind === 'vault_roof') {
        // Twin roof vaults can cap different wings of the same top floor.
        const supports = slabs.filter(slab => slab.y1 !== undefined && Math.abs(slab.y1 - vol.y0) < .02 &&
          Math.min(vol.u1,slab.u1) - Math.max(vol.u0,slab.u0) > .02 &&
          Math.min(vol.v1,slab.v1) - Math.max(vol.v0,slab.v0) > .02);
        if (supports.length === 1) return slots.get(supports[0].slot_id ?? '') ?? shared;
      }
      return shared;
    },
  };
}
