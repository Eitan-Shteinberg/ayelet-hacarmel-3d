import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Raycaster, Scene, Vector3, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorPointerSurface } from '../components/FloorPointerSurface';
import type { ApartmentSlot, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { Occluders } from './Occluders';
import { Project1961Buildings } from './Project1961Buildings';
import { installSpacePan } from './spacePan';
import { OrbitControls } from 'three-stdlib';

vi.mock('./useArchTextures', () => ({ useArchTextures: () => textures }));
const textures = { stone:null, stoneBump:null, plaster:null, roofTiles:null, deck:null };
const projects = (['1961','1960'] as const).map(id => {
  const data: Project1961Data = JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
  return { ...data, plots:data.plots.filter(p => p.plot === (id === '1961' ? '1' : '33')) };
});
const split = projects[0].plots[0].apartments.find(a => a.id === 'p1-1b-f03-u1')!;
const wing = projects[1].plots[0].apartments.find(a => a.building === '33B' && a.wing === 'N')!;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, camera: PerspectiveCamera, scene: Scene;
const canvas = () => host.querySelector('canvas')!;
const tip = () => host.querySelector<HTMLElement>('[role="tooltip"]')!;
const mesh = (a: ApartmentSlot) => scene.getObjectByName(`apt-${a.id}`) as Mesh;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(notify: () => void) { resize = notify; } observe() {} unobserve() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,800,600));
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
  useAppStore.setState({ ...useAppStore.getInitialState(), chooserOpen:false, lang:'en', cameraPreset:'overview' });
  camera = new PerspectiveCamera(50,4/3,.0001,1000); scene = new Scene();
  // Mount R3F's actual event manager + model, but never create a GL context or draw a frame.
  const gl = { render: () => { throw new Error('Unexpected render'); }, setSize() {}, setPixelRatio() {} } as unknown as WebGLRenderer;
  await act(async () => root.render(h(FloorPointerSurface, {children:h(Canvas,
    { frameloop:'never', resize:{debounce:0}, gl, camera, scene, children:h(Occluders, {children:projects.map((data,i) =>
      h(Project1961Buildings, { key:i, variant:i ? '1960' : '1961', data, clippingPlanes:[], duskFactor:0 }))})})})));
  await act(async () => resize());
  scene.updateMatrixWorld(true);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});
function pointAt(apt: ApartmentSlot) {
  const target = mesh(apt), m = target.matrixWorld.clone();
  if ((target as InstancedMesh).isInstancedMesh) { const part = new Matrix4(); (target as InstancedMesh).getMatrixAt(0,part); m.multiply(part); }
  const at = new Vector3(0,.5,0).applyMatrix4(m);
  camera.position.copy(at).y += .01;
  camera.up.set(0,0,-1); camera.lookAt(at); camera.updateMatrixWorld();
  const ray = new Raycaster(camera.position, new Vector3(0,-1,0));
  return () => ray.intersectObject(target)[0].distance;
}
function pointer(type: string, x = 400, buttons = 0, pointerType = 'mouse', id = 1) {
  const e = new MouseEvent(type,{ bubbles:true, button:0, buttons, clientX:x, clientY:300 });
  Object.defineProperties(e,{ pointerId:{value:id}, pointerType:{value:pointerType}, isPrimary:{value:id === 1} });
  act(() => { canvas().dispatchEvent(e); });
}
it('picks the actual split slab and the correct second-building wing; hover changes materials but not geometry or ray hits', () => {
  for (const apt of [split,wing]) {
    const hit = pointAt(apt), before = hit(), slab = mesh(apt), geometry = slab.geometry, base = slab.material;
    if (apt === split) expect((slab as InstancedMesh).isInstancedMesh).toBe(true);
    pointer('pointermove');
    expect(tip().hidden).toBe(false);
    expect(tip().textContent).toBe(`Plot ${apt.plot} · Floor ${apt.floor} · ~${Math.round(apt.elevation_asl_m)} m ASL`);
    expect(slab.material).not.toBe(base);
    expect(mesh(apt)).toBe(slab); expect(slab.geometry).toBe(geometry); expect(hit()).toBe(before);
    pointer('pointerdown',400,1); pointer('pointerup'); pointer('click');
    expect(useAppStore.getState()).toMatchObject({ selectedPlot:apt.plot, selectedAptId:apt.id,
      selectedBuildingCode:apt.building, cameraPreset:'overview', toolsOpen:true, toolsTab:'plots', onboardingDismissed:true });
    expect(tip().hidden).toBe(true);
  }
  const sister = projects[1].plots[0].apartments.find(a => a.floor === wing.floor && a.building === wing.building && a.id !== wing.id)!;
  const other = projects[1].plots[0].apartments.find(a => a.floor === wing.floor && a.building !== wing.building)!;
  const otherMat = mesh(other).material;
  pointer('pointermove');
  expect(mesh(sister).material).toBe(mesh(wing).material);
  expect(mesh(other).material).toBe(otherMat);
  act(() => useAppStore.getState().setLang('he'));
  expect(tip().dir).toBe('rtl'); expect(tip().textContent).toContain(`קומה ${wing.floor}`);
  pointAt(other);
  pointer('pointerdown',400,1); pointer('pointerup'); pointer('click');
  expect(useAppStore.getState()).toMatchObject({ selectedPlot:other.plot, selectedBuildingCode:other.building, selectedAptId:other.id });
});

