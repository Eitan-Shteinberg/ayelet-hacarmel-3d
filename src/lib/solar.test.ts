import { describe, expect, it } from 'vitest';
import SunCalc from 'suncalc';
import { computeSolarPosition, formatHour, getSeasonSolarPresets, solarFogRange, seaHazeRange, SITE_LAT, SITE_LON } from './solar';
import { decodeUrlState, encodeUrlState } from './geo';

const dates = [
  { season: 'summer', month: 5, offset: 3, set: '19:52', dusk: '20:04' },
  { season: 'equinox', month: 2, offset: 2, set: '17:53', dusk: '18:05' },
  { season: 'winter', month: 11, offset: 2, set: '16:39', dusk: '16:51' },
] as const;
const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i+2), 16));

describe.each(dates)('$season local sunlight', ({ season, month, offset, set, dusk }) => {
  const presets = getSeasonSolarPresets(season);
  it('uses the local date, time zone and western horizon, including the blue hour', () => {
    const midnight = Date.UTC(2026, month, 21, -offset);
    const actual = SunCalc.getTimes(new Date(Date.UTC(2026, month, 21, 12)), SITE_LAT, SITE_LON).sunset;
    expect(midnight + presets.actualSunset * 3_600_000).toBeCloseTo(actual.getTime(), 1);
    expect([formatHour(presets.morning), formatHour(presets.day), formatHour(presets.actualSunset), formatHour(presets.dusk)])
      .toEqual(['08:30', '13:30', set, dusk]);
    expect((presets.dusk-presets.actualSunset)*60).toBeCloseTo(12, 8);
    const warm = computeSolarPosition(season, presets.sunset), blue = computeSolarPosition(season, presets.dusk);
    expect(warm.altitudeDeg).toBeCloseTo(2.5, 3);
    expect(warm.azimuthCompassDeg).toBeGreaterThan(239.5);
    expect(warm.azimuthCompassDeg).toBeLessThan(300);
    expect(warm.direction[0]).toBeLessThan(-0.84);
    expect(blue.direction[1]).toBeLessThan(0);
    expect(blue.sunIntensity).toBe(0);
    for (const hour of [presets.sunset, presets.dusk]) {
      expect(decodeUrlState(encodeUrlState({ season, hour })).hour).toBeCloseTo(hour, 4);
    }
  });

  it('keeps the balcony-to-shore water outside haze and most mid-distance water visible', () => {
    const solar = computeSolarPosition(season, presets.sunset);
    const [near, far] = seaHazeRange(solar.sunsetFactor);
    const haze = (distance: number) => {
      const t = Math.max(0, Math.min(1, (distance-near)/(far-near)));
      return t*t*(3-2*t);
    };
    expect(haze(3500)).toBe(0);
    expect(haze(6000)).toBeLessThan(0.20);
    expect(haze(12000)).toBe(1);
  });

  it('fades direct/ambient light continuously while the disc warms, then lets twilight cool', () => {
    let prev = computeSolarPosition(season, presets.day);
    for (let h = presets.day + 1/120; h < presets.dusk + 0.1; h += 1/120) {
      const s = computeSolarPosition(season, h);
      expect(Math.hypot(...s.direction)).toBeCloseTo(1, 10);
      expect(s.sunIntensity).toBeLessThanOrEqual(prev.sunIntensity + 1e-10);
      expect(s.ambientIntensity).toBeLessThanOrEqual(prev.ambientIntensity + 1e-10);
      expect(s.duskFactor).toBeGreaterThanOrEqual(prev.duskFactor - 1e-10);
      for (const k of ['sunColor', 'skyTopColor', 'skyHorizonColor'] as const) {
        expect(s[k]).toMatch(/^#[a-f0-9]{6}$/);
        const old = channels(prev[k]);
        expect(Math.max(...channels(s[k]).map((v, i) => Math.abs(v-old[i])))).toBeLessThan(10);
      }
      if (s.altitudeDeg > 0) {
        const [r,, b] = channels(s.sunColor), [pr,, pb] = channels(prev.sunColor);
        expect(r/b).toBeGreaterThanOrEqual(pr/pb);
      }
      for (const k of ['exposure', 'rayleigh', 'turbidity', 'mieCoefficient', 'mieDirectionalG'] as const) {
        expect(s[k]).toBeGreaterThan(0);
        expect(Math.abs(s[k]-prev[k])).toBeLessThan(0.1);
      }
      prev = s;
    }
    // Fractional minutes must move the disc on every playback sample.
    expect(computeSolarPosition(season, presets.sunset + 1/3600).direction)
      .not.toEqual(computeSolarPosition(season, presets.sunset).direction);
  });
});

it('rounds civil minutes with a carry instead of displaying :60', () => {
  expect(formatHour(17 + 59.8/60)).toBe('18:00');
});

it('varies atmosphere, marine and land contrast independently without moving the sun or losing the nearshore band', () => {
  for (const h of [8.5, 13.5, getSeasonSolarPresets('equinox').sunset]) {
    const clear = computeSolarPosition('equinox', h), hazy = computeSolarPosition('equinox', h, 850, 'hazy');
    expect(hazy.position).toEqual(clear.position);
    expect(hazy.sunIntensity).toBeLessThan(clear.sunIntensity);
    expect(hazy.mieCoefficient).toBeGreaterThan(clear.mieCoefficient);
    expect(hazy.skyTopColor).not.toBe(clear.skyTopColor);
    expect(hazy.skyHorizonColor).not.toBe(clear.skyHorizonColor);
    const [landNear, landFar] = solarFogRange(hazy.sunsetFactor, 'hazy'), [seaNear, seaFar] = seaHazeRange(hazy.sunsetFactor, 'hazy');
    expect(landNear).toBeLessThan(seaNear);
    expect(landFar).toBeLessThan(seaFar);
    expect(landFar).toBeLessThan(solarFogRange(clear.sunsetFactor, 'clear')[1]);
    expect(seaFar).toBeLessThan(seaHazeRange(clear.sunsetFactor)[1]);
    const marineHaze = (d: number) => { const t=Math.max(0,Math.min(1,(d-seaNear)/(seaFar-seaNear))); return t*t*(3-2*t); };
    expect(marineHaze(2600)).toBeLessThan(.1);
    expect(marineHaze(6000)).toBeGreaterThan(.7);
  }
});
