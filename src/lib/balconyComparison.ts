import type { ApartmentSlot, PlanMode, Plot1961 } from '../types';

export const COMPARISON_LETTERS = ['A', 'B'] as const;
export type ComparisonLetter = typeof COMPARISON_LETTERS[number];
export interface BalconyBookmark {
  plot: string;
  aptId: string;
  plan: PlanMode;
}
export type ComparisonSlots = Record<ComparisonLetter, BalconyBookmark | null>;
export type ComparisonTrip =
  | { kind: 'browse'; seq: number; aspect: 'balcony_west' | 'balcony_east'; fov:number }
  | { kind: 'resume'; seq: number };

/** Unlike a bare balcony preset, a bookmark must never fall back to another floor. */
export function resolveComparisonSlot(bookmark: BalconyBookmark | null, plan: PlanMode, plots: readonly Plot1961[]) {
  if (!bookmark || bookmark.plan !== plan) return undefined;
  const found = plots.filter(p => p.plot === bookmark.plot)
    .flatMap(p => p.apartments.filter(a => a.plot === bookmark.plot && a.id === bookmark.aptId));
  return found.length === 1 ? found[0] : undefined;
}

export function validatedComparisonSlots(slots: ComparisonSlots | undefined, plan: PlanMode, plots: readonly Plot1961[]): ComparisonSlots {
  const result: ComparisonSlots = {A:null,B:null};
  for (const letter of COMPARISON_LETTERS) {
    const pin = slots?.[letter];
    if (pin && resolveComparisonSlot(pin,plan,plots) && !(result.A?.plot === pin.plot && result.A.aptId === pin.aptId))
      result[letter] = pin;
  }
  return result;
}

export function isBookmarked(bookmark: BalconyBookmark | null, apt: ApartmentSlot | undefined, plan: PlanMode) {
  return !!bookmark && !!apt && bookmark.plan === plan && bookmark.plot === apt.plot && bookmark.aptId === apt.id;
}
