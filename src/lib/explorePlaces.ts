import { inferProjectForPlot } from './geo';
import type { NearbyDirectory, NearbyPlace } from './nearby';
import { SCENIC_STOPS } from './scenicStops';
import type { Point3, StopId } from '../store/flightGuide';
import type { Building1961, Language, Project1961Data } from '../types';

type Label = Record<Language, string>;
type Kind = NearbyPlace['kind'] | 'stop' | 'plot' | 'building';
export type ExplorePlace = {
  id: string; point: Point3; inModel: boolean; plot?: string; building?: string;
  name: Label; description: Label; stop?: StopId;
  kind?: Kind; restriction?: 'offmap' | 'orientation' | 'edge'; aliases?: string;
};
export const kindLabel: Record<Kind, Label> = {
  stop: { en: 'Tour stop', he: 'תחנה בסיור' }, street: { en: 'Street', he: 'רחוב' },
  landmark: { en: 'Landmark', he: 'נקודת ציון' }, entrance: { en: 'Junction', he: 'צומת' },
  destination: { en: 'Regional reference', he: 'נקודת ייחוס אזורית' },
  plot: { en: 'Plot', he: 'מגרש' }, building: { en: 'Building', he: 'בניין' },
};

const aliases: Record<string, string> = {
  'street-dolfin': 'Dolphin', 'street-weizmann': 'Weizman Weitzman', 'street-etzel': 'Etsel Irgun אצ"ל',
  'street-jabotinsky': 'Jabotinski Zhabotinsky', 'street-sharett': 'Sharet',
  'street-hashahaf': 'HaShachaf', 'street-route-4': 'Highway 4 Road 4 כביש החוף הישן',
  'street-route-2': 'Highway 2 Road 2 כביש החוף', 'street-milhemet-sheshet-hayamim': 'Six Day War',
  'street-sderot-menachem-begin': 'Menachem Begin Boulevard Menahem',
  'street-sderot-ariel-sharon': 'Ariel Sharon Boulevard',
  'city-hall': 'municipality town hall עירייה עיריה', 'municipal-library': 'ספריה',
  'community-center': 'community center matnas', 'lev-hair': 'Lev Ha Ir',
  'sammy-ofer': 'Sami Ofer', matam: 'high tech park high-tech park', 'hof-hacarmel': 'Hof Hakarmel Hof Ha Carmel',
};

function nearbyPlace(p: NearbyPlace, directory: NearbyDirectory): ExplorePlace {
  const [e, n] = p.pos_local, [w, s, east, north] = directory.regional_bounds_local;
  // An inset pin, especially the northern junction, is not a suitable chase-camera approach.
  const restriction = !p.in_model ? 'offmap' : p.orientation_only || p.id === 'police-station' ? 'orientation'
    : Math.min(e-w, east-e, n-s, north-n) < 80 ? 'edge' : undefined;
  const category = kindLabel[p.kind], planned = p.status === 'planned';
  return {
    id: p.id, kind: p.kind, name: { en: p.name_en, he: p.name_he }, inModel: p.in_model,
    point: [e, p.y_asl_m ?? 0, -n], restriction,
    description: { en: p.subtitle_en || (planned ? 'Illustrative planned street' : `${category.en} in the local directory`),
      he: p.subtitle_he || (planned ? 'רחוב מתוכנן בהמחשה' : `${category.he} במדריך המקומי`) },
    aliases: `${p.id.replaceAll('-', ' ')} ${aliases[p.id] ?? ''} ${p.name_en.replace(/([a-z])([A-Z])/g, '$1 $2')}`,
  };
}

