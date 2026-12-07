import type { Building1961, BuildingVolume, Plot1961 } from '../types';

export function buildingPickOwners(plot: Plot1961, building: Building1961) {
  const slots = new Map(plot.apartments.filter(a => a.plot === plot.plot && a.building === building.code)
    .map(a => [a.id, a]));
  const units = building.volumes.flatMap(slab => {
    const apt = slab.kind === 'unit_slab' && slab.slot_id && slots.get(slab.slot_id);
    return apt ? [{ slab, apt }] : [];
  });
  // Shared surfaces open an actual dwelling nearest the street entrance, not the plot's first twin.
  const streetDistance = (height: number) => Math.abs(height - building.street_asl_m);
  const entry = units.map(({ apt }) => apt).sort((a, b) =>
    streetDistance(a.elevation_asl_m) - streetDistance(b.elevation_asl_m) || a.id.localeCompare(b.id))[0];
  return {
    entry,
    forVolume(vol: BuildingVolume) {
      if (vol.kind === 'unit_slab') return slots.get(vol.slot_id ?? '');
      if (vol.kind === 'vault_roof') {
        // Twin roof vaults can cap different wings of the same top floor.
        const u = (vol.u0 + vol.u1) / 2, v = (vol.v0 + vol.v1) / 2;
        const support = units.find(({ slab }) => slab.y1 !== undefined && Math.abs(slab.y1 - vol.y0) < .02 &&
          u >= slab.u0 && u <= slab.u1 && v >= slab.v0 && v <= slab.v1);
        if (support) return support.apt;
      }
      return entry;
    },
  };
}
