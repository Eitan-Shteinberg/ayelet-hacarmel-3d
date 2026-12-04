import { Vector3, type Camera } from 'three';
import { placeFilters, type LocalEN, type NearbyDirectory, type NearbyFilter, type NearbyPlace } from './nearby';

const STREET_NEAR = 120, ROAD_TIE = 6, STREET_RANGE = 1100, CELL = 128;
type RoadSegment = { id: string | null; a: LocalEN; b: LocalEN };
function foot(a: LocalEN, b: LocalEN, x: number, n: number): LocalEN {
  const dx = b[0]-a[0], dn = b[1]-a[1];
  const t = Math.max(0, Math.min(1, ((x-a[0])*dx + (n-a[1])*dn)/(dx*dx + dn*dn || 1)));
  return [a[0]+t*dx, a[1]+t*dn];
}
function inside(ring: LocalEN[], x: number, n: number) {
  let odd = false;
  for (let i=0, j=ring.length-1; i<ring.length; j=i++) {
    const [a,b] = ring[i], [c,d] = ring[j];
    if ((b>n) !== (d>n) && x < (c-a)*(n-b)/(d-b)+a) odd = !odd;
  }
  return odd;
}

/** Only mapped street lines and the actual footprint of a named plan cell supply names. */
export class NearbyRoadIndex {
  private bins = new Map<string, RoadSegment[]>();
  private surfaces: { ring: LocalEN[]; id: string | null; minX: number; maxX: number; minN: number; maxN: number }[] = [];

  constructor(directory: NearbyDirectory) {
    const add = (a: LocalEN, b: LocalEN, id: string | null) => {
      const segment = {a,b,id};
      for (let i=Math.floor(Math.min(a[0],b[0])/CELL); i<=Math.floor(Math.max(a[0],b[0])/CELL); i++)
        for (let j=Math.floor(Math.min(a[1],b[1])/CELL); j<=Math.floor(Math.max(a[1],b[1])/CELL); j++) {
          const key = `${i},${j}`, bin = this.bins.get(key);
          if (bin) bin.push(segment); else this.bins.set(key,[segment]);
        }
    };
    const path = (line: LocalEN[], id: string | null) => {
      for (let i=1; i<line.length; i++) add(line[i-1],line[i],id);
    };
    const surface = (ring: LocalEN[], id: string | null) => {
      if (ring.length<3) return;
      const xs = ring.map(q => q[0]), ns = ring.map(q => q[1]);
      this.surfaces.push({ring,id,minX:Math.min(...xs),maxX:Math.max(...xs),minN:Math.min(...ns),maxN:Math.max(...ns)});
      path(ring,null); add(ring[ring.length-1],ring[0],null);
    };
    for (const p of [...directory.places,...directory.planned_streets]) {
      if (p.kind !== 'street') continue;
      const id = p.status === 'existing' && p.in_model ? p.id : null;
      if (p.road_paths?.length) for (const line of p.road_paths) path(line,id);
      else for (const [e,n] of p.road_anchor ?? []) add([e,n],[e,n],id);
      if (p.status==='planned') for (const ring of p.surface ?? []) surface(ring,p.id);
    }
    for (const line of directory.unnamed_roads ?? []) path(line,null);
    for (const ring of directory.unnamed_surfaces ?? []) surface(ring,null);
  }

  nearest(x: number, n: number, forwardE: number, forwardN: number) {
    const surfaces = this.surfaces.filter(s => x>=s.minX && x<=s.maxX && n>=s.minN && n<=s.maxN && inside(s.ring,x,n));
    if (surfaces.length) {
      const {id,ring} = surfaces[0];
      if (!id || surfaces.some(s => s.id !== id)) return null;
      let pos: LocalEN = [x,n];
      for (let step=2; step<=28; step+=2) {
        const q: LocalEN = [x+step*forwardE,n+step*forwardN];
        if (!inside(ring,...q)) break;
        pos = q;
      }
      return {id,pos};
    }
    const radius = STREET_NEAR+ROAD_TIE, seen = new Set<RoadSegment>();
    const best = new Map<string | null,number>();
    for (let i=Math.floor((x-radius)/CELL); i<=Math.floor((x+radius)/CELL); i++)
      for (let j=Math.floor((n-radius)/CELL); j<=Math.floor((n+radius)/CELL); j++)
        for (const seg of this.bins.get(`${i},${j}`) ?? []) {
          if (seen.has(seg)) continue;
          seen.add(seg);
          const [e,m] = foot(seg.a,seg.b,x,n), d = Math.hypot(e-x,m-n);
          if (d < (best.get(seg.id) ?? Infinity)) best.set(seg.id,d);
        }
    const [first,second] = [...best].sort((a,b) => a[1]-b[1]);
    if (!first?.[0] || first[1]>STREET_NEAR || (second && second[1]<=first[1]+ROAD_TIE)) return null;
    // At walking height the perpendicular foot may be directly under the camera.
    // Place the badge on the same mapped street a little ahead, never in mid-air at the eye.
    const e = x+forwardE*28, m = n+forwardN*28;
    let pos: LocalEN | null = null, min = Infinity;
    for (const seg of seen) {
      if (seg.id !== first[0]) continue;
      let q = foot(seg.a,seg.b,e,m);
      if (Math.hypot(q[0]-x,q[1]-n)>STREET_NEAR) q=foot(seg.a,seg.b,x,n);
      const d = Math.hypot(q[0]-e,q[1]-m);
      if (d<min && Math.hypot(q[0]-x,q[1]-n)<=STREET_NEAR) { min=d; pos=q; }
    }
    return pos ? {id:first[0],pos} : null;
  }
}

