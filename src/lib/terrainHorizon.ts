import type { Object3D } from 'three';
import type { CameraPresetId, PlanMode, Project1961Data, ProjectScope, SceneMetadata, SeasonId, TerrainMode } from '../types';
import { balconyLocation } from './balcony';
import { SEA_SURFACE_Y } from './coast';
import { getSeasonSolarPresets, solarAngles } from './solar';
import { TerrainElevationIndex } from './terrainCollision';

type Terrain = SceneMetadata['terrain'];
type Bounds = Terrain['regional_bounds_local'];
type Receiver = {
  kind: 'site' | 'plot' | 'balcony' | 'street3_eye' | 'street5_eye' | 'section';
  x: number; z: number; eyeASL?: number; plot?: string;
};
type Profile = { firstBearing: number; angles: Float64Array };
export interface TerrainSunStudy {
  receiver: Receiver;
  season: SeasonId;
  profile: Profile;
  firstHour: number | null;
}
export type ActiveTerrainSunStudy = TerrainSunStudy & { reference: string };

// The canvas and DOM are separate React roots. Do not display the previous
// receiver's result while the new terrain / balcony is being registered.
export function sunStudyReference(s: { terrainMode: TerrainMode; activeProject: ProjectScope; planMode: PlanMode;
  season: SeasonId; cameraPreset: CameraPresetId; selectedPlot: string | null; selectedAptId: string | null; sectionZ: number }) {
  return JSON.stringify([s.terrainMode, s.activeProject, s.planMode, s.season, s.cameraPreset, s.selectedPlot,
    s.cameraPreset.startsWith('balcony') ? s.selectedAptId : null, s.cameraPreset === 'section' ? s.sectionZ : null]);
}

export function sunStudyReceiver(meta: SceneMetadata, project: Project1961Data, preset: CameraPresetId,
  plotId: string | null, aptId: string | null, sectionZ: number): Receiver | null {
  if (preset === 'balcony_west' || preset === 'balcony_east') {
    const { apt, plot } = balconyLocation(project, plotId, aptId);
    if (!apt || !plot) return null;
    const [x, eyeASL, z] = apt.balcony_world_3js;
    return { kind: 'balcony', x, z, eyeASL, plot: plot.plot };
  }
  if (preset === 'section') return { kind: 'section', x: 10, z: sectionZ };
  const config = meta.camera_presets[preset];
  if (preset === 'street3_eye' || preset === 'street5_eye') {
    return config ? { kind: preset, x: config.pos[0], z: config.pos[2] } : null;
  }
  if (plotId) {
    const plot = project.plots.find(p => p.plot === plotId);
    return plot ? { kind: 'plot', x: plot.centroid_3js[0], z: plot.centroid_3js[2], plot: plotId } : null;
  }
  // Study ground at the preset's subject, not the floating overview camera.
  return config ? { kind: 'site', x: config.target[0], z: config.target[2] } : null;
}

const DEG = Math.PI / 180;
const includes = (b: Bounds, x: number, z: number) => x >= b[0] && x <= b[2] && -z >= b[1] && -z <= b[3];
const FIRST_BEARING = Math.floor(Math.min(...(['summer', 'equinox', 'winter'] as const).map(season =>
  solarAngles(season, getSeasonSolarPresets(season).sunrise).azimuthCompassDeg)));

/** Only intervals containing rendered faces; the two tiles do not form one big rectangle. */
export function modeledRaySegments(bounds: Bounds[], x: number, z: number, dx: number, dz: number) {
  const intervals = bounds.map(([w,s,e,n]) => {
    let start = 0, end = Infinity;
    for (const [pos, d, min, max] of [[x,dx,w,e], [z,dz,-n,-s]]) {
      if (Math.abs(d) < 1e-10) {
        if (pos < min || pos > max) return null;
      } else {
        const a = (min-pos)/d, b = (max-pos)/d;
        start = Math.max(start, Math.min(a,b)); end = Math.min(end, Math.max(a,b));
      }
    }
    return end >= start ? [start,end] : null;
  }).filter((v): v is number[] => v !== null).sort((a,b) => a[0]-b[0]);
  const result: [number, number][] = [];
  for (const [start, end] of intervals) {
    const last = result.at(-1);
    if (last && start <= last[1]+1e-7) last[1] = Math.max(end, last[1]);
    else result.push([start,end]);
  }
  return result;
}

