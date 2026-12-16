import type {
  CameraPresetId,
  Language,
  LayerVisibility,
  PlanMode,
  Project1961Data,
  ProjectId,
  ProjectScope,
  SceneMetadata,
  SeasonId,
  TerrainMode,
  TravelPace,
  VisualStyle,
  VisibilityMode,
} from '../types';
import { MIN_SOLAR_HOUR, MAX_SOLAR_HOUR } from './solar';
import { decodeCameraPose, encodeCameraPose, type CameraPose } from './cameraPose';
import { presetPace } from './navigation';
import type { NearbyFilter } from './nearby';
import { COMPARISON_LETTERS, type ComparisonSlots } from './balconyComparison';

export const ITM_ORIGIN = { E0: 198193.0, N0: 739794.0, Z0: 0.0 } as const;
export type BoundsEN = [west: number, south: number, east: number, north: number];
export const AERIAL_PIXELS_PER_METRE = 1 / 0.3;
export const REGIONAL_PREVIEW_PIXELS_PER_METRE = 0.2;
export const ESRI_WORLD_IMAGERY = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
export const regionalPixelsPerMetre = (mobile: boolean) => mobile ? 0.36 : 0.54;

export function groundPresentation(mode: TerrainMode, style: VisualStyle, preference: boolean) {
  const aerial = preference && style === 'concept';
  return {
    aerial, roads: aerial && mode === 'proposed',
    siteBase: `${style === 'zoning' ? 'terrain-site' : 'ground'}-${mode}.webp`,
    regionalBase: `terrain-regional${mode === 'proposed' ? '-proposed' : ''}.webp`,
  };
}

/** Close-up regional imagery is one 480 m window, never a 300-megapixel region-wide export. */
export function detailWindow(x: number, n: number, range: number, site: BoundsEN, region: BoundsEN): BoundsEN | null {
  if (range > 800 || x < region[0] || x > region[2] || n < region[1] || n > region[3]) return null;
  if (x > site[0]+30 && x < site[2]-30 && n > site[1]+30 && n < site[3]-30) return null;
  const center = (a: number, min: number, max: number) => Math.max(min+240, Math.min(max-240, Math.round(a/240)*240));
  const cx = center(x, region[0], region[2]), cn = center(n, region[1], region[3]);
  return [cx-240, cn-240, cx+240, cn+240];
}

export function imageryExport([x0, n0, x1, n1]: BoundsEN, pixelsPerMetre: number, maxTextureSize = 4096) {
  const { E0, N0 } = ITM_ORIGIN;
  const bbox = [E0 + x0, N0 + n0, E0 + x1, N0 + n1];
  // Esri pads the extent if the image and bbox aspect ratios differ. Scale
  // the reduced integer metre ratio as a pair, including on smaller GPUs.
  const w = x1-x0, h = n1-n0;
  if (![w,h].every(v => Number.isSafeInteger(v) && v > 0) || !(pixelsPerMetre > 0)) throw new RangeError('Invalid aerial extent or density');
  let g = w, r = h;
  while (r) [g, r] = [r, g % r];
  const limit = Math.floor(Math.min(4096, maxTextureSize) / Math.max(w/g,h/g));
  if (limit < 1) throw new RangeError('Aerial extent cannot fit the texture limit at its exact aspect ratio');
  const k = Math.min(limit, Math.max(1, Math.round(pixelsPerMetre*g)));
  return `${ESRI_WORLD_IMAGERY}/export?bbox=${bbox}&bboxSR=2039&imageSR=2039&size=${w/g*k},${h/g*k}&format=jpg&f=image`;
}

export function aerialSources(terrain: SceneMetadata['terrain'], mobile: boolean, limit: number, constrained: boolean) {
  const regional = terrain.regional_bounds_local, density = regionalPixelsPerMetre(mobile);
  const preview = imageryExport(regional, REGIONAL_PREVIEW_PIXELS_PER_METRE, limit);
  const full = constrained ? preview : imageryExport(regional, density, limit);
  return {
    preview, full: full === preview ? null : full,
    site: imageryExport(terrain.site_bounds_local, AERIAL_PIXELS_PER_METRE,
      Math.min(limit, constrained ? 1024 : mobile ? 2048 : 4096)),
    crest: imageryExport(terrain.carmel_crest.bounds_local, density/2, Math.min(limit, constrained ? 1024 : 4096)),
  };
}

export function threeToItm(x: number, y: number, z: number): { E: number; N: number; Z: number } {
  return {
    E: Math.round((ITM_ORIGIN.E0 + x) * 100) / 100,
    N: Math.round((ITM_ORIGIN.N0 - z) * 100) / 100,
    Z: Math.round((ITM_ORIGIN.Z0 + y) * 100) / 100,
  };
}

export function itmToThree(E: number, N: number, Z: number): [number, number, number] {
  return [E - ITM_ORIGIN.E0, Z - ITM_ORIGIN.Z0, -(N - ITM_ORIGIN.N0)];
}

