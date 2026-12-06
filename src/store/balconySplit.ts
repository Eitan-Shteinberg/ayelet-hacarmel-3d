import { create } from 'zustand';
import { resolveComparisonSlot, type ComparisonSlots } from '../lib/balconyComparison';
import type { PlanMode, Plot1961, SightlineResult } from '../types';
import { useAppStore } from './useAppStore';

export const MIN_WIPE = 15, MAX_WIPE = 85;
export function resolveSplit(slots: ComparisonSlots, plan: PlanMode, plots: readonly Plot1961[]) {
  const a = resolveComparisonSlot(slots.A, plan, plots), b = resolveComparisonSlot(slots.B, plan, plots);
  return a && b && a.id !== b.id ? [a, b] as const : null;
}

type Evidence = readonly [SightlineResult | null, SightlineResult | null];
interface SplitState {
  pair: ComparisonSlots | null;
  wipe: number;
  evidence: Evidence | null;
}
export const useBalconySplit = create<SplitState>(() => ({ pair: null, wipe: 50, evidence: null }));

export function closeSplit() {
  if (useBalconySplit.getState().pair) useBalconySplit.setState({ pair: null, wipe: 50, evidence: null });
}

export function startSplit(plots: readonly Plot1961[]) {
  const s = useAppStore.getState();
  if (s.chooserOpen || !s.cameraPreset.startsWith('balcony') || !resolveSplit(s.comparisonSlots, s.planMode, plots)) return;
  if (s.sunsetPlayback === 'playing') s.toggleSunsetPlayback();
  useBalconySplit.setState({ pair: s.comparisonSlots, wipe: 50, evidence: null });
}

export function setSplitWipe(value: number) {
  if (Number.isFinite(value)) useBalconySplit.setState({ wipe: Math.max(MIN_WIPE, Math.min(MAX_WIPE, Math.round(value))) });
}

// The pair belongs to this inspection, not to a URL, plan or future balcony visit.
useAppStore.subscribe((s, prev) => {
  if (!useBalconySplit.getState().pair) return;
  if (s.comparisonSlots !== prev.comparisonSlots || s.planMode !== prev.planMode || s.chooserOpen ||
      !s.cameraPreset.startsWith('balcony') || s.selectedAptId !== prev.selectedAptId ||
      s.selectedPlot !== prev.selectedPlot || s.pendingSharedPose !== prev.pendingSharedPose) closeSplit();
  else if (s.layers !== prev.layers || s.terrainMode !== prev.terrainMode || s.visualStyle !== prev.visualStyle) {
    useBalconySplit.setState({ evidence: null });
  }
});
