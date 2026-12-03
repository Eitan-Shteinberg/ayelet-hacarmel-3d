import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeUrlState, encodeUrlState, ITM_ORIGIN, itmToThree, threeToItm } from './geo';
import { computeSolarPosition, formatHour } from './solar';
import { TRANSLATIONS } from '../i18n/translations';
import type { Project1961Data, SceneMetadata } from '../types';

describe('EPSG:2039 <-> Three.js coordinate transforms', () => {
  it('maps the official Plan 355-0578310 origin to [0, 0, 0]', () => {
    expect(itmToThree(ITM_ORIGIN.E0, ITM_ORIGIN.N0, 0)).toEqual([0, 0, -0]);
  });

  it('preserves East=+X, Up=+Y, North=-Z and round-trips accurately', () => {
    const [x, y, z] = itmToThree(198250, 739900, 105.5);
    expect(x).toBeCloseTo(57, 4);
    expect(y).toBeCloseTo(105.5, 4);
    expect(z).toBeCloseTo(-106, 4);

    const back = threeToItm(x, y, z);
    expect(back).toEqual({ E: 198250, N: 739900, Z: 105.5 });
  });
});

describe('Tirat Carmel solar model', () => {
  it('ranks summer > equinox > winter noon solar altitudes', () => {
    const sum = computeSolarPosition('summer', 12.7);
    const eq = computeSolarPosition('equinox', 11.7);
    const win = computeSolarPosition('winter', 11.7);
    expect(sum.altitudeDeg).toBeGreaterThan(75);
    expect(sum.altitudeDeg).toBeGreaterThan(eq.altitudeDeg);
    expect(eq.altitudeDeg).toBeGreaterThan(win.altitudeDeg);
    expect(win.altitudeDeg).toBeGreaterThan(30);
  });

  it('places morning sun east (+X) and afternoon sun west (-X)', () => {
    const morning = computeSolarPosition('equinox', 8.5);
    const afternoon = computeSolarPosition('equinox', 16.0);
    expect(morning.direction[0]).toBeGreaterThan(0.4);
    expect(afternoon.direction[0]).toBeLessThan(-0.4);
    expect(formatHour(15.5)).toBe('15:30');
  });
});

describe('URL state serialization', () => {
  it('round-trips valid share parameters and ignores invalid plot/view values', () => {
    const q = encodeUrlState({
      lang: 'en',
      plot: '16',
      apt: 'p16-f06-n',
      view: 'balcony_west',
      terrain: 'existing',
      style: 'zoning',
      season: 'summer',
      hour: 17.5,
    });
    const parsed = decodeUrlState(q);
    expect(parsed).toEqual({
      lang: 'en',
      plot: '16',
      apt: 'p16-f06-n',
      view: 'balcony_west',
      terrain: 'existing',
      style: 'zoning',
      season: 'summer',
      hour: 17.5,
    });

    const sanitized = decodeUrlState('?plot=999&view=invalid&hour=42');
    expect(sanitized.plot).toBeUndefined();
    expect(sanitized.view).toBeUndefined();
    expect(sanitized.hour).toBeUndefined();
  });
});

describe('Bilingual Hebrew/English translation parity', () => {
  it('has identical keys and non-empty strings in both locales', () => {
    const heKeys = Object.keys(TRANSLATIONS.he).sort();
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    expect(heKeys).toEqual(enKeys);
    for (const k of heKeys as (keyof typeof TRANSLATIONS.he)[]) {
      expect(TRANSLATIONS.he[k].trim().length).toBeGreaterThan(0);
      expect(TRANSLATIONS.en[k].trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Compiled Project 1961 dataset integrity', () => {
  it('contains all 8 plots, 90 unique apartment slots, and valid georeferencing metrics', () => {
    const dataDir = resolve(process.cwd(), 'public', 'data');
    const p1961: Project1961Data = JSON.parse(
      readFileSync(resolve(dataDir, 'project1961-architecture.json'), 'utf-8')
    );
    const meta: SceneMetadata = JSON.parse(
      readFileSync(resolve(dataDir, 'scene-metadata.json'), 'utf-8')
    );

    expect(p1961.plots.map((p) => p.plot)).toEqual(['1', '3', '4', '5', '6', '7', '8', '16']);
    const allIds = p1961.plots.flatMap((p) => p.apartments.map((a) => a.id));
    expect(allIds).toHaveLength(90);
    expect(new Set(allIds).size).toBe(90);

    for (const plot of p1961.plots) {
      expect(plot.apartments).toHaveLength(plot.statutory.units);
      for (const b of plot.buildings) {
        expect(b.height_above_datum_m).toBeLessThanOrEqual(plot.statutory.max_height_m + 0.01);
        expect(b.floors).toBeLessThanOrEqual(plot.statutory.max_floors);
      }
    }

    expect(meta.georeferencing.sheet_1.rms_e_m).toBeLessThan(0.5);
    expect(meta.georeferencing.clean_survey_spot_count).toBeGreaterThan(1000);
  });
});
