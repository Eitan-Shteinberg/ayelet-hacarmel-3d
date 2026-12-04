import { Quaternion, Vector3, type Camera } from 'three';
import type { OrbitControls } from 'three-stdlib';

interface BalconyLook { rotation: Quaternion; up: Vector3; distance: number }
export const BALCONY_ORBIT = { minDistance: .2, maxDistance: .65, minPolarAngle: .28*Math.PI, maxPolarAngle: .72*Math.PI };

/** Take a new basis only after actual user motion;
 * deriving the next pivot from the previous eye/target difference accumulates roundoff. */
export function readBalconyLook(camera: Camera, ctrl: OrbitControls, previous?: BalconyLook): BalconyLook {
  const q = camera.quaternion;
  const distance = Math.min(BALCONY_ORBIT.maxDistance, Math.max(BALCONY_ORBIT.minDistance, camera.position.distanceTo(ctrl.target)));
  const sign = previous && q.dot(previous.rotation) < 0 ? -1 : 1;
  let look = previous;
  if (!look || Math.hypot(q.x-sign*look.rotation.x, q.y-sign*look.rotation.y,
    q.z-sign*look.rotation.z, q.w-sign*look.rotation.w) > 1e-11 || Math.abs(look.distance-distance) > 1e-11) {
    const up = camera.up.clone();
    const right = new Vector3(1,0,0).applyQuaternion(q);
    const screenUp = new Vector3(0,1,0).applyQuaternion(q);
    const polar = up.angleTo(new Vector3(0,0,1).applyQuaternion(q));
    // lookAt (inside OrbitControls.update) otherwise levels a rolled camera or
    // clamps a steep view on the very next frame. Keep the usual orbit axis when possible.
    if (Math.abs(right.dot(up)) > 1e-12 || up.dot(screenUp) <= 0 ||
        polar < BALCONY_ORBIT.minPolarAngle || polar > BALCONY_ORBIT.maxPolarAngle) up.copy(screenUp);
    look = { rotation: q.clone(), up, distance };
  }
  return look;
}

export function flushOrbitDamping(ctrl: OrbitControls) {
  const damping = ctrl.enableDamping;
  ctrl.enableDamping = false;
  ctrl.update();
  ctrl.enableDamping = damping;
}

export function moveBalconyEye(camera: Camera, ctrl: OrbitControls, eye: [number, number, number], look: BalconyLook) {
  // A tap during inertial drag freezes the *displayed* view, not its future endpoint.
  flushOrbitDamping(ctrl);
  camera.position.fromArray(eye);
  camera.up.copy(look.up);
  camera.quaternion.copy(look.rotation);
  ctrl.target.set(0, 0, -look.distance).applyQuaternion(look.rotation).add(camera.position);
  camera.updateMatrixWorld();
}
