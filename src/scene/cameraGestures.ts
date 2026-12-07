import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { OrbitControls } from 'three-stdlib';
import { magnifyBalcony } from '../lib/balconyLens';
import { useAppStore } from '../store/useAppStore';

// OrbitControls treats every wheel packet as one full notch, including 1 px
// trackpad packets. Cap both a packet and accumulated momentum between frames.
function wheelImpulse(event: WheelEvent, height: number) {
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
  return Number.isFinite(pixels) ? MathUtils.clamp(pixels * .0014, -.1, .1) : 0;
}

export class CursorDolly {
  private remaining = 0;
  private x = 0;
  private y = 0;
  private ray = new Vector3();
  private gaze = new Vector3();

  clear() { this.remaining = 0; }
  add(impulse: number, x: number, y: number) {
    this.remaining = MathUtils.clamp(this.remaining + impulse, -.26, .26);
    this.x = x; this.y = y;
  }
  step(camera: PerspectiveCamera, ctrl: OrbitControls, dt: number, reduced: boolean) {
    if (!this.remaining) return;
    const step = reduced || Math.abs(this.remaining) < .00005 ? this.remaining :
      MathUtils.clamp(this.remaining * -Math.expm1(-dt * 14), -1.65 * dt, 1.65 * dt);
    this.remaining -= step;
    const old = ctrl.getDistance(), radius = MathUtils.clamp(old * Math.exp(step), ctrl.minDistance, ctrl.maxDistance);
    if (old === radius) { this.clear(); return; }
    // Dolly on the cursor ray, not towards the screen center. Translating the
    // pivot along with the eye retains orientation even near a horizontal gaze.
    camera.getWorldDirection(this.gaze);
    this.ray.set(this.x, this.y, .5).unproject(camera).sub(camera.position).normalize();
    camera.position.addScaledVector(this.ray, old - radius);
    ctrl.target.copy(camera.position).addScaledVector(this.gaze, radius);
  }
}

export function installCameraGestures(ctrl: OrbitControls, wheel: CursorDolly) {
  const el = ctrl.domElement;
  if (!el) return;
  const doc = el.ownerDocument;
  const fingers = new Map<number, {x: number; y: number}>();
  const reset = () => { fingers.clear(); wheel.clear(); };
  function onWheel(e: WheelEvent) {
    if (!ctrl.enabled || e.defaultPrevented) return;
    // Suppress the native per-event dolly; touch and middle-button dolly remain native.
    e.preventDefault(); e.stopImmediatePropagation();
    const rect = el!.getBoundingClientRect(), impulse = wheelImpulse(e, rect.height || 600);
    if (!impulse) return;
    ctrl.dispatchEvent({type:'start',target:ctrl});
    const s = useAppStore.getState();
    if (s.cameraPreset.startsWith('balcony')) s.setBalconyFov(magnifyBalcony(s.balconyFov, Math.exp(-impulse)));
    else wheel.add(impulse, rect.width ? 2*(e.clientX-rect.left)/rect.width - 1 : 0,
      rect.height ? 1 - 2*(e.clientY-rect.top)/rect.height : 0);
    ctrl.dispatchEvent({type:'end',target:ctrl});
  }
  function down(e: PointerEvent) {
    wheel.clear();
    if (ctrl.enabled && e.pointerType === 'touch' && useAppStore.getState().cameraPreset.startsWith('balcony'))
      fingers.set(e.pointerId, {x:e.clientX, y:e.clientY});
  }
  function move(e: PointerEvent) {
    const p = fingers.get(e.pointerId);
    if (!p) return;
    const other = fingers.size === 2 ? [...fingers.values()].find(q => q !== p) : undefined;
    if (other && ctrl.enabled) {
      const old = Math.hypot(p.x-other.x, p.y-other.y), next = Math.hypot(e.clientX-other.x, e.clientY-other.y);
      if (old >= 4 && next >= 4) {
        const s = useAppStore.getState();
        s.setBalconyFov(magnifyBalcony(s.balconyFov, next/old));
      }
    }
    p.x = e.clientX; p.y = e.clientY;
  }
  const up = (e: PointerEvent) => { fingers.delete(e.pointerId); };
  el.addEventListener('wheel', onWheel, {passive:false, capture:true});
  el.addEventListener('pointerdown', down, true);
  doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerup', up, true);
  doc.addEventListener('pointercancel', up, true);
  doc.addEventListener('lostpointercapture', up, true);
  window.addEventListener('blur', reset);
  return () => {
    reset();
    el.removeEventListener('wheel', onWheel, true);
    el.removeEventListener('pointerdown', down, true);
    doc.removeEventListener('pointermove', move, true);
    doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('pointercancel', up, true);
    doc.removeEventListener('lostpointercapture', up, true);
    window.removeEventListener('blur', reset);
  };
}
