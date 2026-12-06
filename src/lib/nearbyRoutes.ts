import { routeEligible, type EndpointRole, type LocalEN, type MappedRoute, type NearbyDirectory,
  type RouteDirectory, type RouteEndpoint, type RouteReason } from './nearby';

function invalid(): never { throw new Error('Invalid or unmatched mapped routes'); }
const obj = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const positive = (v: unknown): v is number => integer(v) && v > 0;
const nonnegative = (v: unknown): v is number => integer(v) && v >= 0;
const reasons: RouteReason[] = ['disconnected','reference','access','highway'];
const roles: EndpointRole[] = ['street','junction','junction-path','junction-road','stop-road','stop-path'];

/** v1: drive/walk rows; segment starts are absolute ITM-local metres, then signed EN deltas. */
export function decodeNearbyRoutes(base: NearbyDirectory, v: unknown): RouteDirectory {
  if (!obj(v) || v.v !== 1 || v.origin !== 703428276 || !base.departure.source_url?.endsWith('/node/703428276') ||
      v.directory_date !== base.verified_date || v.credit !== base.attribution || typeof v.date !== 'string' ||
      !/^\d{4}-\d\d-\d\d$/.test(v.date) || typeof v.dsm !== 'string' ||
      !v.dsm.startsWith('https://copernicus-dem-30m.s3.amazonaws.com/') || typeof v.dsm_credit !== 'string' ||
      !Array.isArray(v.endpoints) || !Array.isArray(v.segments) || !obj(v.routes)) return invalid();
  const endpoints = v.endpoints.map((p: unknown): RouteEndpoint => {
    if (!Array.isArray(p) || p.length !== 8) return invalid();
    const [node,way,lon,lat,offset,role,name_en,name_he] = p;
    if (!positive(node) || !positive(way) || !integer(lon) || lon < 349460000 || lon > 349900000 ||
        !integer(lat) || lat < 327350000 || lat > 327960000 || !nonnegative(offset) || offset > 90 ||
        !roles.includes(role) || typeof name_en !== 'string' || !name_en || typeof name_he !== 'string' || !name_he) return invalid();
    return {node,way,lat:lat/1e7,lon:lon/1e7,offset,role,name_he,name_en};
  });
  const lines = v.segments.map((p: unknown): LocalEN[] => {
    if (!Array.isArray(p) || p.length < 4 || p.length % 2 || !p.every(integer)) return invalid();
    const line: LocalEN[] = [];
    let e=0,n=0;
    for (let i=0; i<p.length; i+=2) {
      e+=p[i]; n+=p[i+1];
      if (Math.max(Math.abs(e),Math.abs(n)) > 9000) return invalid();
      line.push([e,n]);
    }
    return line;
  });
  function row(r: unknown): MappedRoute | RouteReason {
    if (typeof r === 'string' && reasons.includes(r as RouteReason)) return r as RouteReason;
    if (!Array.isArray(r) || r.length !== 7) return invalid();
    const [ref,metres,mesh,dsm,up,down,segments] = r;
    if (!nonnegative(ref) || !endpoints[ref] || !positive(metres) || ![mesh,dsm,up,down].every(nonnegative) ||
        mesh+dsm > metres+1 || !Array.isArray(segments) || !segments.length) return invalid();
    const path: LocalEN[] = [];
    for (const i of segments) {
      if (!nonnegative(i) || !lines[i]) return invalid();
      const part = lines[i], last = path.at(-1);
      if (last && (last[0] !== part[0][0] || last[1] !== part[0][1])) return invalid();
      path.push(...(last ? part.slice(1) : part));
    }
    if (Math.hypot(path[0][0]-base.departure.pos_local[0],path[0][1]-base.departure.pos_local[1]) > 1) return invalid();
    return {endpoint:endpoints[ref],metres,mesh,dsm,up,down,path};
  }
  const allowed = new Set(base.places.filter(routeEligible).map(p => p.id));
  const routes: RouteDirectory['routes'] = {};
  for (const [id,pair] of Object.entries(v.routes)) {
    if (!allowed.delete(id) || !Array.isArray(pair) || pair.length !== 2) return invalid();
    routes[id] = {drive:row(pair[0]),walk:row(pair[1])};
  }
  if (allowed.size) return invalid();
  return {date:v.date, directoryDate:base.verified_date, dsmUrl:v.dsm, dsmCredit:v.dsm_credit, routes};
}