export interface ShareableUrlState {
  lang?: Language;
  project?: ProjectScope;
  plot?: string | null;
  apt?: string | null;
  building?: string | null;
  wing?: string;
  comparisonSlots?: ComparisonSlots;
  view?: CameraPresetId;
  pose?: CameraPose;
  pace?: TravelPace;
  pin?: string | null;
  guideOpen?: boolean;
  category?: NearbyFilter;
  layers?: LayerVisibility;
  approvedNearby?: boolean; // Separate from the legacy visibility mask and scientific scene state.
  futureSightlineRisk?: boolean;
  section?: { id: string; z: number };
  terrain?: TerrainMode;
  style?: VisualStyle;
  satelliteOverlay?: boolean;
  explicitAerial?: boolean;
  nearbyEnabled?: boolean;
  plan?: PlanMode;
  season?: SeasonId;
  visibilityMode?: VisibilityMode;
  hour?: number;
}

// Stable field order for the optional layer mask; old links retain the original defaults.
export const DEFAULT_LAYERS: LayerVisibility = {
  p1961:true, p1960:true, otherPlanned:true, publicSites:true, retainingWalls:true,
  proposedInfrastructure:true, osmExisting:true, trees:true, plotBadges:true, contextBadges:false,
};
const layerKeys = Object.keys(DEFAULT_LAYERS) as (keyof LayerVisibility)[];
const maskOf = (layers: LayerVisibility) => layerKeys.reduce((n, k, i) => n | (Number(layers[k]) << i), 0);
const sceneId = (s?: string | null): s is string => !!s && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(s);
const sectionId = (s: string) => /^sec-([3456])-\1$/.test(s);

export const VALID_1961_PLOTS = new Set(['1', '3', '4', '5', '6', '7', '8', '16']);
export const VALID_1960_PLOTS = new Set(['29', '30', '31', '32', '33', '34', '35', '36', '37']);
export const VALID_INTERACTIVE_PLOTS = new Set([...VALID_1961_PLOTS, ...VALID_1960_PLOTS]);

export function inferProjectForPlot(plot: string | null | undefined): ProjectId {
  return plot && VALID_1960_PLOTS.has(plot) ? '1960' : '1961';
}

export function resolveActiveProject1961(data: Project1961Data, mode: PlanMode): Project1961Data {
  if (mode === 'sheves_2026' && data.sheves_scenario) {
    return {
      ...data,
      total_units: data.sheves_scenario.total_units,
      market_units: data.sheves_scenario.market_units,
      plots: data.sheves_scenario.plots,
    };
  }
  return data;
}

const VALID_VIEWS = new Set<CameraPresetId>([
  'overview',
  'west_uphill',
  'carmel_outlook',
  'focus_1961',
  'focus_1960',
  'east_to_sea',
  'street3_eye',
  'street5_eye',
  'balcony_west',
  'balcony_east',
  'section',
]);

