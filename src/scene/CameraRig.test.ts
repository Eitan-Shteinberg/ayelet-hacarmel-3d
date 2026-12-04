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
function key(type: string, code: string, target: EventTarget = window, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, { code, key: code === 'KeyR' ? 'ר' : 'כ', bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function expectSafeView(gaze: Vector3) {
  expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
  for (const nx of [-1, 1]) for (const ny of [-1, 1]) {
    const corner = new Vector3(nx, ny, -1).unproject(camera);
    expect(corner.y).toBeGreaterThan(real.groundY(corner.x, corner.z));
  }
}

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

it.each([['Space',' ',1], ['KeyC','ב',-1]] as const)('handles Hebrew-layout %s taps, holds and Shift boost', (code, character, sign) => {
  const press = () => key('keydown', code, window, { key: character });
  const release = () => key('keyup', code, window, { key: character });
  camera.position.set(0,500,0); controls.target.set(0,490,-25); controls.update();
  const gaze = camera.getWorldDirection(new Vector3());
  expect(press().defaultPrevented).toBe(true);
  release(); tick(100);
  expect(camera.position.y).toBeCloseTo(500 + sign*16, 8);
  press(); tick(10);
  expect(camera.position.y).toBeCloseTo(500 + sign*16, 8);
  tick(12);
  const gliding = camera.position.y;
  tick(10);
  expect((camera.position.y-gliding)*sign).toBeCloseTo(8, 8);
  key('keydown','ShiftLeft');
  const boosted = camera.position.y;
  tick(10);
  expect((camera.position.y-boosted)*sign).toBeCloseTo(19.2, 8);
  release(); key('keyup','ShiftLeft');
  const stopped = camera.position.y;
  tick(30);
  expect(camera.position.y).toBeCloseTo(stopped, 8);
  expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
});

it('leaves Space to focused UI controls, including nested controls and dialogs', () => {
  const y = camera.position.y;
  for (const html of ['<button>Choose</button>', '<a href="#">Link</a>', '<div role="switch" tabindex="0"></div>',
    '<div contenteditable="true"><span tabindex="0"></span></div>', '<dialog open><button>OK</button></dialog>']) {
    const ui = host.appendChild(document.createElement('div'));
    ui.innerHTML = html;
    const target = ui.querySelector<HTMLElement>('button,a,[tabindex]')!;
    target.focus();
    expect(key('keydown','Space',target,{key:' '}).defaultPrevented).toBe(false);
    tick(25); key('keyup','Space',target); tick(30);
    expect(camera.position.y).toBeCloseTo(y, 8);
    ui.remove();
  }
});

it('routes Page Up/Down to free altitude or to the selected plot’s floors, including balcony POV', () => {
  const y = camera.position.y;
  for (const code of ['PageUp','PageDown']) {
    expect(key('keydown',code).defaultPrevented).toBe(true); key('keyup',code); tick(100);
    expect(camera.position.y).toBeCloseTo(code === 'PageUp' ? y+16 : y, 7);
  }
  const plot = project.plots[0], ground = plot.apartments[0];
  act(() => useAppStore.getState().selectPlot(plot.plot, ground.id));
  for (const preset of ['overview','balcony_west'] as const) {
    act(() => useAppStore.getState().setCameraPreset(preset)); tick(120);
    if (preset === 'overview') {
      act(() => useAppStore.getState().triggerCameraAction('altitudeUp')); tick(100);
    }
    const before = camera.position.y;
    for (const code of ['PageUp','PageDown']) {
      key('keydown',code); key('keyup',code); tick(120);
      const current = plot.apartments.find(a => a.id === useAppStore.getState().selectedAptId)!;
      expect(current.floor).toBe(code === 'PageUp' ? ground.floor+1 : ground.floor);
      if (preset === 'balcony_west') expect(camera.position.toArray()).toEqual(current.balcony_world_3js);
      else expect(camera.position.y).toBeCloseTo(before, 8);
    }
  }
  act(() => useAppStore.setState({ selectedPlot: null, selectedAptId: ground.id, cameraPreset: 'balcony_east' }));
  key('keydown','PageUp'); key('keyup','PageUp'); tick();
  const upper = plot.apartments.find(a => a.id === useAppStore.getState().selectedAptId)!;
  expect(upper.floor).toBe(ground.floor+1);
  expect(camera.position.toArray()).toEqual(upper.balcony_world_3js);
});

it('toggles the guide with ? and physical H, but not while typing, in a modal or on a balcony', () => {
  const guide = () => useAppStore.getState().helpOpen;
  key('keydown','Slash',window,{shiftKey:true}); expect(guide()).toBe(true);
  key('keydown','KeyH',window,{repeat:true}); expect(guide()).toBe(true);
  key('keydown','KeyH',window,{key:'י'}); expect(guide()).toBe(false);
  const input = host.appendChild(document.createElement('textarea'));
  key('keydown','KeyH',input); expect(guide()).toBe(false);
  for (const state of [{ chooserOpen: true }, { chooserOpen: false, provenanceOpen: true },
    { provenanceOpen: false, cameraPreset: 'balcony_west' }] as const) {
    act(() => useAppStore.setState(state));
    key('keydown','Slash',window,{shiftKey:true}); expect(guide()).toBe(false);
  }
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
  const gaze = camera.getWorldDirection(new Vector3());
  const held = (action: NavigationAction, value: boolean) => useAppStore.getState().setNavigationHeld(action,value);
  act(() => { held('forward',true); held('altitudeDown',true); });
  let maxGround = 0;
  tick(1080, () => {
    expect(camera.position.y).toBeGreaterThanOrEqual(real.cameraFloor(camera.position,controls.target)-1e-8);
    expect(controls.target.y).toBeGreaterThanOrEqual(real.groundY(controls.target.x,controls.target.z)-1-1e-8);
    expectSafeView(gaze);
    maxGround = Math.max(maxGround, real.groundY(camera.position.x,camera.position.z));
  });
  expect(camera.position.x).toBeGreaterThan(meta.terrain.site_bounds_local[2]);
  expect(maxGround).toBeGreaterThan(240);
  act(() => { held('forward',false); held('altitudeDown',false); held('altitudeUp',true); });
  camera.position.y = 1399; controls.target.y = 1397; controls.update();
  tick(60, () => expect(camera.position.y).toBeLessThanOrEqual(1400));
  expect(camera.position.y).toBe(1400);
});

it.each(['left','right'] as const)('slides uphill on %s without changing heading, pitch or abruptly braking', action => {
  mountShippedTerrain();
  camera.position.set(100, real.groundY(100,-110)+4, -110);
  controls.target.set(100,camera.position.y-8,-110+(action === 'left' ? 350 : -350));
  controls.update();
  const startY = camera.position.y, gaze = camera.getWorldDirection(new Vector3());
  let lastX = camera.position.x, lastStride = 0;
  act(() => useAppStore.getState().setNavigationHeld(action,true));
  tick(90, () => {
    expectSafeView(gaze);
    const stride = camera.position.x-lastX;
    expect(stride).toBeGreaterThanOrEqual(12 / 60 - 1e-8);
    if (lastStride) expect(Math.abs(stride / lastStride - 1)).toBeLessThan(.2);
    lastX = camera.position.x; lastStride = stride;
  });
  expect(camera.position.y-startY).toBeGreaterThan(10);
  act(() => useAppStore.getState().setNavigationHeld(action,false));
});

it.each([
  ['west_uphill', 'KeyW'], ['focus_1961', 'ArrowUp'], ['west_uphill', 'pad'],
] as const)('preserves the startup gaze from %s on %s and when reversing', (preset, input) => {
  act(() => useAppStore.getState().setCameraPreset(preset));
  mountShippedTerrain();
  const { pos, target } = meta.camera_presets[preset];
  const start = new Vector3(...pos), gaze = new Vector3(...target).sub(start).normalize();
  const check = () => {
    expect(camera.position.y).toBeCloseTo(start.y, 8);
    expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
    expect(controls.target.y).toBeGreaterThanOrEqual(real.groundY(controls.target.x, controls.target.z)-1-1e-8);
  };
  const move = (forward: boolean, held: boolean) => input === 'pad'
    ? act(() => useAppStore.getState().setNavigationHeld(forward ? 'forward' : 'back', held))
    : key(held ? 'keydown' : 'keyup', forward ? input : input === 'KeyW' ? 'KeyS' : 'ArrowDown');
  move(true, true); tick(40, check); move(true, false);
  expect(camera.position.distanceTo(start)).toBeGreaterThan(45);
  const frontX = camera.position.x;
  expect(controls.getDistance()).toBeLessThan(start.distanceTo(new Vector3(...target))-10);
  move(false, true); tick(40, check); move(false, false);
  expect(camera.position.x).toBeLessThan(frontX-35);
  tick(30, check);
});

it.each([
  { place: 'foothill', x: -150, z: -110, px: 200, pz: -110, start: 220 },
  { place: 'steep ridge', x: 1750, z: -350, px: 1750, pz: -200, start: 240 },
])('descends without tilting at the $place and holds its own floor after release', ({ x,z,px,pz,start }) => {
  mountShippedTerrain();
  camera.position.set(x, start, z);
  const pivotFloor = real.groundY(px, pz) - 1;
  controls.target.set(px, pivotFloor, pz);
  controls.update();
  const gaze = camera.getWorldDirection(new Vector3());
  const floor = real.cameraFloor(camera.position, controls.target);
  let expected = start;
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', true));
  tick(240, () => {
    expected = Math.max(floor, expected - ALTITUDE_SPEED_MPS/60);
    expect(camera.position.y).toBeCloseTo(expected, 8);
    expect(camera.position.x).toBeCloseTo(x, 8);
    expect(camera.position.z).toBeCloseTo(z, 8);
    expect(controls.target.y).toBeGreaterThanOrEqual(real.groundY(controls.target.x, controls.target.z)-1-1e-8);
    expectSafeView(gaze);
  });
  act(() => useAppStore.getState().setNavigationHeld('altitudeDown', false));
  expect(camera.position.y).toBeCloseTo(floor, 8);
  tick(120, () => expect(camera.position.y).toBeCloseTo(floor, 8));
});

it('allows a damped uphill mouse tilt from street level without penetration or rebound', () => {
  controls.connect(host);
  Object.defineProperty(host, 'clientHeight', { value: 600 });
  host.releasePointerCapture = () => {};
  const floor = 202.2; // The fixture's regional surface is level at 200 m ASL.
  controls.target.set(250, 200, -75);
  camera.position.set(250, floor, 0);
  controls.update();
  let angle = controls.getPolarAngle();
  const drag = (target: EventTarget, type: string, y: number) => target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, clientY: y, button: 0 }));
  act(() => {
    drag(host, 'pointerdown', 500);
    drag(document, 'pointermove', 100);
    drag(document, 'pointerup', 100);
  });
  tick(180, () => {
    expect(camera.position.y).toBeCloseTo(floor, 8);
    expect(controls.getPolarAngle()).toBeGreaterThanOrEqual(angle-1e-8);
    angle = controls.getPolarAngle();
  });
  expect(controls.getPolarAngle() * 180/Math.PI).toBeCloseTo(117, 6);
  expect(camera.position.y).toBeCloseTo(floor, 8);
  const settled = camera.position.clone();
  tick(120, () => expect(camera.position.distanceTo(settled)).toBeLessThan(1e-8));
});