function buildingPoint(b: Building1961): Point3 {
  // Paired buildings can share a plan origin. Use their actual modeled roof centers.
  const roof = b.volumes.find(v => v.kind === 'vault_roof') ?? b.volumes.find(v => v.kind === 'core');
  const u = roof ? (roof.u0 + roof.u1)/2 : 0, v = roof ? (roof.v0 + roof.v1)/2 : 0;
  const c = Math.cos(b.angle_rad), s = Math.sin(b.angle_rad);
  return [b.center_local[0] + u*c - v*s, b.roof_peak_asl_m, -b.center_local[1] - u*s - v*c];
}

export function explorePlaces(directory: NearbyDirectory | null, project?: Project1961Data): ExplorePlace[] {
  const result: ExplorePlace[] = SCENIC_STOPS.map(s => ({
    id: `stop-${s.id}`, kind: 'stop', stop: s.id, name: s.name, description: s.description,
    point: [...s.point], inModel: true, aliases: `ridge to sea מהרכס לים ${s.id}`,
  }));
  if (directory) result.push(...[...directory.places, ...directory.planned_streets].map(p => nearbyPlace(p, directory)));
  for (const p of project?.plots ?? []) {
    const projectId = inferProjectForPlot(p.plot), plot = p.plot;
    const label = { en: `Plot ${plot}`, he: `מגרש ${plot}` };
    const description = { en: `Project ${projectId} · proposed model`, he: `פרויקט ${projectId} · מודל מוצע` };
    result.push({ id: `plot-${plot}`, kind: 'plot', name: label, description, plot, inModel: true,
      point: [p.centroid_3js[0], Math.max(p.centroid_3js[1], ...p.buildings.map(b => b.roof_peak_asl_m)), p.centroid_3js[2]],
      aliases: `plot${plot} מגרש${plot} parcel lot ${plot} ${projectId}` });
    for (const b of p.buildings) result.push({ id: `building-${b.code}`, kind: 'building', plot, building: b.code,
      point: buildingPoint(b), inModel: true,
      name: { en: `Building ${b.code}`, he: b.name_he.startsWith('בניין') ? b.name_he : `בניין ${b.code}` },
      description: { en: `${label.en} · ${description.en}`, he: `${label.he} · ${description.he}` },
      aliases: `${b.id} building${b.code} בנין ${b.code} ${b.name_en} ${b.name_he} ${label.en} ${label.he} ${b.prototype} ${projectId}` });
  }
  return result;
}

const fold = (s: string) => s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
  .replace(/['"’‘״׳`]/gu, '').replace(/[ךםןףץ]/gu, c => 'כמנפצ'['ךםןףץ'.indexOf(c)])
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function searchExplorePlaces(places: ExplorePlace[], query: string): ExplorePlace[] {
  const needle = fold(query);
  if (!needle) return places;
  const terms = needle.split(/\s+/);
  const rank = (p: ExplorePlace) => {
    const names = [fold(p.name.en), fold(p.name.he)];
    if (names.includes(needle)) return 0;
    if (names.some(n => n.startsWith(needle))) return 1;
    const kind = p.kind ? kindLabel[p.kind] : null;
    const text = fold([...names, p.aliases, kind?.en, kind?.he, p.description.en, p.description.he].join(' '));
    return terms.every(t => text.includes(t)) ? 2 : 3;
  };
  return places.map(place => ({ place, score: rank(place) })).filter(row => row.score < 3)
    .sort((a,b) => a.score-b.score).map(row => row.place);
}

export const canJumpToPlace = (p: ExplorePlace) => p.inModel && !p.restriction && p.point.every(Number.isFinite);
export const mapDistance = (a: Point3, b: Point3) => Math.hypot(b[0]-a[0], b[2]-a[2]);
export const mapBearing = (a: Point3, b: Point3) => (Math.atan2(b[0]-a[0], a[2]-b[2])*180/Math.PI + 360) % 360;
export function flightDistanceText(m: number, lang: Language) {
  return m < 1000 ? `${Math.round(m)} ${lang === 'he' ? 'מ׳' : 'm'}` : `${(m/1000).toFixed(1)} ${lang === 'he' ? 'ק״מ' : 'km'}`;
}
