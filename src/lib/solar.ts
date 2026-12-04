import SunCalc from 'suncalc';
import type { SeasonId } from '../types';

export const SITE_LAT = 32.7513;
export const SITE_LON = 34.9776;
export type LightingMood = 'morning' | 'day' | 'sunset' | 'dusk';
export type LightingPhase = 'day' | 'golden' | 'sunset' | 'twilight';
export const MIN_SOLAR_HOUR = 5;
export const MAX_SOLAR_HOUR = 21;
export const SUNSET_PLAYBACK_MS = 12_000;

// Marine haze is separate from the shorter land fog: the shore is already ~2.6 km from the site.
export const seaHazeRange = (sunsetFactor: number) => [4200 - 400*sunsetFactor, 11900 - 400*sunsetFactor] as const;

export interface SolarPosition3D {
  direction: [number, number, number]; // +east, +up, -north; including negative solar altitudes
  position: [number, number, number];
  altitudeDeg: number;
  azimuthCompassDeg: number;
  isDaylight: boolean;
  phase: LightingPhase;
  sunColor: string;
  skyTopColor: string;
  skyHorizonColor: string;
  sunIntensity: number;
  ambientIntensity: number;
  exposure: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  duskFactor: number;
  sunsetFactor: number;
}

// UTC instants of midnight on the three local 2026 study dates (Israel DST in June only).
const MIDNIGHT: Record<SeasonId, number> = {
  summer: Date.UTC(2026, 5, 21, -3),
  equinox: Date.UTC(2026, 2, 21, -2),
  winter: Date.UTC(2026, 11, 21, -2),
};
const HOUR_MS = 3_600_000;
const DEG = 180 / Math.PI;
type Presets = Readonly<Record<LightingMood, number> & { actualSunset: number }>;
const presetCache = new Map<SeasonId, Presets>();

export function getSeasonSolarPresets(season: SeasonId): Presets {
  const cached = presetCache.get(season);
  if (cached) return cached;
  const midnight = MIDNIGHT[season];
  const times = SunCalc.getTimes(new Date(midnight + 12 * HOUR_MS), SITE_LAT, SITE_LON);
  // SunCalc's sunset is upper-limb disappearance (~−0.83°). Solve for the
  // still-visible +2.5° disc instead of assuming 15 minutes gives that altitude.
  let lo = times.goldenHour.getTime(), hi = times.sunset.getTime();
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (SunCalc.getPosition(new Date(mid), SITE_LAT, SITE_LON).altitude * DEG > 2.5) lo = mid;
    else hi = mid;
  }
  const actualSunset = (times.sunset.getTime() - midnight) / HOUR_MS;
  const presets = Object.freeze({ morning: 8.5, day: 13.5, sunset: ((lo + hi) / 2 - midnight) / HOUR_MS,
    dusk: actualSunset + 12 / 60, actualSunset });
  presetCache.set(season, presets);
  return presets;
}

function smooth(lo: number, hi: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t*t*(3 - 2*t);
}

// Art-directed clear-sky colors against physical altitude, not a weather forecast.
// [altitude, solar disc, zenith, horizon/fog], in display sRGB.
const SKY = [
  [-12, 0x879fc8, 0x0e1831, 0x202c48],
  [-5,  0xb7b8d9, 0x1a2c56, 0x55517a],
  [-2,  0xef9268, 0x314374, 0xa96e84],
  [0,   0xff9958, 0x495f8b, 0xe48b6b],
  [3,   0xffaf68, 0x5178aa, 0xf1a673],
  [9,   0xffcf97, 0x5789c0, 0xf9d1a7],
  [22,  0xffe6c6, 0x4788c5, 0xd5e2e8],
  [65,  0xfff6e5, 0x377fc0, 0xcbe4f3],
] as const;

function mixHex(a: number, b: number, t: number) {
  let rgb = 0;
  for (const shift of [16, 8, 0]) {
    const x = (a >> shift) & 255, y = (b >> shift) & 255;
    rgb |= Math.round(x + (y - x)*t) << shift;
  }
  return `#${rgb.toString(16).padStart(6, '0')}`;
}

export function computeSolarPosition(season: SeasonId, localHour: number, radius = 850): SolarPosition3D {
  const pos = SunCalc.getPosition(new Date(MIDNIGHT[season] + localHour * HOUR_MS), SITE_LAT, SITE_LON);
  const alt = pos.altitude * DEG, az = pos.azimuth + Math.PI, horizontal = Math.cos(pos.altitude);
  const dx = horizontal * Math.sin(az), dy = Math.sin(pos.altitude), dz = -horizontal * Math.cos(az);
  let i = 1;
  while (i < SKY.length - 1 && alt > SKY[i][0]) i++;
  const a = SKY[i-1], b = SKY[i], blend = smooth(a[0], b[0], alt);
  const day = smooth(-6, 25, alt), horizon = 1 - smooth(2, 22, alt);
  return {
    direction: [dx, dy, dz], position: [dx*radius, dy*radius, dz*radius],
    altitudeDeg: alt, azimuthCompassDeg: (az * DEG + 360) % 360,
    isDaylight: alt > -0.833,
    phase: alt <= -0.833 ? 'twilight' : alt <= 4 ? 'sunset' : alt <= 12 ? 'golden' : 'day',
    sunColor: mixHex(a[1], b[1], blend), skyTopColor: mixHex(a[2], b[2], blend),
    skyHorizonColor: mixHex(a[3], b[3], blend),
    sunIntensity: smooth(-0.833, 3, alt) * (0.65 + 1.45*smooth(0, 36, alt)),
    ambientIntensity: 0.19 + 0.55*day,
    exposure: 0.94 + 0.08*day,
    turbidity: 3.2 + 3.6*horizon, rayleigh: 1.18 + 1.14*horizon,
    mieCoefficient: 0.0038 + 0.004*horizon, mieDirectionalG: 0.83 + 0.055*horizon,
    duskFactor: 1 - smooth(-4, 6, alt), sunsetFactor: smooth(-6, 0, alt)*horizon,
  };
}

/** Match restored shares within URL rounding precision; arbitrary slider times stay custom. */
export function selectedMood(season: SeasonId, hour: number): LightingMood | null {
  const presets = getSeasonSolarPresets(season);
  return (['morning', 'day', 'sunset', 'dusk'] as const).find(k => Math.abs(presets[k] - hour) < 1 / 3600) ?? null;
}

export function formatHour(hour: number): string {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