it.each(['back','altitudeUp'] as const)('restores a shortened orbit radius on %s without tilting or zooming', action => {
  camera.position.set(0, 220, 0);
  controls.target.set(25, 219.8, 0); // Shallow gaze across the fixture's 100 m bank at x=15.
  controls.update();
  const gaze = camera.getWorldDirection(new Vector3());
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
  act(() => useAppStore.getState().setNavigationHeld(action,true));
  tick(180, () => expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7));
  act(() => useAppStore.getState().setNavigationHeld(action,false));
  expect(controls.minDistance).toBeCloseTo(20, 8);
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

it('holds the same pose through an existing/proposed comparison, including the GLB loading frames', () => {
  tick();
  const before = camera.position.clone(), pivot = controls.target.clone();
  act(() => useAppStore.getState().setTerrainMode('existing'));
  tick();
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-8);
  published = new Map(roots).set('site-existing', roots.get('site-proposed')!);
  act(() => root.render(createElement(CameraRig, { meta: fixture, p1961: project })));
  tick(120);
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-8);
  expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-8);
  act(() => useAppStore.getState().setTerrainMode('proposed'));
  tick();
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-8);
  expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-8);
});

it('keeps Nearby previews and pins stationary, then flies to a north-up map pose only on explicit request', () => {
  const s = useAppStore.getState();
  act(() => useAppStore.setState({nearbyEnabled:true}));
  const eye = camera.position.clone(), pivot = controls.target.clone();
  act(() => { s.openNearby('map'); s.setHoveredPlace('civic'); s.setSelectedPlace('civic'); });
  tick(60);
  expect(camera.position.distanceTo(eye)).toBeLessThan(1e-8);
  expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-8);
  act(() => s.showNearbyOnMap([250,206,100],false)); tick(180);
  expect(controls.target.distanceTo(new Vector3(250,206,100))).toBeLessThan(1e-8);
  expect(camera.position.distanceTo(new Vector3(250,451,175))).toBeLessThan(1e-8);
});

