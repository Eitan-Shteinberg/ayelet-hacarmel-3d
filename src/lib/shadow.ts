import { Box3, Vector3 } from 'three';
import type { Plot1961, SceneMetadata } from '../types';

type Anchor = {x:number; z:number; floor:number; top:number};
/** Keep the same texel grid while hovering, including on the boundary of two anchor cells. */
export function flightShadowAnchor(old:Anchor|null, position:readonly number[], agl:number): Anchor {
  const [x,y,z]=position, ground=y-agl;
  const snap=(n:number,step:number)=>Math.round(n/step)*step;
  if(old && Math.abs(old.x-x)<=24 && Math.abs(old.z-z)<=24 &&
    Math.abs(old.floor-ground)<=12 && Math.abs(old.top-y)<=12) return old;
  return {x:snap(x,32),z:snap(z,32),floor:snap(ground,16),top:snap(y,16)};
}

export function fitFlightShadow(at:Anchor,direction:[number,number,number],resolution:number,
  crest: Pick<SceneMetadata['terrain']['carmel_crest'],'bounds_local'|'peak_m'>) {
  const points=[at.x-128,at.x+128].flatMap(x=>[at.z-128,at.z+128].flatMap(z=>
    [at.floor-32,at.top+48].map(y=>new Vector3(x,y,z))));
  return fitSunShadow(points,direction,resolution,crest);
}

/** Bounds include the full rotated decks and roof crests, not just plot centroids. */
export function shadowReceivers(plots: Plot1961[]): Vector3[] {
  const points: Vector3[] = [];
  for (const plot of plots) {
    for (const b of plot.buildings) {
      const { center_local: [x, n], angle_rad: a } = b;
      const local = new Box3();
      for (const v of b.volumes) {
        local.expandByPoint(new Vector3(v.balcony_u0 ?? v.u0, v.y0, v.v0));
        local.expandByPoint(new Vector3(v.u1, v.y1 ?? v.y0 + (v.arch_h ?? 0), v.v1));
      }
      for (const u of [local.min.x, local.max.x]) for (const v of [local.min.z, local.max.z]) {
        for (const y of [local.min.y, Math.max(local.max.y, b.roof_peak_asl_m)]) {
          points.push(new Vector3(x + u*Math.cos(a) - v*Math.sin(a), y, -n - u*Math.sin(a) - v*Math.cos(a)));
        }
      }
    }
  }
  return points;
}

export function fitSunShadow(points: Vector3[], direction: [number, number, number], resolution: number,
  crest?: Pick<SceneMetadata['terrain']['carmel_crest'], 'bounds_local' | 'peak_m'>) {
  if (!points.length) throw new Error('Cannot fit sunlight to empty project geometry');
  const sun = new Vector3(...direction).normalize();
  const right = new Vector3().crossVectors(new Vector3(0, 1, 0), sun).normalize();
  const up = new Vector3().crossVectors(sun, right);
  const bounds = new Box3().setFromPoints(points.map(p => new Vector3(p.dot(right), p.dot(up), p.dot(sun))));
  const mid = bounds.getCenter(new Vector3()), size = bounds.getSize(new Vector3());
  const width = size.x + 36, height = size.y + 36;
  const snap = (value: number, step: number) => Math.round(value/step)*step;
  const target = right.multiplyScalar(snap(mid.x, width/resolution))
    .addScaledVector(up, snap(mid.y, height/resolution)).addScaledVector(sun, mid.z);
  // Extend the front plane towards the Carmel in low morning sun only. Keep the
  // downstream plane, XY fit and snapping unchanged so roof detail stays crisp.
  const ramp = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x*x*(3-2*x); };
  const altitude = Math.asin(sun.y) * 180/Math.PI;
  // Plot-center skylines on the study dates reach ~25°. Keep full reach
  // through that crossing, then ease back to the ordinary midday fit.
  const carmel = sun.y > 0 ? ramp((36-altitude)/8)*ramp(sun.x/0.4) : 0;
  let casterReach = 1000;
  if (crest && carmel > 0) {
    const [w,s,e,n] = crest.bounds_local;
    const front = (sun.x > 0 ? e : w)*sun.x + (sun.z > 0 ? -s : -n)*sun.z + crest.peak_m*sun.y;
    // At higher sun angles a 542 m ridge cannot shadow a low receiver from 7 km.
    const byHeight = (crest.peak_m-Math.min(...points.map(p => p.y)))/sun.y;
    casterReach = Math.max(casterReach, Math.min(byHeight, front-bounds.max.z) + 2);
  }
  const upstream = 220 + (casterReach-220)*carmel;
  const near = 1, far = size.z + upstream + near + 30;
  const eye = target.clone().addScaledVector(sun, size.z/2 + upstream + near);
  const texel = Math.max(width, height)/resolution;
  return { target, eye, width, height, upstream, near, far,
    normalBias: Math.max(0.012, Math.min(0.065, texel*0.25)),
    bias: -Math.max(0.0015, texel*0.035)/(far-near) };
}
