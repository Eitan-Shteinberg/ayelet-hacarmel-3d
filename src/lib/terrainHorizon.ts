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
const MAX_RANGE_M = 2400;
const includes = (b: Bounds, x: number, z: number) => x >= b[0] && x <= b[2] && -z >= b[1] && -z <= b[3];
const FIRST_BEARING = Math.floor(Math.min(...(['summer', 'equinox', 'winter'] as const).map(season =>
  solarAngles(season, getSeasonSolarPresets(season).sunrise).azimuthCompassDeg)));

// Bound each ray at the shipped regional mesh edge. Gaps are unknown, not flat ground.
function sampleProfile(receiver: Receiver, terrain: Terrain, heightAt: (x: number, z: number) => number | null): Profile | null {
  const { x, z } = receiver, bounds = terrain.regional_bounds_local;
  if (!includes(bounds, x, z)) return null;
  const ground = heightAt(x, z);
  if (ground === null || !Number.isFinite(ground)) return null;
  const eye = receiver.eyeASL ?? ground + 1.6;
  if (!Number.isFinite(eye) || eye < ground) return null;
  const siteStep = terrain.site_grid_step_m, regionStep = terrain.regional_grid_step_m/2;
  if (![siteStep, regionStep].every(step => Number.isFinite(step) && step > 0)) return null;
  const angles = new Float64Array(181 - FIRST_BEARING).fill(NaN);
  for (let bearing = FIRST_BEARING; bearing <= 180; bearing++) {
    const dx = Math.sin(bearing * DEG), dz = -Math.cos(bearing * DEG);
    const reachX = dx > 1e-8 ? (bounds[2]-x)/dx : Infinity;
    const reachZ = Math.abs(dz) < 1e-8 ? Infinity : ((dz > 0 ? -bounds[1] : -bounds[3])-z)/dz;
    // Stay just inside the triangulated outer edge; don't infer a skyline from a sliver of data.
    const end = Math.min(MAX_RANGE_M, reachX, reachZ) - 0.01;
    if (end < 300) continue;
    let maxSlope = 0;
    for (let r = Math.min(end, Math.max(3, siteStep)); ; ) {
      const rx = x + r*dx, rz = z + r*dz;
      const y = heightAt(rx, rz);
      if (y === null || !Number.isFinite(y)) break;
      maxSlope = Math.max(maxSlope, (y-eye)/r);
      if (r >= end) {
        angles[bearing-FIRST_BEARING] = Math.atan(maxSlope)/DEG;
        break;
      }
      const step = includes(terrain.site_bounds_local, rx, rz) ? siteStep : regionStep;
      r = Math.min(end, r + Math.max(3, step));
    }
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

/** One cache per terrain pair; slider/playback only interpolates two stored angles. */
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

export function terrainSunCache(terrain: Terrain, mode: TerrainMode, site?: Object3D, region?: Object3D) {
  if (!site || !region) return null;
  const elevations = new TerrainElevationIndex(terrain, mode, new Map([
    [`site-${mode}`, site], ['terrain-regional', region],
  ]));
  return createSunStudyCache(terrain, (x, z) => {
    const y = elevations.groundY(x, z);
    // All studied eastward rays are inland. The camera index's water/missing-face
    // floor is useful for navigation, but is not evidence of an open skyline.
    return y > SEA_SURFACE_Y ? y : null;
  });
}
