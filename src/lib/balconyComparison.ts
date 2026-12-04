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
  | { kind: 'browse'; seq: number; aspect: 'balcony_west' | 'balcony_east' }
  | { kind: 'resume'; seq: number };

/** Unlike a bare balcony preset, a bookmark must never fall back to another floor. */
export function resolveComparisonSlot(bookmark: BalconyBookmark | null, plan: PlanMode, plots: readonly Plot1961[]) {
  if (!bookmark || bookmark.plan !== plan) return undefined;
  return plots.find(p => p.plot === bookmark.plot)?.apartments.find(a => a.id === bookmark.aptId);
}

export function isBookmarked(bookmark: BalconyBookmark | null, apt: ApartmentSlot | undefined, plan: PlanMode) {
  return !!bookmark && !!apt && bookmark.plan === plan && bookmark.plot === apt.plot && bookmark.aptId === apt.id;
}
