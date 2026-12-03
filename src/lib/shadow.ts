import { Box3, Vector3 } from 'three';
import type { Plot1961 } from '../types';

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

export function fitSunShadow(points: Vector3[], direction: [number, number, number], resolution: number) {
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
  // Keep upstream context casters in depth without diluting the XY texel density.
  const eye = target.clone().addScaledVector(sun, size.z/2 + 220);
  const texel = Math.max(width, height)/resolution;
  return { target, eye, width, height, near: 1, far: size.z+250,
    normalBias: Math.max(0.012, Math.min(0.065, texel*0.25)),
    bias: -Math.max(0.0015, texel*0.035)/(size.z+249) };
}
