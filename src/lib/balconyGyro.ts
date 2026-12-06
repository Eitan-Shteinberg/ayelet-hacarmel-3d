import { Euler, MathUtils, Quaternion, Vector3, type Camera } from 'three';
import { create } from 'zustand';
import { prefersReducedMotion } from './devicePreferences';

type Status = 'off' | 'requesting' | 'waiting' | 'on' | 'denied' | 'unavailable';
export const useBalconyGyroStatus = create<{ status: Status }>(() => ({ status: 'off' }));
type OrientationApi = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<PermissionState> };
const api = (): OrientationApi | undefined => typeof window === 'undefined' || window.isSecureContext === false
  ? undefined : window.DeviceOrientationEvent;
export const gyroAvailable = () => Boolean(api());
const setStatus = (status: Status) => useBalconyGyroStatus.setState({ status });

const device = new Quaternion(), euler = new Euler(0, 0, 0, 'YXZ'), correction = new Quaternion();
const backOfPhone = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const screenNormal = new Vector3(0, 0, 1);
let epoch = 0, generation = 0, sampled = false;
let detach: (() => void) | undefined;

function resetBaseline() { generation++; sampled = false; }
export function stopBalconyGyro(status: Status = 'off') {
  epoch++; detach?.(); detach = undefined;
  resetBaseline(); device.identity();
  setStatus(status);
}

// Called synchronously by the toggle's click handler; mounting the HUD never requests permission.
export async function requestBalconyGyro() {
  stopBalconyGyro();
  if (prefersReducedMotion()) return;
  const source = api();
  if (!source) { setStatus('unavailable'); return; }
  const token = epoch;
  setStatus('requesting');
  try {
    const permission = source.requestPermission ? await source.requestPermission() : 'granted';
    if (token !== epoch) return;
    if (permission !== 'granted') { stopBalconyGyro('denied'); return; }
    if (prefersReducedMotion() || document.hidden) { stopBalconyGyro(); return; }
    const screenAngle = () => window.screen.orientation?.angle ?? window.orientation ?? 0;
    let angle = screenAngle();
    setStatus('waiting');
    const timeout = window.setTimeout(() => stopBalconyGyro('unavailable'), 4000);
    const recenter = () => { angle = screenAngle(); resetBaseline(); };
    const hidden = () => { if (document.hidden) stopBalconyGyro(); };
    const sample = ({ alpha, beta, gamma }: DeviceOrientationEvent) => {
      if (alpha === null || beta === null || gamma === null || ![alpha, beta, gamma].every(Number.isFinite)) return;
      if (screenAngle() !== angle) recenter();
      euler.set(MathUtils.degToRad(beta), MathUtils.degToRad(alpha), -MathUtils.degToRad(gamma), 'YXZ');
      device.setFromEuler(euler).multiply(backOfPhone)
        .multiply(correction.setFromAxisAngle(screenNormal, -MathUtils.degToRad(angle)));
      if (!sampled) { sampled = true; window.clearTimeout(timeout); setStatus('on'); }
    };
    window.addEventListener('deviceorientation', sample);
    window.addEventListener('orientationchange', recenter);
    window.screen.orientation?.addEventListener?.('change', recenter);
    document.addEventListener('visibilitychange', hidden);
    detach = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('deviceorientation', sample);
      window.removeEventListener('orientationchange', recenter);
      window.screen.orientation?.removeEventListener?.('change', recenter);
      document.removeEventListener('visibilitychange', hidden);
    };
  } catch {
    if (token === epoch) stopBalconyGyro('denied');
  }
}

/** Relative to the live gaze at calibration. Only the orbit target moves, never the standing eye. */
export class BalconyGyroLook {
  private generation = -1;
  private base = new Quaternion();
  private desired = new Quaternion();
  private smooth = new Quaternion();

  recenter() { this.generation = -1; }
  update(camera: Camera, target: Vector3, dt: number) {
    if (!sampled) return;
    if (this.generation !== generation) {
      this.generation = generation;
      this.base.copy(device).invert().premultiply(camera.quaternion);
      return;
    }
    this.desired.multiplyQuaternions(this.base, device);
    this.smooth.copy(camera.quaternion).slerp(this.desired, 1 - Math.exp(-9 * Math.max(0, Math.min(dt, .1))));
    const radius = target.distanceTo(camera.position);
    target.set(0, 0, -radius).applyQuaternion(this.smooth).add(camera.position);
  }
}
