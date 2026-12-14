import * as THREE from 'three';
import type { Building1961, BuildingBounds, BuildingVolume } from '../types';

type Detail = [u: number, y: number, v: number, du: number, dy: number, dv: number, color: string];
export type PrototypeFamily = 'E' | 'A' | 'B' | 'O';
export const prototypeFamily = (name: string): PrototypeFamily => {
  const letter = name[0];
  if (letter === 'E' || letter === 'A' || letter === 'B' || letter === 'O') return letter;
  throw new Error(`Unknown building prototype: ${name}`);
};

const profiles = {
  E: { door:.58, window:.21, sill:.81, rail:1.75, stone:'#d1bea5' },
  A: { door:.54, window:.25, sill:.96, rail:1.95, stone:'#dfd1bb' },
  B: { door:.50, window:.23, sill:.90, rail:1.65, stone:'#cab199' },
  O: { door:.56, window:.19, sill:1.03, rail:2.05, stone:'#c8ae8a' },
} as const;

/** Visible openings in the existing glazing plane. The opaque shell and its ray geometry don't move. */
export function balconyBays(family: PrototypeFamily, s: BuildingVolume) {
  const span = (s.v1-s.v0)*.8, count = Math.ceil(span/15), width = span/count;
  const start = (s.v0+s.v1-span)/2, profile = profiles[family];
  return Array.from({ length:count }, (_, i) => {
    const lo = start+i*width, hi = lo+width;
    const bedroomFirst = count > 1 ? i === 0 : s.v0+s.v1 < 0;
    const doorW = width*profile.door, bedW = width*profile.window, margin = width*.025;
    return { lo, hi, doorW, bedW, doorV:bedroomFirst ? hi-margin-doorW/2 : lo+margin+doorW/2,
      bedV:bedroomFirst ? lo+margin+bedW/2 : hi-margin-bedW/2 };
  });
}

export function bayFinishes(family: PrototypeFamily, s: BuildingVolume): Detail[] {
  const p = profiles[family], face = s.u0-.15, bottom = s.y0+.28;
  const head = bottom+(s.y1!-s.y0)*.74, y = (bottom+head)/2;
  const windowSill = s.y0+p.sill, windowHead = head-.22, metal = '#626764';
  const out: Detail[] = [];
  for (const {lo,hi,doorW,bedW,doorV,bedV} of balconyBays(family,s)) {
    // Reveal depth comes from masonry in front of the backing pane, not a hole cut into a dwelling.
    const openings = [[doorV-doorW/2,doorV+doorW/2],[bedV-bedW/2,bedV+bedW/2]].sort((a,b) => a[0]-b[0]);
    for (const [left,right] of [[lo,openings[0][0]],[openings[0][1],openings[1][0]],[openings[1][1],hi]]) {
      out.push([face,y,(left+right)/2,.23,head-bottom,right-left,p.stone]);
    }
    out.push([face,(windowSill+bottom)/2,bedV,.23,windowSill-bottom,bedW,p.stone],
      [face,(windowHead+head)/2,bedV,.23,head-windowHead,bedW,p.stone],
      [face-.025,windowSill-.035,bedV,.33,.07,bedW+.10,p.stone]);
    for (const v of [doorV-doorW/2,doorV,doorV+doorW/2]) out.push([face+.04,y,v,.095,head-bottom,.065,metal]);
    // Illustrative sliding-door track in the existing opening, not another structural occluder.
    out.push([face-.025,bottom+.014,doorV,.11,.028,doorW,metal]);
    const hand = bedV > doorV ? 1 : -1;
    for (const f of [.12,.24,.36]) out.push([face-.025,(windowSill+windowHead)/2,bedV+hand*f*bedW,
      .19,windowHead-windowSill,.075,metal]);
  }
  if (s.balcony_u0 !== undefined) {
    const du = s.u0-s.balcony_u0, dv = s.v1-s.v0, n = Math.ceil(dv/p.rail);
    for (let i=0; i<=n; i++) {
      const z=s.v0+.10+(dv-.20)*i/n;
      out.push([s.balcony_u0+.12,s.y0+.68,z,.075,.80,.055,metal]);
      if(i===0||i===n)out.push([s.balcony_u0+.12,s.y0+.29,z,.13,.025,.11,metal]);
    }
    const coping = du*(family === 'E' ? .74 : family === 'A' ? .55 : .40);
    for (const v of [s.v0+.1,s.v1-.1]) out.push([s.balcony_u0+coping/2,s.y0+1.13,v,coping,.06,.24,p.stone]);
  }
  return out;
}