function sampleProfile(receiver: Receiver, terrain: Terrain, heightAt: (x: number, z: number) => number | null): Profile | null {
  const { x, z } = receiver, bounds = [terrain.regional_bounds_local, terrain.carmel_crest.bounds_local];
  if (!bounds.some(b => includes(b, x, z))) return null;
  const ground = heightAt(x, z);
  if (ground === null || !Number.isFinite(ground)) return null;
  const eye = receiver.eyeASL ?? ground + 1.6;
  if (!Number.isFinite(eye) || eye < ground) return null;
  const siteStep = terrain.site_grid_step_m, regionStep = terrain.regional_grid_step_m/2;
  if (![siteStep, regionStep].every(step => Number.isFinite(step) && step > 0)) return null;
  const angles = new Float64Array(181 - FIRST_BEARING).fill(NaN);
  rays: for (let bearing = FIRST_BEARING; bearing <= 180; bearing++) {
    const dx = Math.sin(bearing * DEG), dz = -Math.cos(bearing * DEG);
    // Stay just inside the triangulated outer edge; don't infer a skyline from a sliver of data.
    const spans = modeledRaySegments(bounds, x, z, dx, dz);
    if (!spans.length || spans[spans.length-1][1] < 300) continue;
    let maxSlope = 0, measured = false;
    for (const [start, exit] of spans) {
      if (exit-start <= .02) continue;
      const end = exit-.01;
      for (let r = Math.min(end, start > 0 ? start+.01 : Math.max(3, siteStep)); ; ) {
        const rx = x + r*dx, rz = z + r*dz;
        const y = heightAt(rx, rz);
        if (y === null || !Number.isFinite(y)) continue rays;
        measured = true;
        maxSlope = Math.max(maxSlope, (y-eye)/r);
        if (r >= end) break;
        const step = includes(terrain.site_bounds_local, rx, rz) ? siteStep : regionStep;
        r = Math.min(end, r + Math.max(3, step));
      }
    }
    if (measured) angles[bearing-FIRST_BEARING] = Math.atan(maxSlope)/DEG;
  }
  return angles.some(Number.isFinite) ? { firstBearing: FIRST_BEARING, angles } : null;
}

export function morningHorizonDeg(profile: Profile, bearing: number): number | null {
  const i = bearing - profile.firstBearing;
  if (!Number.isFinite(i) || i < 0 || i > profile.angles.length - 1) return null;
  const a = profile.angles[Math.floor(i)], b = profile.angles[Math.ceil(i)];
  return Number.isFinite(a) && Number.isFinite(b) ? a + (b-a)*(i-Math.floor(i)) : null;
}

export function morningTerrainStatus(profile: Profile, altitude: number, bearing: number) {
  const horizon = morningHorizonDeg(profile, bearing);
  if (!Number.isFinite(altitude) || altitude <= 0 || horizon === null) return null;
  return altitude > horizon ? 'above' : 'behind';
}

/** First civil minute when the geometric sun centre clears the modeled morning skyline. */
export function firstMorningSun(profile: Profile, season: SeasonId): number | null {
  const { sunrise, solarNoon } = getSeasonSolarPresets(season);
  for (let minute = Math.floor(sunrise*60); minute <= solarNoon*60; minute++) {
    const hour = minute/60, { altitudeDeg, azimuthCompassDeg } = solarAngles(season, hour);
    if (altitudeDeg <= 0) continue;
    const status = morningTerrainStatus(profile, altitudeDeg, azimuthCompassDeg);
    if (status === null) return null; // Can't rule out an earlier crossing in missing terrain.
    if (status === 'above') return hour;
  }
  return null;
}

/** One cache per terrain assembly; slider/playback only interpolates two stored angles. */
export function createSunStudyCache(terrain: Terrain, heightAt: (x: number, z: number) => number | null) {
  type Entry = { profile: Profile; times: Map<SeasonId, number | null> };
  const profiles = new Map<string, Entry | null>();
  return (receiver: Receiver, season: SeasonId): TerrainSunStudy | null => {
    const key = `${receiver.x}/${receiver.z}/${receiver.eyeASL ?? 'ground'}`;
    let entry = profiles.get(key);
    if (entry === undefined) {
      const profile = sampleProfile(receiver, terrain, heightAt);
      entry = profile ? { profile, times: new Map() } : null;
    } else profiles.delete(key);
    profiles.set(key, entry);
    if (profiles.size > 16) profiles.delete(profiles.keys().next().value!);
    if (!entry) return null;
    if (!entry.times.has(season)) entry.times.set(season, firstMorningSun(entry.profile, season));
    return { receiver, season, profile: entry.profile, firstHour: entry.times.get(season)! };
  };
}

export function terrainSunCache(terrain: Terrain, mode: TerrainMode, site?: Object3D, region?: Object3D, crest?: Object3D) {
  if (!site || !region || !crest) return null;
  const elevations = new TerrainElevationIndex(terrain, mode, new Map([
    [`site-${mode}`, site], ['terrain-regional', region], ['terrain-carmel-crest', crest],
  ]));
  return createSunStudyCache(terrain, (x, z) => {
    const y = elevations.groundY(x, z);
    // All studied eastward rays are inland. The camera index's water/missing-face
    // floor is useful for navigation, but is not evidence of an open skyline.
    return y > SEA_SURFACE_Y ? y : null;
  });
}
