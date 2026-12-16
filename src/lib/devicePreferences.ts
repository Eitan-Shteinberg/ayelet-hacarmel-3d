import { useSyncExternalStore } from 'react';

const REDUCE = '(prefers-reduced-motion: reduce)';
const media = () => typeof window === 'undefined' ? undefined : window.matchMedia?.(REDUCE);
const off = () => false;
export const prefersReducedMotion = () => media()?.matches === true;
function watchMotion(notify: () => void) {
  const query = media();
  if (query?.addEventListener) {
    query.addEventListener('change', notify);
    return () => query.removeEventListener('change', notify);
  }
  query?.addListener?.(notify);
  return () => query?.removeListener?.(notify);
}
export const useReducedMotion = () => useSyncExternalStore(watchMotion, prefersReducedMotion, off);

type Network = Partial<EventTarget> & { saveData?: boolean; effectiveType?: string };
function connection() {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & {connection?: Network}).connection : undefined;
}
export const savesData = () => connection()?.saveData === true;
export function constrainedConnection() {
  const net = connection();
  return net?.saveData === true || net?.effectiveType === '2g' || net?.effectiveType === 'slow-2g';
}
function watchNetwork(notify: () => void) {
  const net = connection();
  net?.addEventListener?.('change', notify);
  return () => net?.removeEventListener?.('change', notify);
}
export const useConstrainedConnection = () => useSyncExternalStore(watchNetwork, constrainedConnection, off);
export const useSaveData = () => useSyncExternalStore(watchNetwork, savesData, off);
