import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, forwardRef, useImperativeHandle, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { OrbitControls } from 'three-stdlib';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ALTITUDE_SPEED_MPS, TerrainElevationIndex } from '../lib/terrainCollision';
import { useAppStore } from '../store/useAppStore';
import type { NavigationAction, Project1961Data, SceneMetadata } from '../types';
import { CameraRig } from './CameraRig';

// Use a real camera and OrbitControls; only replace the renderer/frame scheduler.
let frame: (_: unknown, dt: number) => void, camera: PerspectiveCamera, controls: OrbitControls;
const roots = new Map<string, Object3D>();
let published: ReadonlyMap<string, Object3D> = roots;
vi.mock('@react-three/fiber', () => ({
  useThree: () => ({ camera }), useFrame: (cb: typeof frame) => { frame = cb; },
}));
vi.mock('./Occluders', () => ({ useOccluderRoots: () => published }));
vi.mock('@react-three/drei', () => ({
  OrbitControls: forwardRef<OrbitControls, Pick<OrbitControls, 'minPolarAngle' | 'maxPolarAngle' |
    'minDistance' | 'maxDistance' | 'enableDamping' | 'dampingFactor' | 'rotateSpeed'>>((props, ref) => {
    useImperativeHandle(ref, () => controls);
    const { minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed } = props;
    useLayoutEffect(() => {
      Object.assign(controls, { minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed });
    }, [minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed]);
    return null;
  }),
}));

const load = (file: string) => JSON.parse(readFileSync(resolve('public', 'data', file), 'utf8'));
const meta: SceneMetadata = load('scene-metadata.json'), project: Project1961Data = load('project1961-architecture.json');
const fixture: SceneMetadata = { ...meta, terrain: { ...meta.terrain, site_bounds_local: [-15,-15,15,15] },
  camera_presets: { ...meta.camera_presets, overview: { pos: [0,130,0], target: [0,120,-10] } } };
const ground = new PlaneGeometry(30, 30, 10, 10).rotateX(-Math.PI/2);
const position = ground.getAttribute('position');
for (let i = 0; i < position.count; i++) position.setY(i, 100 + position.getX(i));
roots.set('site-proposed', new Mesh(ground));
roots.set('terrain-regional', new Mesh(new PlaneGeometry(1200,1200).rotateX(-Math.PI/2).translate(0,200,0)));
const index = new TerrainElevationIndex(fixture.terrain, 'proposed', roots);
const shipped = new Map<string, Object3D>();
let real: TerrainElevationIndex;
beforeAll(async () => {
  const loader = new GLTFLoader();
  for (const [key,file] of [['site-proposed','site-proposed'],['terrain-regional','regional']]) {
    const bytes = Uint8Array.from(readFileSync(resolve('public','data',`terrain-${file}.glb`)));
    shipped.set(key, (await loader.parseAsync(bytes.buffer,'')).scene);
  }
  real = new TerrainElevationIndex(meta.terrain,'proposed',shipped);
});
function mountShippedTerrain() {
  published = shipped;
  act(() => root.render(createElement(CameraRig, { key: 'ridge', meta, p1961: project })));
}
let host: HTMLElement, root: Root, now: number;
function tick(frames = 1, check?: () => void) {
  act(() => { for (let i = 0; i < frames; i++) {
    now += 1000/60;
    controls.update(); // Drei's priority -1 callback precedes the rig's final guard.
    frame(null, 1/60);
    check?.();
  } });
}
const key = (type: string, code: string, target: EventTarget = window) =>
  act(() => { target.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'KeyR' ? 'ר' : 'כ', bubbles: true })); });

