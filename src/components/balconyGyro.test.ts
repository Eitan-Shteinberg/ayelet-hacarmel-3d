import { act, createElement as h, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three-stdlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BalconyGyroButton } from './BalconyGyroButton';
import { stopBalconyGyro, useBalconyGyroStatus, type BalconyGyroLook } from '../lib/balconyGyro';
import { useDeviceOrientation } from '../scene/useDeviceOrientation';

let root: Root, host: HTMLElement, camera: PerspectiveCamera, orbit: OrbitControls, look: BalconyGyroLook;
let screenOrientation: EventTarget & { angle: number }, previous: PropertyDescriptor | undefined;
const permission = vi.fn<() => Promise<PermissionState>>();
function Rig() {
  look = useDeviceOrientation(useRef(orbit),true,'balcony_west',1);
  return h(BalconyGyroButton,{lang:'en'});
}
const mount = () => act(() => root.render(h(Rig)));
const click = () => act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
function sample(alpha: number | null, beta: number | null, gamma: number | null) {
  act(() => { window.dispatchEvent(Object.assign(new Event('deviceorientation'),{ alpha,beta,gamma })); });
}
function tick(n = 1) {
  for (let i = 0; i < n; i++) { look.update(camera, orbit.target, 1/60); camera.lookAt(orbit.target); }
}
const gaze = () => camera.getWorldDirection(new Vector3());
const status = () => useBalconyGyroStatus.getState().status;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true); vi.useFakeTimers();
  permission.mockReset().mockResolvedValue('granted');
  vi.stubGlobal('DeviceOrientationEvent',class { static requestPermission = permission; });
  previous = Object.getOwnPropertyDescriptor(window.screen,'orientation');
  screenOrientation = Object.assign(new EventTarget(),{angle:0});
  Object.defineProperty(window.screen,'orientation',{ value:screenOrientation,configurable:true });
  camera = new PerspectiveCamera(); camera.position.set(30,130,-15);
  orbit = new OrbitControls(camera); orbit.target.copy(camera.position).add(new Vector3(0,0,-.45)); camera.lookAt(orbit.target);
  host=document.body.appendChild(document.createElement('div')); root=createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); stopBalconyGyro(); orbit.dispose(); host.remove();
  if (previous) Object.defineProperty(window.screen,'orientation',previous); else Reflect.deleteProperty(window.screen,'orientation');
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

it('starts only on click, calibrates without jumping, smooths portrait/landscape yaw around a fixed eye, and yields to a manual orbit', async () => {
  const add = vi.spyOn(window,'addEventListener'), remove = vi.spyOn(window,'removeEventListener');
  mount(); expect(permission).not.toHaveBeenCalled(); expect(add.mock.calls.some(([type]) => type === 'deviceorientation')).toBe(false);
  const eye = camera.position.clone(), original = gaze();
  await click(); expect(permission).toHaveBeenCalledOnce(); expect(status()).toBe('waiting');
  sample(null,0,0); expect(status()).toBe('waiting');
  sample(130,90,0); tick(); expect(status()).toBe('on'); expect(gaze().distanceTo(original)).toBeLessThan(1e-12);
  sample(160,90,0); tick(); const eased = original.angleTo(gaze());
  expect(eased).toBeGreaterThan(.02); expect(eased).toBeLessThan(.15);
  tick(90); expect(original.angleTo(gaze())).toBeCloseTo(Math.PI/6,4);
  const beforeRotate = gaze(); screenOrientation.angle = 90; screenOrientation.dispatchEvent(new Event('change'));
  sample(20,0,-90); tick(); expect(gaze().distanceTo(beforeRotate)).toBeLessThan(1e-12);
  sample(40,0,-90); tick(90);
  // Landscape screen correction maps a physical turn to pan, not pitch.
  expect(gaze().y).toBeCloseTo(beforeRotate.y,6); expect(gaze().angleTo(beforeRotate)).toBeCloseTo(Math.PI/9,4);
  expect(camera.position.equals(eye)).toBe(true); expect(camera.position.distanceTo(orbit.target)).toBeCloseTo(.45,10);
  act(() => orbit.dispatchEvent({type:'start'})); expect(status()).toBe('off');
  expect(remove.mock.calls.some(([type]) => type === 'deviceorientation')).toBe(true);
  orbit.target.copy(camera.position).add(new Vector3(.4,.1,0)); camera.lookAt(orbit.target);
  const manual = gaze(); sample(70,45,30); tick(8); expect(gaze().distanceTo(manual)).toBeLessThan(1e-12);
});

it('shows denial and missing samples distinctly and cancels a pending permission request on exit', async () => {
  mount(); permission.mockResolvedValueOnce('denied');
  await click(); expect(status()).toBe('denied'); expect(host.textContent).toContain('permission denied');
  await click(); sample(null,null,null); act(() => vi.advanceTimersByTime(4001));
  expect(status()).toBe('unavailable'); expect(host.textContent).toContain('sensor unavailable');
  let grant!: (p:PermissionState)=>void;
  permission.mockReturnValueOnce(new Promise(resolve => { grant=resolve; }));
  await click(); expect(status()).toBe('requesting');
  act(() => root.render(null)); await act(async () => { grant('granted'); }); sample(0,90,0);
  expect(status()).toBe('off'); mount(); expect(permission).toHaveBeenCalledTimes(3);
});

it.each([[0,90,0],[90,0,-90],[-90,0,90],[270,0,90],[180,-90,0]])(
  'calibrates landscape/portrait screen %i° from the current gaze and recalibrates after manual takeover',async(angle,beta,gamma)=>{
    screenOrientation.angle=angle; mount();
    const eye=camera.position.clone(),start=gaze();
    await click();sample(130,beta,gamma);tick();expect(gaze().distanceTo(start)).toBeLessThan(1e-10);
    sample(160,beta,gamma);tick(120);
    expect(gaze().y).toBeCloseTo(start.y,6);expect(gaze().angleTo(start)).toBeCloseTo(Math.PI/6,4);
    act(()=>orbit.dispatchEvent({type:'start'}));
    orbit.target.copy(eye).add(new Vector3(.3,.1,.2)); camera.lookAt(orbit.target);
    const manual=gaze(),radius=eye.distanceTo(orbit.target);
    await click();sample(73,beta,gamma);tick(3);
    expect(gaze().distanceTo(manual)).toBeLessThan(1e-10);expect(camera.position.equals(eye)).toBe(true);
    expect(eye.distanceTo(orbit.target)).toBeCloseTo(radius,10);
  });

it('does not request or subscribe for reduced motion or unsupported APIs; live reduced motion stops active input', async () => {
  const reduced = Object.assign(new EventTarget(),{matches:true});
  vi.stubGlobal('matchMedia',() => reduced); mount(); await click();
  expect(permission).not.toHaveBeenCalled(); expect(host.textContent).toContain('reduced motion');
  act(() => { reduced.matches=false; reduced.dispatchEvent(new Event('change')); });
  await click(); sample(0,90,0); expect(status()).toBe('on');
  act(() => { reduced.matches=true; reduced.dispatchEvent(new Event('change')); }); expect(status()).toBe('off');
  vi.stubGlobal('DeviceOrientationEvent',undefined);
  act(() => { reduced.matches=false; reduced.dispatchEvent(new Event('change')); }); await click();
  expect(permission).toHaveBeenCalledOnce(); expect(host.textContent).toContain('sensor unavailable');
});
