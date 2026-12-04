import type { ApartmentSlot } from '../types';

/** Slots belong to the active plan; never substitute an apartment from a twin building. */
export function balconyEntrySlot(slots: readonly ApartmentSlot[], building: string, selectedId: string | null): ApartmentSlot | undefined {
  const buildingSlots = slots.filter((slot) => slot.building === building);
  return buildingSlots.find((slot) => slot.id === selectedId)
    ?? buildingSlots.filter((slot) => slot.primary_aspect === 'W')
      .sort((a, b) => b.floor - a.floor || a.id.localeCompare(b.id))[0];
}

export function adjacentBalconySlot(slots: readonly ApartmentSlot[], current: ApartmentSlot, direction: 1 | -1): ApartmentSlot | undefined {
  const candidates = slots.filter((s) => s.building === current.building && (s.floor - current.floor) * direction > 0);
  return candidates.sort((a, b) => (a.floor - b.floor) * direction
    || Number(b.wing === current.wing) - Number(a.wing === current.wing)
    || a.id.localeCompare(b.id))[0];
}
