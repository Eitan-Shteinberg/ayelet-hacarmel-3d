import { Mesh, Raycaster, Vector2, Vector3, type Intersection, type Object3D, type PerspectiveCamera } from 'three';
import type { FlightBuilding, FlightOwner } from '../lib/flightIdentification';

function visibleMeshes(root: Object3D, scene: Object3D): Mesh[] {
  let node: Object3D | null = root;
  for (; node && node !== scene; node = node.parent) if (!node.visible) return [];
  if (!node || !scene.visible) return [];
  const meshes: Mesh[] = [];
  root.updateWorldMatrix(true,true);
  root.traverseVisible(obj => { if (obj instanceof Mesh) meshes.push(obj); });
  return meshes;
}
function rendered(hit: Intersection) {
  const mesh = hit.object as Mesh, material = Array.isArray(mesh.material) ? mesh.material[hit.face?.materialIndex ?? 0] : mesh.material;
  if (!material?.visible || (material.transparent && material.opacity === 0)) return false;
  const planes = material.clippingPlanes;
  return !planes?.length || !(material.clipIntersection
    ? planes.every(p => p.distanceToPoint(hit.point) < 0) : planes.some(p => p.distanceToPoint(hit.point) < 0));
}

/** One deliberate tap, in CSS pixels. No cached world hit, tracking ray or position leaves this function. */
export function pickVisibleFlightBuilding(camera: PerspectiveCamera, scene: Object3D, roots: ReadonlyMap<string,Object3D>,
  craft: Object3D, rect: Pick<DOMRect,'left'|'top'|'width'|'height'>, x: number, y: number): FlightBuilding | null {
  if (![x,y,rect.left,rect.top,rect.width,rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return null;
  const u = (x-rect.left)/rect.width, v = (y-rect.top)/rect.height;
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
  const ray = new Raycaster();
  ray.layers.mask = camera.layers.mask;
  ray.setFromCamera(new Vector2(2*u-1,1-2*v),camera);
  const forward = ray.ray.direction.dot(camera.getWorldDirection(new Vector3()));
  ray.near = camera.near/forward; ray.far = camera.far/forward;
  const projects = new Set([roots.get('project-1960'),roots.get('project-1961')].filter((r): r is Object3D => !!r));
  const first = ray.intersectObjects([...projects].flatMap(root => visibleMeshes(root,scene)),false).find(rendered);
  if (!first) return null;
  const source: FlightOwner | undefined = first.object.userData.flightBuildingOwner;
  const owner = typeof source === 'function' ? source({instanceId:first.instanceId,faceIndex:first.faceIndex}) : source;
  if (!owner?.plot || !owner.building) return null;
  // Only test foreground geometry up to the nearest actual project surface.
  ray.far = first.distance;
  const blockers = new Set([...roots.values(),craft]);
  for (const name of ['carmel-trees','mediterranean-sea']) {
    const obj = scene.getObjectByName(name); if (obj) blockers.add(obj);
  }
  for (const root of blockers) if (!projects.has(root) && ray.intersectObjects(visibleMeshes(root,scene),false).some(rendered)) return null;
  return {plot:owner.plot,building:owner.building};
}
