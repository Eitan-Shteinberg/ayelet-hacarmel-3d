import type { LayerVisibility, TerrainMode, VisualStyle } from '../types';

/** Availability is temporary; the user's proposed-mode layer choices remain unchanged. */
export function availableLayer(key: keyof LayerVisibility, mode: TerrainMode, style: VisualStyle) {
  return mode === 'proposed' || key === 'osmExisting' || key === 'trees' ||
    (style === 'zoning' && (key === 'plotBadges' || key === 'contextBadges'));
}