export function commonAreaFinishes(family: PrototypeFamily, v: BuildingVolume, building: Building1961): Detail[] {
  const mid = (v.v0+v.v1)/2;
  if (v.kind === 'vault_roof') return [v.u0,v.u1].map(u => [u,v.y0-.075,mid,.13,.15,v.v1-v.v0,'#a69b84']);
  if (family === 'A' && v.kind === 'core') {
    const slots: Detail[] = [];
    for (let sill=v.y0+.70; sill+1.55<v.y1!; sill+=3.2) {
      if (sill < building.street_asl_m) continue;
      slots.push([v.u1+.035,sill+.775,mid,.07,1.55,.65,'#53666a'],
        [v.u1+.075,sill-.03,mid,.18,.06,.78,'#b8ab93']);
    }
    return slots;
  }
  if ((family === 'B' || family === 'E') && v.garage) {
    const east = v.garage_side === 'east', sign = east ? 1 : -1, face = east ? 'u1' : 'u0', u = v[face];
    const neighbor = building.volumes.find(b => b !== v && b.kind === 'parking' && Math.abs(b[face]-u)<.04 &&
      b.y0 <= v.y0+.04 && b.y1! >= v.y0+2.32 && b.v1-b.v0 >= 1.85 && (b.v1 === v.v0 || b.v0 === v.v1));
    if (neighbor) {
      const axis = neighbor.v1 === v.v0 ? v.v0-.96 : v.v1+.96;
      return [[u+sign*.035,v.y0+1.05,axis,.07,2.1,.95,'#4e6467'],
        [u+sign*.49,v.y0+2.25,axis,1.14,.14,1.72,'#b5a68e']];
    }
    // At a projecting portico, put the pedestrian panel on its return rather
    // than painting a second door across the vehicle opening.
    const axis = u-sign*.80, side = v.v0;
    return [[axis,v.y0+1.05,side-.035,.94,2.10,.07,'#4e6467'],
      [axis,v.y0+2.25,side-.43,1.5,.14,.98,'#b5a68e']];
  }
  return [];
}

/** Split only the back of the affected Plot 1 slab, retaining the single apartment slot. */
export function boxParts(box: BuildingBounds, cut?: BuildingBounds): BuildingBounds[] {
  if (!cut || box.u0 >= cut.u1 || box.u1 <= cut.u0 || box.y0 >= cut.y1 || box.y1 <= cut.y0 ||
      box.v0 >= cut.v1 || box.v1 <= cut.v0) return [box];
  const part = { ...box }, result: BuildingBounds[] = [];
  for (const [lo, hi] of [['y0', 'y1'], ['u0', 'u1'], ['v0', 'v1']] as const) {
    if (part[lo] < cut[lo]) { result.push({ ...part, [hi]: cut[lo] }); part[lo] = cut[lo]; }
    if (part[hi] > cut[hi]) { result.push({ ...part, [lo]: cut[hi] }); part[hi] = cut[hi]; }
  }
  return result;
}

