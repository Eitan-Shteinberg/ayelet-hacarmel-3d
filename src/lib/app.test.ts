import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeUrlState,
  encodeUrlState,
  ITM_ORIGIN,
  imageryExport,
  AERIAL_PIXELS_PER_METRE,
  REGIONAL_PREVIEW_PIXELS_PER_METRE,
  groundPresentation,
  regionalPixelsPerMetre,
  detailWindow,
  itmToThree,
  resolveActiveProject1961,
  threeToItm,
} from './geo';
import { computeSolarPosition, formatHour } from './solar';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh, OrthographicCamera, Texture, Vector3 } from 'three';
import { setTerrainNormals, terrainMaps } from '../scene/terrainMaps';
import { fitSunShadow, shadowReceivers } from './shadow';
import { nearshoreTarget, requiredOccluders, type Coast } from './coast';
import { analyzeSightline } from './sightline';
import { TRANSLATIONS } from '../i18n/translations';
import { useAppStore } from '../store/useAppStore';
import type { LayerVisibility, Project1961Data, SceneMetadata } from '../types';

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

  it('requests aerial imagery without Esri padding either mesh extent', () => {
    const meta: SceneMetadata = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8'));
    const { site_bounds_local: site, regional_bounds_local: region } = meta.terrain;
    for (const [bounds, scale, limit, expectedSize] of [
      [site, AERIAL_PIXELS_PER_METRE, 8192, [1930, 3200]],
      [site, AERIAL_PIXELS_PER_METRE, 2048, [1158, 1920]],
      [region, REGIONAL_PREVIEW_PIXELS_PER_METRE, 4096, [1098, 888]],
      [region, regionalPixelsPerMetre(false), 4096, [2928, 2368]],
      [region, regionalPixelsPerMetre(true), 2048, [2013, 1628]],
    ] as const) {
      const params = new URL(imageryExport(bounds, scale, limit)).searchParams;
      const [x0, n0, x1, n1] = params.get('bbox')!.split(',').map(Number);
      const [w, h] = params.get('size')!.split(',').map(Number);
      expect([w, h]).toEqual(expectedSize);
      expect(Math.max(w, h)).toBeLessThanOrEqual(Math.min(limit,4096));
      expect((x1-x0)*h).toBe((n1-n0)*w);
      expect(itmToThree(x0, n1, 0)).toEqual([bounds[0], 0, -bounds[3]]);
    }
  });

  it('opens on aerial concept imagery, never photographs zoning parcels, and shares the offline preference', () => {
    const { satelliteOverlay, terrainMode, visualStyle } = useAppStore.getInitialState();
    expect(satelliteOverlay).toBe(true);
    expect(groundPresentation(terrainMode, visualStyle, satelliteOverlay)).toMatchObject({
      aerial: true, roads: true, siteBase: 'ground-proposed.webp',
    });
    for (const mode of ['existing', 'proposed'] as const) {
      expect(groundPresentation(mode, 'zoning', true)).toMatchObject({ aerial: false, roads: false, siteBase: `terrain-site-${mode}.webp` });
      expect(groundPresentation(mode, 'concept', false)).toMatchObject({ aerial: false, roads: false, siteBase: `ground-${mode}.webp` });
    }
    expect(groundPresentation('existing', 'concept', true)).toMatchObject({ aerial: true, roads: false });
    expect(decodeUrlState(encodeUrlState({ satelliteOverlay: false, style: 'zoning' }))).toEqual({ satelliteOverlay: false, style: 'zoning' });
    expect(encodeUrlState({ satelliteOverlay: true })).toBe('');
    expect(decodeUrlState('?sat=maybe')).not.toHaveProperty('satelliteOverlay');
  });

  it('shares disabled Nearby labels explicitly and accepts legacy enabled links', () => {
    expect(encodeUrlState({nearbyEnabled:false})).toBe('?nearby=0');
    expect(decodeUrlState('?nearby=0')).toEqual({nearbyEnabled:false});
    expect(decodeUrlState('?nearby=1')).toEqual({nearbyEnabled:true});
    expect(encodeUrlState({nearbyEnabled:true})).toBe('');
    expect(decodeUrlState('?nearby=no')).not.toHaveProperty('nearbyEnabled');
  });

  it('keeps the baked surface while either required texture is missing; existing ground never draws proposed roads', () => {
    const baked = new Texture(), photo = new Texture(), roads = new Texture(), detail = new Texture();
    const offline = { color: baked, roads: null, detail: null };
    expect(terrainMaps(baked,null,true,roads,detail)).toEqual(offline);
    expect(terrainMaps(baked,photo,true,null,detail)).toEqual(offline);
    expect(terrainMaps(baked,photo,true,roads,detail)).toEqual({ color: photo, roads, detail });
    expect(terrainMaps(baked,photo,false,null,null)).toEqual({ color: photo, roads: null, detail: null });
  });

  it('uses a bounded sub-metre regional detail window only when inspecting nearby ground', () => {
    const meta: SceneMetadata = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8'));
    const { site_bounds_local: site, regional_bounds_local: region } = meta.terrain;
    expect(detailWindow(0, 0, 80, site, region)).toBeNull();
    expect(detailWindow(-1400, 0, 801, site, region)).toBeNull();
    const tile = detailWindow(-1400, 0, 800, site, region)!;
    expect(tile).toEqual(detailWindow(-1398, 2, 145, site, region));
    expect(new URL(imageryExport(tile, AERIAL_PIXELS_PER_METRE)).searchParams.get('size')).toBe('1600,1600');
    expect(detailWindow(region[2]-1, region[3]-1, 200, site, region)!.slice(2)).toEqual(region.slice(2));
  });
});

