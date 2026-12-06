import type { CameraPresetId, Language, Plot1961, SeasonId } from '../types';
import type { BoundsEN } from './geo';
import { getSeasonSolarPresets, solarAngles } from './solar';

export type LocalEN = [east: number, north: number];
export type NearbyFilter = 'all' | 'street' | 'landmark' | 'entrance' | 'destination';
export interface NearbyReference {
  name_en: string; name_he: string; pos_local: LocalEN;
  lat: number; lon: number; source_url?: string;
}
interface PlaceLabel {
  id: string;
  kind: 'street' | 'landmark' | 'entrance' | 'destination';
  in_model: boolean;
  name_en: string; name_he: string; pos_local: LocalEN;
  y_asl_m?: number | null;
  source: string;
  source_url?: string;
  verified_date: string;
  subtitle_he?: string;
  subtitle_en?: string;
  orientation_only?: boolean;
  road_anchor?: [east: number, north: number, asl: number][];
  road_paths?: LocalEN[][];
}
export interface ExistingPlace extends PlaceLabel, NearbyReference { status: 'existing'; source_url: string }
export interface PlannedPlace extends PlaceLabel { status: 'planned'; kind:'street'; in_model:true; surface?:LocalEN[][] }
export type NearbyPlace = ExistingPlace | PlannedPlace;
export interface NearbyDirectory {
  verified_date: string;
  places: ExistingPlace[];
  planned_streets: PlannedPlace[];
  neighborhood_center: NearbyReference;
  departure: NearbyReference;
  regional_bounds_local: BoundsEN;
  coastline: LocalEN[];
  route4: LocalEN[][];
  unnamed_roads?: LocalEN[][];
  unnamed_surfaces?: LocalEN[][];
  officialLinks?: Record<string,string>;
  attribution: string;
}

export const nameOf = (p: Pick<NearbyReference, 'name_he' | 'name_en'>, lang: Language) =>
  lang === 'he' ? p.name_he : p.name_en;
export const placeFilters: Record<NearbyPlace['kind'], NearbyFilter> = {
  street: 'street', landmark: 'landmark', entrance: 'entrance', destination: 'destination',
};

const aliases: Record<string, string> = {
  matam: 'מתם מתמ high tech park high-tech park',
  'sammy-ofer': 'sami ofer sammy ofer stadium סמי עופר',
  'hof-hacarmel': 'hof hacarmel hof hakarmel hof ha carmel חוף הכרמל',
};
function searchText(s: string) {
  return s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/['"’‘״׳`]/gu,'')
    .replace(/[ךםןףץ]/gu, c => 'כמנפצ'['ךםןףץ'.indexOf(c)]).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export function searchNearby(places: NearbyPlace[], category: NearbyFilter, query: string) {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  return places.filter(p => {
    if (category !== 'all' && p.kind !== category) return false;
    if (!words.length) return true;
    const text = searchText([p.name_he,p.name_en,p.subtitle_he,p.subtitle_en,aliases[p.id]].filter(Boolean).join(' '));
    return words.every(w => text.includes(w));
  });
}

type ViewContext = { cameraPreset: CameraPresetId; sectionEnabled: boolean; season: SeasonId; sunHour: number;
  sunsetPlayback: string; chooserOpen: boolean; provenanceOpen: boolean };
export function nearbyViewAllowed(s: ViewContext) {
  if (s.chooserOpen || s.provenanceOpen || s.cameraPreset.startsWith('balcony') || s.cameraPreset === 'section' ||
      s.sectionEnabled || s.sunsetPlayback !== 'idle') return false;
  const {actualSunset} = getSeasonSolarPresets(s.season);
  return s.sunHour < actualSunset-1 || solarAngles(s.season,s.sunHour).altitudeDeg > 4;
}

/** Labels stay quiet at sunset; an explicit directory search doesn't draw labels or move the camera. */
export function directoryAllowed(s: ViewContext) {
  return !s.chooserOpen && !s.provenanceOpen && !s.cameraPreset.startsWith('balcony') && s.cameraPreset !== 'section' && !s.sectionEnabled;
}

export function nearbyOrigin(directory: NearbyDirectory, plot: Plot1961 | null, lang: Language): { name: string; pos: LocalEN } {
  return plot ? { name: `${lang === 'he' ? 'מגרש' : 'Plot'} ${plot.plot}`, pos: [plot.centroid_3js[0], -plot.centroid_3js[2]] }
    : { name: nameOf(directory.neighborhood_center, lang), pos: directory.neighborhood_center.pos_local };
}
export function straightLineMetres(from: LocalEN, to: LocalEN) { return Math.hypot(to[0]-from[0], to[1]-from[1]); }
export function distanceText(metres: number, lang: Language) {
  if (metres < 1000) return `≈${Math.round(metres/10)*10} ${lang === 'he' ? 'מ׳' : 'm'}`;
  return `≈${(metres/1000).toFixed(1)} ${lang === 'he' ? 'ק״מ' : 'km'}`;
}

export type RouteMode = 'drive' | 'walk';
export type RouteReason = 'disconnected' | 'reference' | 'access' | 'highway';
export type EndpointRole = 'street' | 'junction' | 'junction-path' | 'junction-road' | 'stop-road' | 'stop-path';
export interface RouteEndpoint {
  node: number; way: number; lat: number; lon: number; offset: number; role: EndpointRole; name_en: string; name_he: string;
}
export interface MappedRoute {
  endpoint: RouteEndpoint; metres: number; mesh: number; dsm: number; up: number; down: number; path: LocalEN[];
}
export interface RouteDirectory {
  date: string; directoryDate: string; dsmUrl: string; dsmCredit: string;
  routes: Record<string, Record<RouteMode, MappedRoute | RouteReason>>;
}
export function routeEligible(p: NearbyPlace): p is ExistingPlace {
  return p.status === 'existing' && !p.orientation_only && (p.kind !== 'landmark' ||
    ['city-hall','municipal-library','lev-hair','community-center','kedem-hotel','link','victory'].includes(p.id));
}
export function externalDirections(from: NearbyReference, to: RouteEndpoint, mode: RouteMode) {
  const google = new URL('https://www.google.com/maps/dir/');
  google.search = new URLSearchParams({ api: '1', origin: `${from.lat},${from.lon}`, destination: `${to.lat},${to.lon}`,
    travelmode: mode === 'drive' ? 'driving' : 'walking' }).toString();
  // Waze live directions accepts explicit point origins, unlike a navigation deeplink (which uses the device).
  const waze = new URL('https://www.waze.com/live-map/directions');
  waze.search = new URLSearchParams({ from: `ll.${from.lat},${from.lon}`, to: `ll.${to.lat},${to.lon}` }).toString();
  return { google: google.href, waze: mode === 'drive' ? waze.href : null };
}