/** Illustrative finish families, not as-built elevations. The existing glass and balcony boxes stay put. */
export function facadeDetails(family: PrototypeFamily, s: BuildingVolume): Detail[] {
  const y1 = s.y1!, dy = y1-s.y0, dv = s.v1-s.v0, du = s.u1-s.u0;
  const vc = (s.v0+s.v1)/2, u = s.u0-.12, y = (y1+s.y0)/2;
  const wing = vc > 0 ? 1 : -1;
  const back = (fraction: number, height: number, offset = 0): Detail[] =>
    (s.floor ?? 1) < 3 || s.garage_recess ? [] :
      [[s.u1+.035,s.y0+dy*.61,vc+wing*offset*dv,.07,height,dv*fraction,'#485d62']];
  switch (family) {
    case 'E': // Two limestone bookends and a deep central bronze mullion on the full-floor villas.
      return [[u, y, s.v0+.38, .23, dy-.30, .65, '#bda88b'],
        [u, y, s.v1-.38, .23, dy-.30, .65, '#bda88b'], [u, y, vc, .23, dy-.56, .19, '#866d50'],
        ...back(.32,.85)];
    case 'A': // Horizontal cream brise-soleil, with a returned end at the exposed wing wall.
      return [[u-.1, y1-.40, vc, .52, .16, dv*.91, '#d6c6ab'],
        [s.u0+du*.21, y1-.40, vc > 0 ? s.v1 : s.v0, du*.42, .16, .37, '#d6c6ab'], ...back(.12,1.58,-.18)];
    case 'B': { // Paired terracotta fins at one end of the recessed west loggia.
      const end = vc > 0 ? s.v1 : s.v0, inward = vc > 0 ? -1 : 1;
      return [...[.18, .24, .30].map((f): Detail => [u-.09, y, end+inward*f*dv, .48, dy-.42, .13, '#ae8064']),
        ...back(.25,1.29,.17)];
    }
    case 'O': // Continuous warm eyebrow and a dark, vertically divided corner screen.
      return [[u, y1-.23, vc, .42, .20, dv-.20, '#bea983'],
        ...[-.37, -.32].map((f): Detail => [u, y, vc+dv*f, .28, dy-.54, .12, '#746d5c']), ...back(.54,.65)];
  }
}

/** Plant only the open garden-terrace returns above the actual podium. Most of the
 * source green-roof rectangle is underneath apartments; painting it wholesale
 * would put substrate through the ground-floor interiors (especially the SI center unit). */
export function greenRoofDetails(roof: BuildingVolume, slabs: BuildingVolume[]): Detail[] {
  const out: Detail[] = [];
  let exposed = [{ ...roof, y1: roof.y1! }];
  for (const s of slabs) {
    if ((s.kind !== 'unit_slab' && s.kind !== 'core') || s.y0 >= roof.y1! || s.y1! <= roof.y0) continue;
    const cover = { ...s, u0: s.balcony_u0 ?? s.u0, y0: roof.y0, y1: roof.y1! };
    exposed = exposed.flatMap(p => boxParts(p, cover).map(part => ({ ...p, ...part })));
  }
  for (const p of exposed) {
    const du = p.u1-p.u0, dv = p.v1-p.v0, u = (p.u0+p.u1)/2, v = (p.v0+p.v1)/2;
    if (Math.min(du, dv) < .24) continue;
    out.push([u,(roof.y0+roof.y1!)/2,v,du,roof.y1!-roof.y0,dv,'#73804f'],
      [u,roof.y1!+.07,v, du-.16,.14,dv-.16,'#647949']);
    for (const edge of [p.v0+.045,p.v1-.045]) out.push([u,roof.y1!+.09,edge,du,.18,.09,'#c7b9a2']);
    for (const edge of [p.u0+.045,p.u1-.045]) out.push([edge,roof.y1!+.09,v,.09,.18,dv-.18,'#c7b9a2']);
    if (du > 1 && dv > 1) out.push([u,roof.y1!+.075,v,du-.18,.16,.08,'#a8987e']);
  }
  for (const s of slabs) {
    if (s.kind !== 'unit_slab' || s.floor !== 1 || s.balcony_u0 === undefined) continue;
    const u0 = Math.max(roof.u0, s.balcony_u0), u1 = Math.min(roof.u1, s.u0-.12);
    const a = Math.max(roof.v0, s.v0+.22), b = Math.min(roof.v1, s.v1-.22);
    const width = Math.min(3.2, (b-a)*.24);
    if (u1-u0 < .25 || width < .5) continue;
    for (const center of [a+width/2, b-width/2]) {
      const u = (u0+u1)/2, h = roof.y1!-roof.y0;
      out.push([u, roof.y0+h/2, center, u1-u0, h, width, '#928a73'],
        [u, roof.y1!+.06, center, (u1-u0)*.91, .12, width-.12, '#768451'],
        [u, roof.y1!+.16, center+width*.16, (u1-u0)*.70, .12, width*.44, '#536d46']);
      for (const edge of [center-width/2+.045,center+width/2-.045,center])
        out.push([u,roof.y1!+.085,edge,u1-u0,.17,.09,'#bdaa91']);
    }
  }
  return out;
}

