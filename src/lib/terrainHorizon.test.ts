import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import SunCalc from 'suncalc';
import type { Project1961Data, SceneMetadata } from '../types';
import { formatHour, solarAngles, SITE_LAT, SITE_LON } from './solar';
import { TerrainElevationIndex } from './terrainCollision';
import { createSunStudyCache, firstMorningSun, modeledRaySegments, morningHorizonDeg, morningTerrainStatus, sunStudyReceiver, terrainSunCache } from './terrainHorizon';

const dir = resolve('public', 'data');
const json = (file: string) => JSON.parse(readFileSync(resolve(dir, file), 'utf8'));
const meta: SceneMetadata = json('scene-metadata.json'), project: Project1961Data = json('project1961-architecture.json');
const { terrain } = meta, receiver = { kind: 'site', x: 0, z: 0 } as const;
const roots = new Map<string, Object3D>();
beforeAll(async () => {
  const loader = new GLTFLoader();
  for (const [key, file] of [['site-proposed','site-proposed'], ['site-existing','site-existing'], ['terrain-regional','regional'], ['terrain-carmel-crest','carmel-crest']]) {
    const bytes = Uint8Array.from(readFileSync(resolve(dir, `terrain-${file}.glb`)));
    roots.set(key, (await loader.parseAsync(bytes.buffer, '')).scene);
  }
});

it('uses the moving morning azimuth and Jerusalem civil time, not one due-east obstruction or a UTC hour', () => {
  // A modeled ridge absent in the northeast and high in the southeast.
  const profile = { firstBearing: 0, angles: Float64Array.from({ length: 181 }, (_, az) => Math.max(0, .45*(az-62))) };
  for (const [season, month] of [['summer',5], ['equinox',2], ['winter',11]] as const) {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
    const start = Date.UTC(2026, month, 21, 0);
    const expected = Array.from({ length: 720 }, (_, minute) => new Date(start + minute*60_000)).find(date => {
      const { altitude, azimuth } = SunCalc.getPosition(date, SITE_LAT, SITE_LON);
      return altitude*180/Math.PI > Math.max(0, .45*(180+azimuth*180/Math.PI-62));
    });
    const first = firstMorningSun(profile, season);
    expect(first == null ? null : formatHour(first)).toBe(expected ? clock.format(expected) : null);
    const eastOnly = firstMorningSun({ ...profile, angles: new Float64Array(181).fill(profile.angles[90]) }, season);
    expect(first).not.toBe(eastOnly);
  }
  const gaps = profile.angles.slice();
  gaps.fill(NaN, 85, 100);
  expect(firstMorningSun({ ...profile, angles: gaps }, 'equinox')).toBeNull();
  expect(morningTerrainStatus(profile, -2, 95)).toBeNull();
  expect(morningTerrainStatus(profile, 5, 270)).toBeNull();
  expect(morningTerrainStatus(profile, 10, 90)).toBe('behind');
  expect(morningTerrainStatus(profile, 16, 90)).toBe('above');
});

it('samples bounded terrain once per eye, not per season/time; refuses an unmeasured or buried receiver', () => {
  let samples = 0, maxRange = 0;
  const cache = createSunStudyCache(terrain, (x,z) => {
    samples++; maxRange = Math.max(maxRange, Math.hypot(x,z));
    return 100 + Math.max(x, 0)*.25;
  });
  const study = cache(receiver, 'equinox')!;
  const count = samples;
  expect(count).toBeGreaterThan(1000);
  expect(count).toBeLessThan(100_000);
  expect(maxRange).toBeGreaterThan(7100);
  expect(maxRange).toBeLessThanOrEqual(Math.hypot(7150, 3320));
  expect(morningHorizonDeg(study.profile, 90)).toBeCloseTo(Math.atan(.25)*180/Math.PI, 1);
  expect(morningHorizonDeg(study.profile, 180)).toBe(0);
  expect(cache(receiver, 'winter')!.profile).toBe(study.profile);
  for (let h=5; h<21; h+=.1) {
    const sun = solarAngles('equinox', h);
    morningTerrainStatus(study.profile, sun.altitudeDeg, sun.azimuthCompassDeg);
  }
  expect(samples).toBe(count);
  expect(cache({ ...receiver, eyeASL: 210 }, 'equinox')!.firstHour).toBeLessThan(study.firstHour!);
  expect(cache({ ...receiver, eyeASL: 99 }, 'winter')).toBeNull();
  expect(cache({ ...receiver, x: -6000 }, 'winter')).toBeNull();
  expect(createSunStudyCache(terrain, () => null)(receiver, 'winter')).toBeNull();
  expect(terrainSunCache(terrain, 'existing', undefined, roots.get('terrain-regional'))).toBeNull();
  expect(terrainSunCache(terrain, 'proposed', roots.get('site-proposed'))).toBeNull();
  expect(terrainSunCache(terrain, 'proposed', roots.get('site-proposed'), roots.get('terrain-regional'))).toBeNull();
});