beforeEach(() => {
  now = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  camera = new PerspectiveCamera(46, 1.5, .6, 25000);
  controls = new OrbitControls(camera);
  published = roots;
  useAppStore.setState({ ...useAppStore.getInitialState(), chooserOpen: false, cameraPreset: 'overview' });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(createElement(CameraRig, { meta: fixture, p1961: project })));
});
afterEach(() => {
  act(() => root.unmount());
  controls.dispose(); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('guards the final controls update and every rendered frame of flights, zoom and uphill movement', () => {
  const safe = () => {
    expect(camera.position.y).toBeGreaterThanOrEqual(index.cameraFloor(camera.position, controls.target)-1e-8);
    expect(controls.target.y).toBeGreaterThanOrEqual(index.groundY(controls.target.x, controls.target.z)-1-1e-8);
  };
  const update = controls.update;
  vi.spyOn(controls, 'update').mockImplementationOnce(update).mockImplementationOnce(() => {
    // A downward orbit/zoom can still change the eye *in* update().
    camera.position.set(1, 49, 1); controls.target.set(3, 42, -4);
    return true;
  });
  tick(1, safe);
  act(() => useAppStore.getState().flyToPoint([9, 0, -2]));
  tick(70, safe);
  for (const action of ['zoomIn', 'zoomOut', 'altitudeDown'] as const) {
    act(() => useAppStore.getState().triggerCameraAction(action));
    tick(45, safe);
  }
  key('keydown', 'KeyW'); tick(60, safe); key('keyup', 'KeyW');
});

it('eases a tap, continuously glides on a physical Hebrew-layout key, and stops on release/blur', () => {
  const gaze = controls.target.clone().sub(camera.position), y = camera.position.y;
  key('keydown', 'KeyR'); key('keyup', 'KeyR'); tick();
  expect(camera.position.y).toBeGreaterThan(y);
  expect(camera.position.y).toBeLessThan(y+16);
  tick(90);
  expect(camera.position.y).toBeCloseTo(y+16);
  expect(controls.target.clone().sub(camera.position).distanceTo(gaze)).toBeLessThan(1e-8);
  key('keydown', 'KeyF'); tick(42); key('keyup', 'KeyF');
  const after = camera.position.y;
  expect(after).toBeLessThan(y+16);
  tick(30);
  expect(camera.position.y).toBeCloseTo(after, 8);
  key('keydown', 'KeyR'); tick(30);
  act(() => { window.dispatchEvent(new Event('blur')); });
  const paused = camera.position.y;
  tick(30);
  expect(camera.position.y).toBeCloseTo(paused, 8);
  const input = host.appendChild(document.createElement('input'));
  key('keydown', 'KeyF', input); tick(40); key('keyup', 'KeyF', input);
  expect(camera.position.y).toBeCloseTo(paused, 8);
});

it.each([
  ['forward','z',-1], ['back','z',1], ['left','x',-1], ['right','x',1],
  ['rotateLeft','x',1], ['rotateRight','x',-1], ['altitudeUp','y',1], ['altitudeDown','y',-1],
] as const)('eases a %s tap and glides in the same direction only while held', (action, axis, sign) => {
  const orbit = action.startsWith('rotate');
  const start = () => { camera.position.set(0,500,0); controls.target.set(0,490,-10); controls.update(); };
  for (const hold of [false,true]) {
    start();
    const eye = camera.position.clone(), pivot = controls.target.clone();
    const moved = () => sign*(camera.position[axis]-eye[axis]);
    act(() => hold ? useAppStore.getState().setNavigationHeld(action,true) : useAppStore.getState().triggerCameraAction(action));
    tick(); const first = moved();
    expect(first).toBeGreaterThan(0);
    tick(hold ? 20 : 100);
    expect(moved()).toBeGreaterThan(first * 3);
    if (orbit) {
      expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-8);
      expect(camera.position.distanceTo(pivot)).toBeCloseTo(eye.distanceTo(pivot), 8);
    } else {
      expect(controls.target.clone().sub(pivot).distanceTo(camera.position.clone().sub(eye))).toBeLessThan(1e-8);
    }
    if (hold) act(() => useAppStore.getState().setNavigationHeld(action,false));
    const end = camera.position.clone();
    tick(30);
    expect(camera.position.distanceTo(end)).toBeLessThan(1e-8);
  }
});

it('holds Forward + Down across the shipped site seam into Mount Carmel without clipping a frame', () => {
  mountShippedTerrain();
  camera.position.set(100, real.groundY(100,-110)+5, -110);
  controls.target.set(160,camera.position.y-2,-110); controls.update();
  const held = (action: NavigationAction, value: boolean) => useAppStore.getState().setNavigationHeld(action,value);
  act(() => { held('forward',true); held('altitudeDown',true); });
  let maxGround = 0;
  tick(600, () => {
    expect(camera.position.y).toBeGreaterThanOrEqual(real.cameraFloor(camera.position,controls.target)-1e-8);
    expect(controls.target.y).toBeGreaterThanOrEqual(real.groundY(controls.target.x,controls.target.z)-1-1e-8);
    maxGround = Math.max(maxGround, real.groundY(camera.position.x,camera.position.z));
  });
  expect(camera.position.x).toBeGreaterThan(meta.terrain.site_bounds_local[2]);
  expect(maxGround).toBeGreaterThan(240);
  act(() => { held('forward',false); held('altitudeDown',false); held('altitudeUp',true); });
  camera.position.y = 1399; controls.target.y = 1397; controls.update();
  tick(60, () => expect(camera.position.y).toBeLessThanOrEqual(1400));
  expect(camera.position.y).toBe(1400);
});

it('flies level while its orbit target climbs Mount Carmel 350 m ahead', () => {
  mountShippedTerrain();
  camera.position.set(-215, 180, -110);
  controls.target.set(135, real.groundY(135, -110) - 1, -110);
  controls.update();
  const startPivot = controls.target.y;
  key('keydown', 'KeyW');
  tick(20, () => {
    expect(camera.position.y).toBeCloseTo(180, 9);
    expect(camera.position.y - real.groundY(camera.position.x, camera.position.z)).toBeGreaterThan(100);
    expect(controls.target.y).toBeCloseTo(real.groundY(controls.target.x, controls.target.z) - 1, 8);
  });
  key('keyup', 'KeyW');
  expect(camera.position.x).toBeGreaterThan(-155);
  expect(controls.target.y - startPivot).toBeGreaterThan(25);
});

it.each([
  { place: 'foothill', x: -150, z: -110, px: 200, pz: -110, start: 220, steep: false },
  { place: 'steep ridge', x: 1750, z: -350, px: 1750, pz: -200, start: 240, steep: true },
])('descends below a grounded uphill pivot at the $place and holds its own floor after release', ({ x,z,px,pz,start,steep }) => {
  mountShippedTerrain();
  camera.position.set(x, start, z);
  const pivotFloor = real.groundY(px, pz) - 1;
  controls.target.set(px, pivotFloor, pz);
  controls.update();
  const floor = real.cameraFloor(camera.position, controls.target);
  let expected = start;
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', true));
  tick(240, () => {
    expected = Math.max(floor, expected - ALTITUDE_SPEED_MPS/60);
    expect(camera.position.y).toBeCloseTo(expected, 8);
    expect(camera.position.x).toBeCloseTo(x, 8);
    expect(camera.position.z).toBeCloseTo(z, 8);
    expect(controls.target.y).toBeGreaterThanOrEqual(real.groundY(controls.target.x, controls.target.z)-1-1e-8);
    if (!steep) expect(controls.target.y).toBeCloseTo(pivotFloor, 8);
    const gaze = controls.target.clone().sub(camera.position).normalize();
    expect(Math.asin(gaze.y)).toBeLessThanOrEqual(27*Math.PI/180 + 1e-8);
    expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-8);
    for (const nx of [-1, 1]) for (const ny of [-1, 1]) {
      const corner = new Vector3(nx, ny, -1).unproject(camera);
      expect(corner.y).toBeGreaterThan(real.groundY(corner.x, corner.z));
    }
  });
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', false));
  expect(camera.position.y).toBeCloseTo(floor, 8);
  tick(120, () => expect(camera.position.y).toBeCloseTo(floor, 8));
});