export function decodeUrlState(search: string): ShareableUrlState {
  const params = new URLSearchParams(search);
  const out: ShareableUrlState = {};
  const lang = params.get('lang');
  if (lang === 'he' || lang === 'en') out.lang = lang;
  const project = params.get('project');
  if (project === '1961' || project === '1960' || project === 'both') out.project = project;
  const plot = params.get('plot');
  if (plot && VALID_INTERACTIVE_PLOTS.has(plot)) {
    out.plot = plot;
    if (!out.project) out.project = inferProjectForPlot(plot);
  }
  const apt = params.get('apt');
  if (sceneId(apt)) out.apt = apt;
  const building = params.get('building');
  if (sceneId(building)) out.building = building;
  const wing = params.get('wing');
  if (wing === 'N' || wing === 'S' || wing === 'C' || wing === 'full') out.wing = wing;
  for (const letter of COMPARISON_LETTERS) {
    const values = params.getAll(`slot${letter}`);
    if (values.length !== 1) continue;
    const [scenario, plotId, aptId, ...rest] = values[0].split(',');
    const plan = scenario === 'base' ? 'base_2019' : scenario === 'sheves' ? 'sheves_2026' : null;
    if (!plan || !VALID_INTERACTIVE_PLOTS.has(plotId) || !sceneId(aptId) || rest.length) continue;
    (out.comparisonSlots ??= {A:null, B:null})[letter] = {plan,plot:plotId,aptId};
  }
  const view = params.get('view') as CameraPresetId | null;
  if (view && VALID_VIEWS.has(view)) out.view = view;
  const pose = decodeCameraPose(params.get('pose'));
  if (pose) out.pose = pose;
  const pace = params.get('pace');
  if (pace === 'fly' || pace === 'walk') out.pace = pace;
  const pin = params.get('pin');
  if (sceneId(pin)) {
    out.pin = pin;
    if (params.get('guide') === '1' && params.get('nearby') !== '0') out.guideOpen = true;
  }
  const category = params.get('category');
  if (category === 'street' || category === 'landmark' || category === 'entrance' || category === 'destination') out.category = category;
  if (params.get('approved') === '1') out.approvedNearby = true;
  if (params.get('futrisk') === '1') out.futureSightlineRisk = true;
  const mask = params.get('layers');
  if (mask && /^\d{1,4}$/.test(mask) && Number(mask) < 2 ** layerKeys.length) {
    out.layers = {...DEFAULT_LAYERS};
    layerKeys.forEach((key, i) => { out.layers![key] = !!(Number(mask) & (1 << i)); });
  }
  const section = params.get('cut')?.split(',');
  if (section?.length === 2 && sectionId(section[0]) && /^-?\d{1,3}(\.\d{1,2})?$/.test(section[1])) {
    const z = Number(section[1]);
    if (z >= -220 && z <= 370) out.section = {id:section[0], z};
  }
  const terrain = params.get('terrain');
  if (terrain === 'proposed' || terrain === 'existing') out.terrain = terrain;
  const style = params.get('style');
  if (style === 'concept' || style === 'zoning') out.style = style;
  const sat = params.get('sat');
  const nearby = params.get('nearby');
  if (nearby === '0' || nearby === '1') out.nearbyEnabled = nearby === '1';
  if (sat === '0' || sat === '1') out.satelliteOverlay = sat === '1';
  const plan = params.get('plan');
  if (plan === 'sheves' || plan === 'sheves_2026') out.plan = 'sheves_2026';
  else if (plan === 'base' || plan === 'base_2019') out.plan = 'base_2019';
  const season = params.get('season');
  if (season === 'summer' || season === 'equinox' || season === 'winter') out.season = season;
  const visibility = params.get('vis');
  if (visibility === 'hazy' || visibility === 'clear') out.visibilityMode = visibility;
  const hourStr = params.get('hour');
  if (hourStr !== null) {
    const h = Number(hourStr);
    if (Number.isFinite(h) && h >= MIN_SOLAR_HOUR && h <= MAX_SOLAR_HOUR) out.hour = h;
  }
  return out;
}

export function encodeUrlState(state: ShareableUrlState): string {
  const params = new URLSearchParams();
  if (state.lang) params.set('lang', state.lang);
  if (state.project) params.set('project', state.project);
  if (state.plot) params.set('plot', state.plot);
  if (sceneId(state.apt)) params.set('apt', state.apt);
  if (sceneId(state.building)) params.set('building', state.building);
  if (state.wing) params.set('wing',state.wing);
  for (const letter of COMPARISON_LETTERS) {
    const pin = state.comparisonSlots?.[letter];
    if (pin && pin.plan === state.plan && VALID_INTERACTIVE_PLOTS.has(pin.plot) && sceneId(pin.aptId))
      params.set(`slot${letter}`,`${pin.plan === 'base_2019' ? 'base' : 'sheves'},${pin.plot},${pin.aptId}`);
  }
  // An absent view means project default on legacy links, not Top Map.
  if (state.view) params.set('view', state.view);
  const pose = state.pose && encodeCameraPose(state.pose);
  if (pose) params.set('pose', pose);
  if (state.pace && state.pace !== presetPace(state.view ?? 'west_uphill')) params.set('pace', state.pace);
  if (sceneId(state.pin)) {
    params.set('pin', state.pin);
    if (state.guideOpen === true && state.nearbyEnabled !== false) params.set('guide', '1');
  }
  if (state.category && state.category !== 'all') params.set('category', state.category);
  if (state.layers && maskOf(state.layers) !== maskOf(DEFAULT_LAYERS)) params.set('layers', String(maskOf(state.layers)));
  if (state.approvedNearby) params.set('approved', '1');
  if (state.futureSightlineRisk) params.set('futrisk', '1');
  if (state.section) params.set('cut', `${state.section.id},${Number(state.section.z.toFixed(2))}`);
  if (state.terrain && state.terrain !== 'proposed') params.set('terrain', state.terrain);
  if (state.style && state.style !== 'concept') params.set('style', state.style);
  if (state.satelliteOverlay === false) params.set('sat', '0');
  else if (state.satelliteOverlay && state.explicitAerial) params.set('sat','1');
  if (state.nearbyEnabled === false) params.set('nearby','0');
  if (state.plan) params.set('plan', state.plan === 'base_2019' ? 'base' : 'sheves');
  if (state.season && state.season !== 'equinox') params.set('season', state.season);
  if (state.visibilityMode === 'hazy') params.set('vis', 'hazy');
  if (state.hour !== undefined && Math.abs(state.hour - 15.5) > 0.00005) {
    params.set('hour', String(Number(state.hour.toFixed(4))));
  }
  const q = params.toString();
  return q ? `?${q}` : '';
}