it('crosses a shared tile edge, but never invents terrain across a gap', () => {
  const adjacent: [number,number,number,number][] = [[0,0,10,10],[10,-5,20,15]];
  expect(modeledRaySegments(adjacent, 5,-5,1,0)).toEqual([[0,15]]);
  expect(modeledRaySegments(adjacent, 5,-9,.6,-.8)).toEqual([[0,1.25]]);
  const cache = createSunStudyCache(terrain, (x) => x > 4900 ? 530 : 100);
  const result = cache(receiver, 'equinox')!;
  expect(morningHorizonDeg(result.profile,90)).toBeCloseTo(Math.atan((530-101.6)/4900)*180/Math.PI, 1);
  const separated = { ...terrain, regional_bounds_local: [-1000,-1000,1500,1000] as typeof terrain.regional_bounds_local };
  const beyondGap = createSunStudyCache(separated, x => x > 1500 && x < 1990 ? null : x >= 1990 ? 530 : 100);
  expect(morningHorizonDeg(beyondGap(receiver,'summer')!.profile,90)).toBeCloseTo(Math.atan((530-101.6)/1990)*180/Math.PI, 2);
});

it('tracks the active plotted ground, street, section, preset subject and exact balcony eye', () => {
  const plot = project.plots[0], apt = plot.apartments.at(-1)!;
  const get = (preset: Parameters<typeof sunStudyReceiver>[2], id: string | null, a: string | null = null) =>
    sunStudyReceiver(meta, project, preset, id, a, -55);
  const [x, eyeASL, z] = apt.balcony_world_3js;
  expect(get('balcony_east', null, apt.id)).toEqual({ x, z, eyeASL, kind: 'balcony', plot: plot.plot });
  expect(get('overview', plot.plot)).toEqual({ kind: 'plot', plot: plot.plot, x: plot.centroid_3js[0], z: plot.centroid_3js[2] });
  expect(get('overview', 'absent')).toBeNull();
  expect(get('section', null)).toEqual({ kind: 'section', x: 10, z: -55 });
  expect(get('street3_eye', null)).toEqual({ kind: 'street3_eye', x: 3.93, z: 247.22 });
  expect(get('west_uphill', null)).toEqual({ kind: 'site', x: 26, z: 58 });
});

it('resolves a distant crest above the old uphill skyline but leaves the near Street 5 slope dominant', () => {
  const c = terrainSunCache(terrain, 'proposed', roots.get('site-proposed'), roots.get('terrain-regional'), roots.get('terrain-carmel-crest'))!;
  for (const key of ['west_uphill','street5_eye'] as const) {
    const audit = terrain.carmel_crest.skyline_audit.receivers[key];
    const [x,eyeASL,z] = audit.eye_3js;
    const profile = c({kind:'site', x, z, eyeASL}, 'summer')!.profile;
    const [az, before, after] = audit.samples.find(([az]) => az === 75)!;
    const modeled = morningHorizonDeg(profile, az)!;
    expect(Math.abs(modeled-after)).toBeLessThan(.12);
    if (key === 'west_uphill') expect(modeled-before).toBeGreaterThan(.5);
    else expect(after).toBe(before);
  }
});

it('places first sun at the crossing of the shipped Carmel terrain on each seasonal solar path', () => {
  const location = sunStudyReceiver(meta, project, 'west_uphill', null, null, 0)!;
  const cache = terrainSunCache(terrain, 'proposed', roots.get('site-proposed'), roots.get('terrain-regional'), roots.get('terrain-carmel-crest'))!;
  const index = new TerrainElevationIndex(terrain, 'proposed', roots);
  const eye = index.groundY(location.x, location.z)+1.6;
  for (const season of ['summer','equinox','winter'] as const) {
    const { profile, firstHour } = cache(location, season)!;
    expect(firstHour).not.toBeNull();
    const { altitudeDeg, azimuthCompassDeg } = solarAngles(season, firstHour!);
    const horizon = morningHorizonDeg(profile, azimuthCompassDeg)!;
    const az = azimuthCompassDeg*Math.PI/180;
    let slope = 0;
    // Independent fine radial scan at the actual crossing, not the two cached bearings.
    for (let r=1; r<=8500; r++) {
      const x = location.x+r*Math.sin(az), z = location.z-r*Math.cos(az);
      if (![terrain.regional_bounds_local, terrain.carmel_crest.bounds_local].some(([w,s,e,n]) => x>=w && x<=e && -z>=s && -z<=n)) break;
      slope = Math.max(slope, (index.groundY(x,z)-eye)/r);
    }
    expect(Math.abs(Math.atan(slope)*180/Math.PI-horizon)).toBeLessThan(.5);
    expect(horizon).toBeGreaterThan(7);
    expect(altitudeDeg).toBeGreaterThan(horizon);
    const prev = solarAngles(season, firstHour!-1/60);
    expect(morningTerrainStatus(profile, prev.altitudeDeg, prev.azimuthCompassDeg)).toBe('behind');
  }
  const street = sunStudyReceiver(meta, project, 'street3_eye', null, null, 0)!;
  const existing = terrainSunCache(terrain, 'existing', roots.get('site-existing'), roots.get('terrain-regional'), roots.get('terrain-carmel-crest'))!;
  expect(existing(street, 'equinox')!.profile.angles).not.toEqual(cache(street, 'equinox')!.profile.angles);
});