it('settles against the floor without a rebound during a damped mouse orbit to 117 degrees', () => {
  controls.connect(host);
  Object.defineProperty(host, 'clientHeight', { value: 600 });
  host.releasePointerCapture = () => {};
  controls.target.set(250, 199, 0);
  camera.position.set(250, 299, 2);
  controls.update();
  const drag = (target: EventTarget, type: string, y: number) => target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, clientY: y, button: 0 }));
  act(() => {
    drag(host, 'pointerdown', 500);
    drag(document, 'pointermove', 100);
    drag(document, 'pointerup', 100);
  });
  let lastY = 299;
  const floor = 202.2; // The fixture's regional surface is level at 200 m ASL.
  tick(180, () => {
    expect(camera.position.y).toBeGreaterThanOrEqual(floor - 1e-8);
    expect(camera.position.y).toBeLessThanOrEqual(lastY + 1e-8);
    lastY = camera.position.y;
  });
  expect(controls.getPolarAngle() * 180/Math.PI).toBeCloseTo(117, 6);
  expect(camera.position.y).toBeCloseTo(floor, 8);
  const settled = camera.position.clone();
  tick(120, () => expect(camera.position.distanceTo(settled)).toBeLessThan(1e-8));
});

it('shortens the pivot instead of backing the eye away from a bank inside the normal zoom stop', () => {
  camera.position.set(0, 220, 0);
  controls.target.set(25, 199, 0); // 100 m step up across the fixture's site boundary at x=15.
  controls.update();
  const floor = index.cameraFloor(camera.position, controls.target);
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', true));
  tick(180, () => {
    expect(camera.position.x).toBeCloseTo(0, 8);
    expect(camera.position.y).toBeGreaterThanOrEqual(floor-1e-8);
    expect(controls.target.y).toBeGreaterThanOrEqual(index.groundY(controls.target.x, controls.target.z)-1-1e-8);
  });
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', false));
  expect(controls.getDistance()).toBeLessThan(20);
  tick(60, () => expect(camera.position.y).toBeCloseTo(floor, 8));
  key('keydown', 'Minus'); tick(40); key('keyup', 'Minus');
  expect(controls.getDistance()).toBeGreaterThan(20);
  expect(controls.minDistance).toBe(20);
});

