import { Mesh, Raycaster, Vector3, type Intersection, type Object3D } from 'three';
import { FAN_DEGREES, nearshoreTarget, type Coast } from './coast';
import type { ApartmentSlot, SightlineResult } from '../types';

type Point3 = [number, number, number];
export interface RayVisual { points: [Point3, Point3]; clear: boolean }

export function analyzeSightline(apt: ApartmentSlot, coast: Coast, roots: ReadonlyMap<string, Object3D>,
  required: string[]): { rays: RayVisual[]; result: SightlineResult } | null {
  if (required.some(key => !roots.has(key))) return null;
  const eye = apt.balcony_world_3js;
  const targets = FAN_DEGREES.map(d => nearshoreTarget(eye[0], eye[2], d, coast));
  const meshes: Mesh[] = [];
  for (const key of required) {
    const root = roots.get(key)!;
    root.updateWorldMatrix(true, true);
    root.traverseVisible(obj => {
      if (!(obj instanceof Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      if (materials.some(m => !m.transparent || m.opacity >= 0.6)) meshes.push(obj);
    });
  }
  const origin = new Vector3(...eye);
  const caster = new Raycaster();
  let nearest: Intersection | undefined;
  const rays: RayVisual[] = [];
  for (const target of targets) {
    if (!target) return null;
    const dir = new Vector3(...target.point).sub(origin);
    caster.near = 0.01;
    caster.far = dir.length() - 0.01;
    caster.set(origin, dir.normalize());
    const hit = caster.intersectObjects(meshes, false)[0];
    if (hit && (!nearest || hit.distance < nearest.distance)) nearest = hit;
    const end = hit?.point ?? origin.clone().addScaledVector(dir, 360);
    rays.push({ points: [eye, [end.x, end.y, end.z]], clear: !hit });
  }
  const clearRays = rays.filter(r => r.clear).length;
  return { rays, result: {
    aptId: apt.id, clearRays, totalRays: rays.length,
    verdict: clearRays >= 5 ? 'clear' : clearRays >= 2 ? 'partial' : 'blocked',
    nearestBlockerDistM: nearest ? Math.round(nearest.distance) : null,
    blockerSummary: nearest?.object.name ?? null,
    coastDistanceKm: targets[FAN_DEGREES.indexOf(0)]!.distance / 1000,
  } };
}