export type LabelRect = { left: number; top: number; right: number; bottom: number };
export type LabelCandidate = {
  id: string; kind: NearbyPlace['kind']; world: Vector3; x: number; y: number; distance: number;
};
export type PlacedLabel = LabelCandidate & { width: number; height: number };
const ndc = new Vector3();
export function projectLabel(world: Vector3, camera: Camera, width: number, height: number) {
  ndc.copy(world).project(camera);
  if (!(Math.abs(ndc.x)<=1 && Math.abs(ndc.y)<=1 && Math.abs(ndc.z)<=1)) return null;
  return {x:(1+ndc.x)*width/2, y:(1-ndc.y)*height/2};
}

export function nearbyCandidates(directory: NearbyDirectory, roads: NearbyRoadIndex, camera: Camera,
  groundY: (x: number,z: number) => number, width: number, height: number, streetPreset: boolean,
  cameraRange: number, filter: NearbyFilter, selectedId: string | null, hoveredId: string | null,
  previous: ReadonlyMap<string, PlacedLabel>) {
  const eye = camera.position, low = streetPreset || eye.y-groundY(eye.x,eye.z) <= 18;
  const forward = camera.getWorldDirection(new Vector3()), norm = Math.hypot(forward.x,forward.z) || 1;
  const street = low ? roads.nearest(eye.x,-eye.z,forward.x/norm,-forward.z/norm) : null;
  const out: LabelCandidate[] = [];
  for (const p of [...directory.places,...directory.planned_streets]) {
    if (!p.in_model || (filter !== 'all' && placeFilters[p.kind] !== filter)) continue;
    if (low && p.id !== street?.id && !(p.kind === 'landmark' && p.id === selectedId)) continue;
    if (!low && ((p.kind === 'street' && cameraRange>STREET_RANGE) ||
      (p.status==='planned' && p.id!==selectedId && p.id!==hoveredId))) continue;
    let best: LabelCandidate | undefined, bestScore = Infinity;
    const old = previous.get(p.id);
    const consider = (e: number,n: number,y?: number | null) => {
      const dx = e-eye.x, dz = -n-eye.z;
      if (p.kind === 'street' && dx*dx+dz*dz > STREET_RANGE*STREET_RANGE) return;
      // ASL is not height above the ground. Use the active surface if the plan has raised it.
      const ground = groundY(e,-n);
      const world = new Vector3(e,Math.max(ground,y ?? ground)+(p.kind === 'street' ? 2.2 : 4),-n);
      const distance = eye.distanceTo(world);
      if (p.kind === 'street' && distance>STREET_RANGE) return;
      const screen = projectLabel(world,camera,width,height);
      if (!screen || (old && !labelFits(screen.x, screen.y, old.width, old.height, width, height))) return;
      const score = distance - (old?.world.equals(world) ? 150 : 0);
      if (score < bestScore) { bestScore=score; best={id:p.id,kind:p.kind,world,distance,...screen}; }
    };
    if (low && street && p.id === street.id) consider(...street.pos);
    else if (p.kind === 'street' && p.road_anchor?.length)
      for (const [e,n,y] of p.road_anchor) consider(e,n,y);
    else consider(...p.pos_local,p.y_asl_m);
    if (best) out.push(best);
  }
  return out;
}

export function labelRect(c: PlacedLabel): LabelRect {
  return {left:c.x-c.width/2,right:c.x+c.width/2,top:c.y-c.height/2,bottom:c.y+c.height/2};
}
export function labelFits(x: number,y: number,w: number,h: number,width: number,height: number) {
  return x-w/2>=4 && y-h/2>=4 && x+w/2<=width-4 && y+h/2<=height-4;
}
function overlaps(a: LabelRect, b: LabelRect, pad: number) {
  return a.left<b.right+pad && a.right>b.left-pad && a.top<b.bottom+pad && a.bottom>b.top-pad;
}

/** Pinned/hovered items still obey every visibility rule. At most one extra badge, even when both differ. */
export function layoutNearby(labels: PlacedLabel[], width: number, height: number, mobile: boolean,
  selected: string | null, hovered: string | null, previous: ReadonlyMap<string, PlacedLabel>,
  reserved: LabelRect[], clear: (label: PlacedLabel) => boolean, overview: boolean, keepIncumbents = false) {
  const focus = (id: string) => id===selected ? 0 : id===hovered ? 1 : 2;
  const civic = (p: PlacedLabel) => overview && (p.kind === 'entrance' || p.kind === 'landmark') ? 0 : 1;
  const score = (p: PlacedLabel) => p.distance * (previous.has(p.id) ? .85 : 1);
  labels.sort((a,b) => focus(a.id)-focus(b.id) ||
    (keepIncumbents ? Number(previous.has(b.id))-Number(previous.has(a.id)) : 0) ||
    civic(a)-civic(b) || score(a)-score(b) || a.id.localeCompare(b.id));
  const visible = new Map<string, PlacedLabel>(), occupied: LabelRect[] = [];
  let extra = 0;
  for (const c of labels) {
    if (visible.size >= (mobile ? 3 : 6)+extra) break;
    const box = labelRect(c), pad = previous.has(c.id) ? 3 : 10;
    if (box.left<4 || box.top<4 || box.right>width-4 || box.bottom>height-4 ||
      reserved.some(b => overlaps(box,b,5)) || occupied.some(b => overlaps(box,b,pad)) || !clear(c)) continue;
    visible.set(c.id,c); occupied.push(box);
    if (focus(c.id)<2) extra=1;
  }
  return visible;
}
