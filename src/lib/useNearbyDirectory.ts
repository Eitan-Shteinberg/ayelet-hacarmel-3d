import { useEffect, useRef, useState } from 'react';
import type { ExistingPlace, LocalEN, NearbyDirectory, NearbyReference, PlannedPlace, RouteDirectory } from './nearby';
import type { BoundsEN } from './geo';

export type NearbyLoadState = { status: 'idle' | 'loading' | 'error' } |
  { status: 'ready'; directory: NearbyDirectory; geometry: 'loading' | 'ready' | 'error' };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const point = (v: unknown): v is LocalEN => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const bounds = (v: unknown): v is BoundsEN => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) && v[0] < v[2] && v[1] < v[3];
const sourceLink = (v: unknown) => typeof v === 'string' && /^https:\/\/[^/]+/i.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
type Anchors = [number,number,number][];
const anchors = (v: unknown): v is Anchors => Array.isArray(v) && v.length > 0 && v.every(a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite));
const coords = (v: unknown): v is LocalEN[] => Array.isArray(v) && v.length >= 2 && v.every(point);
const paths = (v: unknown): v is LocalEN[][] => Array.isArray(v) && v.every(coords);
function reference(v: unknown): v is NearbyReference {
  return object(v) && text(v.name_en) && text(v.name_he) && point(v.pos_local) &&
    typeof v.lat === 'number' && Math.abs(v.lat) <= 90 && typeof v.lon === 'number' && Math.abs(v.lon) <= 180;
}
function place(v: unknown): v is ExistingPlace & { anchors_local?: Anchors } {
  if (!object(v) || !reference(v)) return false;
  return text(v.id) && ['street','landmark','entrance','destination'].includes(String(v.kind)) &&
    v.status === 'existing' && typeof v.in_model === 'boolean' &&
    (!v.in_model || Number.isFinite(v.y_asl_m)) && !(v.in_model && v.kind === 'destination') &&
    text(v.verified_date) && text(v.source) && sourceLink(v.source_url) &&
    (v.anchors_local === undefined || anchors(v.anchors_local)) &&
    (v.road_paths === undefined || paths(v.road_paths));
}
export function decodeNearbyDirectory(v: unknown): NearbyDirectory {
  if (!object(v) || !text(v.generated_utc) || !text(v.verified_date) || !Array.isArray(v.items) || !v.items.every(place) ||
      !reference(v.neighborhood_origin) || !reference(v.public_road_origin) || !sourceLink(v.public_road_origin.source_url) ||
      !bounds(v.regional_bounds_local) || !coords(v.coastline_inset_en) || !coords(v.route4_inset_en) || !Array.isArray(v.planned_streets) ||
      (v.unnamed_roads !== undefined && !paths(v.unnamed_roads)) || (v.unnamed_surfaces !== undefined && !paths(v.unnamed_surfaces))) {
    throw new Error('Invalid local wayfinding directory');
  }
  const date = v.verified_date;
  const planned = v.planned_streets.map((p: unknown): PlannedPlace => {
    if (!object(p) || (p.id !== 'planned-street-3' && p.id !== 'planned-street-5') || p.status !== 'planned' ||
        !text(p.name_he) || !text(p.name_en) || !text(p.source) || !anchors(p.anchors_local) ||
        (p.source_url !== undefined && !sourceLink(p.source_url)) || (p.surface !== undefined && !paths(p.surface))) throw new Error('Invalid planned street');
    const [e,n,y] = p.anchors_local[Math.floor(p.anchors_local.length/2)];
    return {...p,id:p.id,status:'planned',kind:'street',in_model:true,pos_local:[e,n],y_asl_m:y,name_en:p.name_en,
      name_he:p.name_he,source:p.source,verified_date:date,road_anchor:p.anchors_local};
  });
  const items = v.items.map(p => ({...p,road_anchor:p.anchors_local}));
  const ids = [...items,...planned].map(p => p.id);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate wayfinding ID');
  const officialLinks: Record<string,string> = {};
  if (object(v.sources) && object(v.sources.identity_checks)) {
    for (const [id, url] of Object.entries(v.sources.identity_checks)) {
      if (typeof url !== 'string' || !sourceLink(url)) throw new Error('Invalid place reference link');
      officialLinks[id] = url;
    }
  }
  return {places:items, planned_streets:planned,verified_date:date,neighborhood_center:v.neighborhood_origin, departure:v.public_road_origin,
    regional_bounds_local:v.regional_bounds_local,coastline:v.coastline_inset_en,route4:[v.route4_inset_en],
    unnamed_roads:v.unnamed_roads,unnamed_surfaces:v.unnamed_surfaces,officialLinks,
    attribution:text(v.attribution) ? v.attribution : '© OpenStreetMap contributors · ODbL'};
}

