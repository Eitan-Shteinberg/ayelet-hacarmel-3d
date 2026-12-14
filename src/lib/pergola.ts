import type { BuildingVolume } from '../types';

/** Design illustration, not a permit detail. Local (u, y, v, width, height, depth). */
export function pergolaBeams(vol: BuildingVolume): [number, number, number, number, number, number][] {
  const {balcony_u0:front, balcony_u1:back, u0, v0, v1} = vol;
  if (vol.kind !== 'unit_slab' || !vol.has_pergola || front === undefined || back === undefined || back-front <= .5)
    return [];
  const du = back-front, dv = v1-v0, vc = (v1+v0)/2, top = vol.y1 ?? vol.y0+3;
  const beams: ReturnType<typeof pergolaBeams> = [[u0-du*.72, top-.1, vc, .14, .16, dv*.86]];
  for (const side of [-.43,.43]) beams.push([u0-du*.36, top-.1, vc+side*dv, du*.74, .16, .14]);
  for (const louver of [.16,.34,.52,.68]) beams.push([u0-du*louver, top-.08, vc, .1, .1, dv*.84]);
  return beams;
}