describe('Focused sunlight', () => {
  const plots = ['1960', '1961'].map(id => (JSON.parse(readFileSync(
    resolve('public', 'data', `project${id}-architecture.json`), 'utf8')) as Project1961Data).plots);
  it('keeps every roof, balcony and base inside the project shadow map throughout the day', () => {
    for (const group of [...plots, plots.flat(), [plots[0][0]]]) for (const hour of [7, 12, 15.5, 17]) {
      const points = shadowReceivers(group);
      const s = fitSunShadow(points, computeSolarPosition('equinox', hour).direction, 2048);
      const camera = new OrthographicCamera(-s.width/2, s.width/2, s.height/2, -s.height/2, s.near, s.far);
      camera.position.copy(s.eye);
      camera.lookAt(s.target);
      camera.updateMatrixWorld(true);
      for (const p of points) {
        expect(Math.max(...p.clone().project(camera).toArray().map(Math.abs))).toBeLessThan(1);
      }
      expect(s.width*s.height).toBeLessThan(720*960/2);
      expect(s.normalBias).toBeLessThan(.08);
    }
  });

  it('lights coincident fine and coarse seam vertices with the same unit normal', () => {
    const { terrain }: SceneMetadata = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8'));
    const [x, n, dx, dz] = terrain.rim_normals_xz_1000[0];
    const [site, region] = [3, -30].map(step => {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute([x, 50, -n, x+step, 52, -n, x, 55, -n-step], 3));
      setTerrainNormals(geo, terrain);
      const value = new Vector3().fromBufferAttribute(geo.getAttribute('normal'), 0);
      geo.dispose();
      return value;
    });
    expect(site.toArray()).toEqual(region.toArray());
    expect(site.length()).toBeCloseTo(1, 6);
    expect(site.x).toBeCloseTo(dx/1000, 6);
    expect(site.z).toBeCloseTo(dz/1000, 6);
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
      project: '1960',
      plot: '33',
      apt: 'p33-33a-f08-n',
      view: 'balcony_west',
      terrain: 'existing',
      style: 'zoning',
      plan: 'base_2019',
      season: 'summer',
      hour: 17.5,
    });
    const parsed = decodeUrlState(q);
    expect(parsed).toEqual({
      lang: 'en',
      project: '1960',
      plot: '33',
      apt: 'p33-33a-f08-n',
      view: 'balcony_west',
      terrain: 'existing',
      style: 'zoning',
      plan: 'base_2019',
      season: 'summer',
      hour: 17.5,
    });

    // Plot 29..37 automatically infers project='1960' even when ?project is omitted
    const inferred = decodeUrlState('?plot=31&plan=sheves');
    expect(inferred.project).toBe('1960');
    expect(inferred.plot).toBe('31');
    expect(inferred.plan).toBe('sheves_2026');

    // Explicit ?project=both round-trips cleanly
    const bothQ = encodeUrlState({ lang: 'he', project: 'both', view: 'focus_1960', plan: 'sheves_2026' });
    expect(decodeUrlState(bothQ)).toEqual({
      lang: 'he',
      project: 'both',
      view: 'focus_1960',
      plan: 'sheves_2026',
    });

    const sanitized = decodeUrlState('?plot=999&view=invalid&hour=42');
    expect(sanitized.plot).toBeUndefined();
    expect(sanitized.view).toBeUndefined();
    expect(sanitized.hour).toBeUndefined();
  });

  it('canonicalizes both spellings and explicitly shares either scenario', () => {
    for (const alias of ['base', 'base_2019']) {
      expect(encodeUrlState(decodeUrlState(`?plan=${alias}`))).toBe('?plan=base');
    }
    for (const alias of ['sheves', 'sheves_2026']) {
      const state = decodeUrlState(`?plan=${alias}`);
      expect(state.plan).toBe('sheves_2026');
      expect(encodeUrlState(state)).toBe('?plan=sheves');
    }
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

    // Verify Sheves +19% projected scenario & SI 5281 permit registry
    expect(p1961.sheves_scenario).toBeDefined();
    const shevesActive = resolveActiveProject1961(p1961, 'sheves_2026');
    expect(shevesActive.total_units).toBe(107);
    const shevesIds = shevesActive.plots.flatMap((p) => p.apartments.map((a) => a.id));
    expect(shevesIds).toHaveLength(107);
    expect(new Set(shevesIds).size).toBe(107);
    for (const plot of shevesActive.plots) {
      expect(plot.statutory).toEqual(p1961.plots.find(p => p.plot === plot.plot)?.statutory);
      expect(plot.apartments.length).toBeGreaterThan(plot.statutory.units);
      for (const b of plot.buildings) {
        expect(b.height_above_datum_m).toBeLessThanOrEqual(plot.statutory.max_height_m + 0.01);
        expect(b.floors).toBeLessThanOrEqual(plot.statutory.max_floors);
      }
    }

    expect(meta.permit_registry?.length).toBeGreaterThanOrEqual(3);
    const entry1960 = meta.permit_registry?.find((e) => e.id === 'p1960');
    expect(entry1960?.base_units).toBe(160);
    expect(entry1960?.reported_units).toBe(190);
    expect(entry1960?.confidence).toBe('registry_record');

    // Verify Project 1960 Base (160u / 8fl) & Certified SI 5281 (190u / 9fl) interactive datasets
    const p1960: Project1961Data = JSON.parse(
      readFileSync(resolve(dataDir, 'project1960-architecture.json'), 'utf-8')
    );
    expect(p1960.plots.map((p) => p.plot)).toEqual(['29', '30', '31', '32', '33', '34', '35', '36', '37']);
    const base1960Ids = p1960.plots.flatMap((p) => p.apartments.map((a) => a.id));
    expect(base1960Ids).toHaveLength(160);
    expect(new Set(base1960Ids).size).toBe(160);

    const si1960 = resolveActiveProject1961(p1960, 'sheves_2026');
    expect(si1960.total_units).toBe(190);
    expect(si1960.sheves_scenario?.filing_stage).toBe('preliminary');
    const si1960Ids = si1960.plots.flatMap((p) => p.apartments.map((a) => a.id));
    expect(si1960Ids).toHaveLength(190);
    expect(new Set(si1960Ids).size).toBe(190);
    const plot33 = si1960.plots.find((p) => p.plot === '33')!;
    expect(plot33.buildings).toHaveLength(2);
    expect(plot33.apartments).toHaveLength(38);
    for (const plot of si1960.plots) {
      expect(plot.statutory).toEqual(p1960.plots.find(p => p.plot === plot.plot)?.statutory);
      for (const b of plot.buildings) {
        expect(b.floors).toBe(9);
        expect(b.height_above_datum_m).toBeLessThanOrEqual(plot.statutory.max_height_m + 0.01);
      }
    }
  });

  describe('Modeled nearshore sightlines', () => {
    const coast: Coast = [[-110, -250], [-90, 250]];
    const plot: Project1961Data = JSON.parse(readFileSync(resolve('public', 'data', 'project1961-architecture.json'), 'utf8'));
    const apt = { ...plot.plots[0].apartments[0], balcony_world_3js: [0, 5, 0] as [number, number, number] };
    const layers: LayerVisibility = { p1961: true, p1960: false, otherPlanned: false, publicSites: false,
      retainingWalls: false, proposedInfrastructure: true, osmExisting: true, trees: true, plotBadges: true, contextBadges: false };

    it('uses the mapped coastline per origin and bearing, and refuses out-of-coverage rays', () => {
      expect(nearshoreTarget(0, 0, 0, coast)?.distance).toBeCloseTo(100);
      expect(nearshoreTarget(10, -100, 0, coast)?.distance).toBeCloseTo(106);
      expect(nearshoreTarget(0, 0, -24, coast)?.distance).not.toEqual(nearshoreTarget(0, 0, 24, coast)?.distance);
      expect(nearshoreTarget(0, 300, 0, coast)).toBeNull();
      const meta: SceneMetadata = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8'));
      for (const p of [...plot.plots, ...plot.sheves_scenario!.plots]) {
        for (const a of p.apartments) {
          const [x, , z] = a.balcony_world_3js;
          for (const d of [-24, 0, 24]) expect(nearshoreTarget(x, z, d, meta.terrain.coastline_local_en)).not.toBeNull();
        }
      }
    });

    it('withholds incomplete scenes, uses the deck eye and includes close and coastal obstructions', () => {
      const keys = requiredOccluders(layers, 'proposed');
      const roots = new Map(keys.map(k => [k, new Group()]));
      roots.delete('osm-complex-buildings');
      expect(analyzeSightline(apt, coast, roots, keys)).toBeNull();
      const city = new Group();
      roots.set('osm-complex-buildings', city);
      expect(analyzeSightline(apt, coast, roots, keys)?.result.clearRays).toBe(7);
      const wall = new Mesh(new BoxGeometry(0.2, 20, 200));
      city.add(wall);
      for (const x of [-0.8, -99]) {
        wall.position.x = x;
        const analysis = analyzeSightline(apt, coast, roots, keys)!;
        expect(analysis.result.clearRays).toBe(0);
        expect(analysis.rays[0].points[0]).toEqual(apt.balcony_world_3js);
      }
      wall.position.x = -200;
      expect(analyzeSightline(apt, coast, roots, keys)?.result.clearRays).toBe(7);
      expect(analyzeSightline(apt, coast, roots, requiredOccluders(layers, 'existing'))).toBeNull();
      wall.geometry.dispose();
    });
  });
});
