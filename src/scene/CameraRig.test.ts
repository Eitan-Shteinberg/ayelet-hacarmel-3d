import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { OrbitControls } from 'three-stdlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TerrainElevationIndex } from '../lib/terrainCollision';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data, SceneMetadata } from '../types';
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
  OrbitControls: forwardRef((_props, ref) => { useImperativeHandle(ref, () => controls); return null; }),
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
let host: HTMLElement, root: Root, now: number;
function tick(frames = 1, check?: () => void) {
  act(() => { for (let i = 0; i < frames; i++) { now += 1000/60; frame(null, 1/60); check?.(); } });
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
  vi.spyOn(controls, 'update').mockImplementationOnce(() => {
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