export function attachNearbyGeometry(base: NearbyDirectory, v: unknown): NearbyDirectory {
  if (!object(v) || v.verified_date !== base.verified_date || v.attribution !== base.attribution ||
      !object(v.road_paths) || !object(v.planned_surfaces) || !paths(v.unnamed_roads) || !paths(v.unnamed_surfaces)) {
    throw new Error('Unmatched Nearby street geometry');
  }
  const roads = v.road_paths, surfaces = v.planned_surfaces;
  const places = base.places.map(p => {
    if (p.kind !== 'street') return p;
    const lines = roads[p.id];
    if (!paths(lines) || !lines.length) throw new Error(`Missing geometry for ${p.id}`);
    return {...p,road_paths:lines};
  });
  const planned = base.planned_streets.map(p => {
    const rings = surfaces[p.id];
    if (!paths(rings) || !rings.length || rings.some(r => r.length < 3)) throw new Error(`Missing plan surface for ${p.id}`);
    return {...p,surface:rings};
  });
  return {...base,places,planned_streets:planned,unnamed_roads:v.unnamed_roads,unnamed_surfaces:v.unnamed_surfaces};
}

async function fetchLocal(name: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${name}`,{signal});
  if (!response.ok) throw new Error(`${name} HTTP ${response.status}`);
  return response.json();
}

/** Load on the first eligible view, independently of opening the guide. */
export function useNearbyDirectory(enabled: boolean) {
  const [state, setState] = useState<NearbyLoadState>({status:'idle'});
  const [attempt, setAttempt] = useState(0);
  const base = state.status === 'ready' ? state.directory : null;
  const geometryReady = state.status === 'ready' && state.geometry === 'ready';
  useEffect(() => {
    if (!enabled || geometryReady) return;
    const controller = new AbortController();
    setState(base ? {status:'ready', directory:base, geometry:'loading'} : {status:'loading'});
    void (async () => {
      await Promise.resolve(); // StrictMode can cancel an uncommitted mount before the request.
      if (controller.signal.aborted) return;
      const directory = base
        ? attachNearbyGeometry(base,await fetchLocal('local-wayfinding-geometry.json',controller.signal))
        : decodeNearbyDirectory(await fetchLocal('local-wayfinding.json',controller.signal));
      if (!controller.signal.aborted) setState({status:'ready',directory,geometry:base ? 'ready' : 'loading'});
    })().catch(error => {
      if (controller.signal.aborted) return;
      console.warn(base ? 'Nearby label geometry unavailable' : 'Nearby directory unavailable', error);
      setState(base ? {status:'ready',directory:base,geometry:'error'} : {status:'error'});
    });
    return () => controller.abort();
  }, [enabled, base, geometryReady, attempt]);
  return {state, retry: () => setAttempt(n => n+1)};
}

/** No request, decompression or route decoder until a public place is selected in the open guide. */
export function useNearbyRoutes(directory: NearbyDirectory | null, enabled: boolean) {
  const [data,setData] = useState<RouteDirectory | null>(null), [error,setError] = useState(false);
  const [attempt,retry] = useState(0);
  const latest = useRef(directory);
  latest.current = directory;
  const date = directory?.verified_date, ready = data !== null && data.directoryDate === date;
  useEffect(() => {
    const base = latest.current;
    if (!enabled || ready || !base) return;
    const controller = new AbortController();
    setError(false);
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      const [raw,{decodeNearbyRoutes}] = await Promise.all([fetchLocal('local-wayfinding-routes.json',controller.signal),import('./nearbyRoutes')]);
      if (!controller.signal.aborted) setData(decodeNearbyRoutes(base,raw));
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [enabled,date,ready,attempt]);
  return {data:ready ? data : null,error,retry:() => retry(n => n+1)};
}