it('rejects returned drags, cancelled presses and pinch gestures, but accepts a single touch tap without sticky hover', () => {
  pointAt(wing);
  pointer('pointerdown',400,1); pointer('pointermove',445,1); pointer('pointermove',400,1); pointer('pointerup'); pointer('click');
  expect(useAppStore.getState().selectedPlot).toBeNull();
  pointer('pointerdown',400,1); pointer('pointercancel'); pointer('click');
  expect(useAppStore.getState().selectedPlot).toBeNull();
  pointer('pointerdown',400,1,'touch'); pointer('pointerdown',400,1,'touch',2);
  pointer('pointerup',400,0,'touch',2); pointer('pointerup',400,0,'touch'); pointer('click');
  expect(useAppStore.getState().selectedPlot).toBeNull();
  pointer('pointermove',400,0,'touch'); expect(tip().hidden).toBe(true);
  pointer('pointerdown',400,1,'touch'); pointer('pointerup',400,0,'touch'); pointer('click');
  expect(useAppStore.getState().selectedAptId).toBe(wing.id); expect(tip().hidden).toBe(true);
});

it('switches from Nearby to the owning apartment when the ray lands on a projecting terrace, outside the room', () => {
  const plot = projects[1].plots[0], b = plot.buildings.find(b => b.code === wing.building)!;
  const slab = b.volumes.find(v => v.slot_id === wing.id)!;
  const u = (slab.balcony_u0!+slab.balcony_u1!)/2, v = (slab.v0+slab.v1)/2;
  expect(u).toBeLessThan(slab.u0);
  const at = new Vector3(u,slab.y0,-v).applyAxisAngle(new Vector3(0,1,0),b.angle_rad)
    .add(new Vector3(b.center_local[0],0,-b.center_local[1]));
  camera.position.copy(at).y += .01; camera.up.set(0,0,-1); camera.lookAt(at); camera.updateMatrixWorld();
  act(() => useAppStore.getState().openNearby('tools'));
  pointer('pointermove'); expect(useAppStore.getState().hoveredAptId).toBe(wing.id);
  pointer('pointerdown',400,1); pointer('pointerup'); pointer('click');
  expect(useAppStore.getState()).toMatchObject({ selectedPlot:wing.plot, selectedBuildingCode:wing.building,
    selectedAptId:wing.id, toolsOpen:true, toolsTab:'plots', nearbyPanelOpen:false, cameraPreset:'overview' });
});

it('does not open an inspector for a desktop Space + primary press even inside the floor tap tolerance', () => {
  const el = canvas();
  Object.defineProperty(el,'releasePointerCapture',{value:vi.fn()});
  const controls = new OrbitControls(camera,el), pan = installSpacePan(() => controls,() => true,() => {});
  try {
    pointAt(wing);
    pointer('pointerdown',400,1); pointer('pointerup'); pointer('click');
    expect(useAppStore.getState().selectedPlot).toBeNull();
  } finally { pan.dispose(); controls.dispose(); }
});
