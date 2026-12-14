import type { ApartmentSlot, Project1961Data } from '../types';

/** A balcony is an exact catalog identity, not a representative floor of a plot. */
export function balconyLocation(data: Project1961Data, plotId: string | null, aptId: string | null) {
  const matches = aptId ? data.plots.filter(p => plotId === null || p.plot === plotId)
    .flatMap(plot => plot.apartments.filter(a => a.plot === plot.plot && a.id === aptId).map(apt => ({plot, apt}))) : [];
  return matches.length === 1 ? matches[0] : {plot:undefined, apt:undefined};
}

/** Slots belong to the active plan; never substitute an apartment from a twin building. */
export function balconyEntrySlot(slots: readonly ApartmentSlot[], building: string, selectedId: string | null): ApartmentSlot | undefined {
  const buildingSlots = slots.filter((slot) => slot.building === building);
  return buildingSlots.find((slot) => slot.id === selectedId)
    ?? buildingSlots.filter((slot) => slot.primary_aspect === 'W')
      .sort((a, b) => b.floor - a.floor || a.id.localeCompare(b.id))[0];
}

export function adjacentBalconySlot(slots: readonly ApartmentSlot[], current: ApartmentSlot, direction: 1 | -1): ApartmentSlot | undefined {
  const candidates = slots.filter((s) => s.plot === current.plot && s.building === current.building &&
    s.wing === current.wing && s.floor === current.floor + direction);
  return candidates.length === 1 ? candidates[0] : undefined;
}