it('keeps both balcony aspects on the exact dataset eye even when it is below the free-view floor', () => {
  const plot = project.plots[0], apt = plot.apartments[0];
  const eye = new Vector3(...apt.balcony_world_3js);
  expect(eye.y).toBeLessThan(index.groundY(eye.x, eye.z));
  act(() => useAppStore.getState().selectPlot(plot.plot, apt.id));
  for (const preset of ['balcony_west', 'balcony_east'] as const) {
    act(() => useAppStore.getState().setCameraPreset(preset));
    act(() => useAppStore.getState().triggerCameraAction('altitudeUp'));
    key('keydown', 'KeyR'); tick(35); key('keyup', 'KeyR');
    expect(camera.position.toArray()).toEqual(apt.balcony_world_3js);
  }
});

it('holds a safe loading altitude while switching surfaces, then returns to the user-selected view', () => {
  tick();
  const before = camera.position.clone(), pivot = controls.target.clone();
  act(() => useAppStore.getState().setTerrainMode('existing'));
  tick();
  expect(camera.position.y).toBeGreaterThan(240);
  published = new Map(roots).set('site-existing', roots.get('site-proposed')!);
  act(() => root.render(createElement(CameraRig, { meta: fixture, p1961: project })));
  tick(120);
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-8);
  expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-8);
});
