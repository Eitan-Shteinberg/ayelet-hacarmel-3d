import { Mesh, Raycaster, Vector3, type Intersection, type Object3D, type PerspectiveCamera } from 'three';
import { FAN_DEGREES, nearshoreTarget, type Coast } from './coast';
import { hitHeightSource } from './cityEvidence';
import { futurePlanCrossings } from './futureSightline';
import type { PlanningRecords } from './approvedNearby';
import type { ApartmentSlot, SightlineRay, SightlineResult, TreeTuple } from '../types';

type Point3 = [number, number, number];
export interface RayVisual { points: [Point3, Point3]; water: Point3; clear: boolean }
export interface SightlineAnalysis { rays: RayVisual[]; result: SightlineResult }
type Cells = PlanningRecords['statutory'] | null | undefined;

/** A separate reading of the already measured clear rays, never a second structural baseline. */
export function withFutureSightlineRisk(base: SightlineAnalysis | null, cells: Cells): SightlineAnalysis | null {
  if (!base || cells === undefined) return base;
  const plansByRay = cells && base.rays.map(ray => ray.clear ? futurePlanCrossings(ray.points[0], ray.water, cells) : []);
  const futureRisk = plansByRay && {plansByRay, crossingClearRays:plansByRay.filter(plans => plans.length > 0).length,
    plans:[...new Set(plansByRay.flat())].sort()};
  return { rays:base.rays, result:{...base.result, futureRisk} };
}

// An ellipsoidal mature-crown envelope, not a leaf-opaque structural obstacle.
function crossesCrown(eye: Point3, water: Point3, [x, y, z, radius, height, species]: TreeTuple) {
  const bottom = species === 0 ? .46 : species === 1 ? .10 : species === 2 ? .39 : 0;
  const ry = height * (1-bottom)/2;
  const ox = (eye[0]-x)/radius, oy = (eye[1]-y-height+ry)/ry, oz = (eye[2]-z)/radius;
  const dx = (water[0]-eye[0])/radius, dy = (water[1]-eye[1])/ry, dz = (water[2]-eye[2])/radius;
  const t = Math.max(0, Math.min(1, -(ox*dx + oy*dy + oz*dz)/(dx*dx + dy*dy + dz*dz)));
  return (ox+t*dx)**2 + (oy+t*dy)**2 + (oz+t*dz)**2 <= 1;
}

const view = new Vector3();
export function nearshoreFrameMask(camera: PerspectiveCamera, rays: RayVisual[]) {
  const tanV = Math.tan(camera.getEffectiveFOV()*Math.PI/360);
  const horizontalFov = 2*Math.atan(camera.aspect*tanV);
  const tanH = Math.tan(horizontalFov/2);
  camera.updateWorldMatrix(true, false);
  return rays.reduce((mask, ray, i) => {
    view.fromArray(ray.water).applyMatrix4(camera.matrixWorldInverse);
    const depth = -view.z;
    return depth >= camera.near && depth <= camera.far && Math.abs(view.x) <= depth*tanH && Math.abs(view.y) <= depth*tanV
      ? mask | (1 << i) : mask;
  }, 0);
}

export function analyzeSightline(apt: ApartmentSlot, coast: Coast, roots: ReadonlyMap<string, Object3D>,
  required: string[], centerDeg = 0, trees: TreeTuple[] | null = null, statutoryCells?: Cells): SightlineAnalysis | null {
  if (required.some(key => !roots.has(key))) return null;
  const eye = apt.balcony_world_3js;
  const targets = FAN_DEGREES.map(d => nearshoreTarget(eye[0], eye[2], d, coast, centerDeg));
  const meshes: Mesh[] = [];
  const kinds = new Map<Object3D, SightlineRay['blockerKind']>();
  for (const key of required) {
    const root = roots.get(key)!;
    root.updateWorldMatrix(true, true);
    root.traverseVisible(obj => {
      if (!(obj instanceof Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      if (obj.userData.sightlineOccluder === false) return;
      if (materials.some(m => !m.transparent || m.opacity >= 0.6)) {
        meshes.push(obj);
        kinds.set(obj, key.startsWith('osm-') ? 'city' : key.startsWith('project-') ? 'project' :
          key.startsWith('site-') || key === 'terrain-regional' ? 'terrain' : 'context');
      }
    });
  }
  const origin = new Vector3(...eye);
  const caster = new Raycaster();
  let nearest: Intersection | undefined;
  const rays: RayVisual[] = [];
  const statuses: SightlineRay[] = [];
  for (const target of targets) {
    if (!target) return null;
    const dir = new Vector3(...target.point).sub(origin);
    caster.near = 0.01;
    caster.far = dir.length() - 0.01;
    caster.set(origin, dir.normalize());
    const hit = caster.intersectObjects(meshes, false)[0];
    if (hit && (!nearest || hit.distance < nearest.distance)) nearest = hit;
    const end = hit?.point ?? origin.clone().addScaledVector(dir, 360);
    const blockerKind = hit ? kinds.get(hit.object) ?? null : null;
    const heightSource = hit && blockerKind === 'city' ? hitHeightSource(hit) : null;
    statuses.push({ clear: !hit, bearingDeg: target.bearingDeg, blockerKind, heightSource,
      estimatedHeight: heightSource === 'class_prior' || heightSource === 'glo30_residual' || heightSource === 'si5281_floors'
        || heightSource === 'gba_lod1_ml' || heightSource === 'xplan_statutory_max',
      treeOnClearRay: !hit && !!trees?.some(tree => crossesCrown(eye, target.point, tree)) });
    rays.push({ points: [eye, [end.x, end.y, end.z]], water: target.point, clear: !hit });
  }
  const clearRays = rays.filter(r => r.clear).length;
  return withFutureSightlineRisk({ rays, result: {
    aptId: apt.id, clearRays, totalRays: rays.length, rays: statuses, treesChecked: trees !== null,
    treesInClearRays: statuses.filter(r => r.treeOnClearRay).length,
    verdict: clearRays >= 5 ? 'clear' : clearRays >= 2 ? 'partial' : 'blocked',
    nearestBlockerDistM: nearest ? Math.round(nearest.distance) : null,
    blockerSummary: nearest?.object.name ?? null,
    coastDistanceKm: targets[FAN_DEGREES.indexOf(0)]!.distance / 1000,
  } }, statutoryCells);
}