it('walks at street pace, accelerates with Shift and takes a 1.5 m tap without changing gaze', () => {
  mountShippedTerrain();
  act(() => useAppStore.getState().setCameraPreset('street3_eye')); tick(180);
  expect(useAppStore.getState().travelPace).toBe('walk');
  const start = camera.position.clone(), gaze = camera.getWorldDirection(new Vector3());
  const travel = (p: Vector3) => Math.hypot(camera.position.x-p.x, camera.position.z-p.z);
  const safe = () => {
    expectSafeView(gaze);
    expect(camera.position.y).toBeGreaterThanOrEqual(real.cameraFloor(camera.position,controls.target)-1e-8);
  };
  key('keydown','KeyW'); tick(60,safe);
  expect(travel(start)).toBeCloseTo(1.8, 7);
  const boost = camera.position.clone();
  key('keydown','ShiftLeft'); tick(60,safe); key('keyup','KeyW'); key('keyup','ShiftLeft');
  expect(travel(boost)).toBeCloseTo(4.8, 7);
  const tapped = camera.position.clone();
  act(() => useAppStore.getState().triggerCameraAction('left')); tick(100,safe);
  expect(travel(tapped)).toBeCloseTo(1.5, 6);
  act(() => useAppStore.getState().setCameraPreset('overview'));
  expect(useAppStore.getState().travelPace).toBe('fly');
});

it('restores a low comparison viewpoint after lifting it clear of the higher alternative ground', () => {
  const high = new Mesh(ground.clone().translate(0,25,0));
  published = new Map(roots).set('site-existing',high);
  act(() => root.render(createElement(CameraRig,{meta:fixture,p1961:project})));
  camera.position.set(0,105,0); controls.target.set(-10,104,-20); controls.update(); tick(10);
  const before = camera.position.clone(), original = camera.getWorldDirection(new Vector3());
  act(() => useAppStore.getState().setTerrainMode('existing')); tick(10);
  expect(camera.position.y).toBeGreaterThan(before.y+15);
  act(() => useAppStore.getState().setTerrainMode('proposed')); tick(10);
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-8);
  expect(camera.getWorldDirection(new Vector3()).distanceTo(original)).toBeLessThan(1e-8);
  act(() => useAppStore.getState().setTerrainMode('existing'));
  key('keydown','KeyD'); tick(10); key('keyup','KeyD');
  const moved = camera.position.clone();
  act(() => useAppStore.getState().setTerrainMode('proposed')); tick(10);
  expect(camera.position.distanceTo(moved)).toBeLessThan(1e-8);
});
