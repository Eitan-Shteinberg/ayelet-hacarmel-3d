import type { LayerVisibility, TerrainMode } from '../types';

export type Coast = [east: number, north: number][];
export const SEA_SURFACE_Y = 0.05; // Render just above zero-elevation DSM water cells.
export const FAN_DEGREES = [-24, -16, -8, 0, 8, 16, 24];

/** Intersect a westward bearing with mapped segments, never extrapolating beyond coverage. */
export function nearshoreTarget(x: number, z: number, degrees: number, coast: Coast, centerDeg = 0) {
  const a = (centerDeg + degrees) * Math.PI / 180;
  const dx = -Math.cos(a), dn = -Math.sin(a);
  let distance = Infinity;
  for (let i = 1; i < coast.length; i++) {
    const [ex, en] = coast[i - 1];
    const sx = coast[i][0] - ex, sn = coast[i][1] - en;
    const det = dx * sn - dn * sx;
    if (Math.abs(det) < 1e-8) continue;
    const t = ((ex - x) * sn - (en + z) * sx) / det;
    const u = ((ex - x) * dn - (en + z) * dx) / det;
    if (t > 0 && u >= 0 && u <= 1) distance = Math.min(t, distance);
  }
  if (!Number.isFinite(distance)) return null;
  const offshore = distance + 60; // Two GLO-30 cells seaward, not a ray to the horizon.
  return { point: [x + dx * offshore, SEA_SURFACE_Y, z - dn * offshore] as [number, number, number], distance,
    bearingDeg: (270 - centerDeg - degrees + 360) % 360 };
}

export function requiredOccluders(layers: LayerVisibility, terrain: TerrainMode) {
  const keys = [`site-${terrain}`, 'terrain-regional'];
  if (terrain === 'proposed') {
    keys.push('roundabouts');
    if (layers.p1960) keys.push('project-1960');
    if (layers.p1961) keys.push('project-1961');
    if (layers.otherPlanned) keys.push('buildings-planned-other');
    if (layers.publicSites) keys.push('buildings-public');
    if (layers.retainingWalls) keys.push('retaining-walls');
  }
  if (layers.osmExisting) keys.push('osm-instances', 'osm-complex-buildings');
  return keys;
}