/** Keep one indexed apron batch; report each building's exclusive end triangle for picking. */
export function garageAprons(buildings: Building1961[], onBuildingFaces?: (building: Building1961, endFace: number) => void) {
  const position: number[] = [], color: number[] = [], indices: number[] = [];
  const paving = new THREE.Color('#a9a49a'), ashlar = new THREE.Color('#c6b59b'), fill = new THREE.Color('#a69883');
  for (const b of buildings) {
    const ca = Math.cos(b.angle_rad), sa = Math.sin(b.angle_rad), [cx, cn] = b.center_local;
    const xyz = (u: number, y: number, v: number) => [cx+u*ca-v*sa, y, -cn-u*sa-v*ca];
    for (const bay of b.volumes) {
      const g = bay.garage;
      if (!g) continue;
      const east = bay.garage_side === 'east', last = g.stations.length-1;
      const quad = (a: number[], b: number[], c: number[], d: number[], tone: THREE.Color) => {
        const i = position.length/3;
        for (const p of [a,b,c,d]) { position.push(...p); color.push(tone.r, tone.g, tone.b); }
        if (east) indices.push(i,i+1,i+2,i,i+2,i+3);
        else indices.push(i,i+2,i+1,i,i+3,i+2);
      };
      const point = (r: number, j: number, y: number, dv = 0) => {
        const [u0,v0,u1,v1] = g.edges_uv[r];
        const across = j/4+dv/Math.hypot(u1-u0,v1-v0);
        return xyz(THREE.MathUtils.lerp(u0,u1,across),y,THREE.MathUtils.lerp(v0,v1,across));
      };
      const at = (r: number, j: number) => point(r, j, g.stations[r][j]);
      for (let r = 0; r < last; r++) {
        for (let j = 0; j < 4; j++) quad(at(r,j),at(r+1,j),at(r+1,j+1),at(r,j+1),
          g.role === 'threshold_transition_only' ? ashlar : paving);
        for (const j of [0,4]) {
          const outward = j === 0 ? -.22 : .22;
          const section = (i: number) => {
            const surface = g.stations[i][j], toe = g.stations[i][j === 0 ? 5 : 6];
            const cap = surface+.06+.52*(1-i/last);
            return [point(i,j,surface),point(i,j,cap),point(i,j,cap,outward),point(i,j,toe,outward),point(i,j,toe)];
          };
          const a = section(r), b = section(r+1);
          const wall = (p: number[], q: number[], s: number[], t: number[]) =>
            j === 0 ? quad(p,q,s,t,ashlar) : quad(t,s,q,p,ashlar);
          for (let k = 0; k < 3; k++) wall(a[k+1],b[k+1],b[k],a[k]);
          if (r === last-1) wall(b[4],b[1],b[2],b[3]);
        }
      }
      // The final paving row meets grade; its skirt terminates beneath it.
      for (let j = 0; j < 4; j++) {
        const toe = (i: number) => point(last,i,THREE.MathUtils.lerp(g.stations[last][5],g.stations[last][6],i/4));
        quad(toe(j),toe(j+1),at(last,j+1),at(last,j),fill);
      }
    }
    onBuildingFaces?.(b, indices.length / 3);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(position,3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(color,3));
  geom.setIndex(indices); geom.computeVertexNormals(); geom.computeBoundingSphere();
  return geom;
}
