import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { Color, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Raycaster, Scene, Vector3, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorPointerSurface } from '../components/FloorPointerSurface';
import type { ApartmentSlot, Building1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { Occluders } from './Occluders';
import { Project1961Buildings } from './Project1961Buildings';
import { installSpacePan } from './spacePan';
import { OrbitControls } from 'three-stdlib';
import {useExploration} from '../store/exploration';

vi.mock('./useArchTextures', () => ({ useArchTextures: () => textures }));
const textures = { stone:null, stoneBump:null, plaster:null, roofTiles:null, deck:null };
const projects = (['1961','1960'] as const).map(id => {
  const data: Project1961Data = JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
  return { ...data, plots:data.plots.filter(p => p.plot === (id === '1961' ? '1' : '33')) };
});
const split = projects[0].plots[0].apartments.find(a => a.id === 'p1-1b-f03-u1')!;
const wing = projects[1].plots[0].apartments.find(a => a.building === '33B' && a.wing === 'N')!;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, camera: PerspectiveCamera, scene: Scene, pickRay: Raycaster;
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
    { frameloop:'never', resize:{debounce:0}, gl, camera, scene, onCreated: s => { pickRay = s.raycaster; },
      children:h(Occluders, {children:projects.map((data,i) =>
      h(Project1961Buildings, { key:i, variant:i ? '1960' : '1961', data, clippingPlanes:[], duskFactor:0 }))})})})));
  await act(async () => resize());
  scene.updateMatrixWorld(true);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  useExploration.setState(useExploration.getInitialState());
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
function pointer(type: string, x = 400, buttons = 0, pointerType = 'mouse', id = 1, y = 300) {
  const e = new MouseEvent(type,{ bubbles:true, button:0, buttons, clientX:x, clientY:y });
  Object.defineProperties(e,{ pointerId:{value:id}, pointerType:{value:pointerType}, isPrimary:{value:id === 1} });
  act(() => { canvas().dispatchEvent(e); });
}
// Only the first four centimetres of the ray are interactive: a hit on a backing
// slab cannot make a missing window, roof or garage handler appear to work.
function aimAtFace(b: Building1961, u: number, y: number, v: number, outward: Vector3) {
  pickRay.far = .04;
  const up = new Vector3(0,1,0);
  const at = new Vector3(u,y,-v).applyAxisAngle(up,b.angle_rad).add(new Vector3(b.center_local[0],0,-b.center_local[1]));
  outward.applyAxisAngle(up,b.angle_rad);
  camera.position.copy(at).addScaledVector(outward,.01);
  camera.up.set(0,outward.y ? 0 : 1,outward.y ? -1 : 0); camera.lookAt(at); camera.updateMatrixWorld();
  return new Raycaster(camera.position,outward.negate(),0,.04).intersectObjects(scene.children,true)[0];
}
function tapAndExpect(apt: ApartmentSlot, pointerType = 'mouse') {
  act(() => useAppStore.getState().selectPlot(null));
  pointer('pointerdown',400,1,pointerType); pointer('pointerup',400,0,pointerType); pointer('click');
  expect(useAppStore.getState()).toMatchObject({selectedPlot:apt.plot, selectedBuildingCode:apt.building,
    selectedAptId:apt.id, toolsOpen:true, toolsTab:'plots', sheetSnap:'peek'});
}
it('keeps the original panorama parked when a different floor is tapped during the flight inspection detour',()=>{
  act(()=>useExploration.setState({enabled:true,panorama:true,inspecting:true}));
  pointAt(wing);tapAndExpect(wing,'touch');
  expect(useExploration.getState()).toMatchObject({panorama:true,inspecting:true});
});
it('picks the actual split slab and the correct second-building wing; hover changes materials but not geometry or ray hits', () => {
  for (const apt of [split,wing]) {
    const hit = pointAt(apt), before = hit(), slab = mesh(apt), geometry = slab.geometry, base = slab.material;
    if (apt === split) expect((slab as InstancedMesh).isInstancedMesh).toBe(true);
    pointer('pointermove');
    expect(tip().hidden).toBe(false);
    expect(tip().textContent).toBe(`Plot ${apt.plot} · Building ${apt.building} · Floor ${apt.floor} · ~${Math.round(apt.elevation_asl_m)} m ASL`);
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

it('picks the projecting side glazing itself on both projects and only highlights its modeled floor', () => {
  for (const [i,apt] of [split,wing].entries()) {
    const b = projects[i].plots[0].buildings.find(b => b.code === apt.building)!;
    const s = b.volumes.find(v => v.slot_id === apt.id)!;
    const hit = aimAtFace(b,(s.u0+s.u1)/2,s.y0+(s.y1!-s.y0)*.58,i ? s.v1+.08 : s.v0-.08,new Vector3(0,0,i ? -1 : 1));
    expect(hit.object.name).toBe(`p${projects[i].lottery_id}-glass`);
    const glass = hit.object as InstancedMesh, geometry = glass.geometry;
    const colorAt = (index: number) => { const color = new Color(); glass.getColorAt(index,color); return color; };
    const original = colorAt(hit.instanceId!), otherBuilding = colorAt(0);
    pointer('pointermove');
    expect(useAppStore.getState().hoveredAptId).toBe(apt.id);
    expect(colorAt(hit.instanceId!)).not.toEqual(original); expect(colorAt(0)).toEqual(otherBuilding);
    expect(glass.geometry).toBe(geometry); expect(glass.userData.sightlineOccluder).toBe(true);
    tapAndExpect(apt);
  }
});

it('preserves ownership through the window reveal, mullions, facade trim and planted terrace finishes', () => {
  const b = projects[0].plots[0].buildings[1], s = b.volumes.find(v => v.slot_id === split.id)!;
  const dv = s.v1-s.v0, v = (s.v0+s.v1)/2, glassY = s.y0+.28+(s.y1!-s.y0)*.37;
  const faces = [
    ['alcove',s.u0+.11,glassY,v,new Vector3(1,0,0)],
    ['frames',s.u0-.12,glassY,v+.17*.8*dv,new Vector3(-1,0,0)],
    ['prototype-finishes',s.u0-.235,(s.y0+s.y1!)/2,s.v0+.38,new Vector3(-1,0,0)],
    ['planter',s.balcony_u0!+.42,s.y0+.36,v+.35*dv,new Vector3(0,1,0)],
    ['shrub',s.balcony_u0!+.42,s.y0+.58,v,new Vector3(0,1,0)],
  ] as const;
  for (const [part,u,y,v,outward] of faces) {
    const hit = aimAtFace(b,u,y,v,outward);
    expect(hit.object.name).toBe(`p1961-${part}`);
    expect(hit.object.userData.sightlineOccluder).toBe(part !== 'prototype-finishes');
    tapAndExpect(split);
  }
});

it('picks the apartment directly under each vault, including distinct north and south top wings on the second building', () => {
  for (const [i,project] of projects.entries()) {
    const plot = project.plots[0], b = plot.buildings[1];
    const expected = i ? ['p33-33b-f08-s','p33-33b-f08-n'] : ['p1-1b-f06-u1'];
    const roofs = b.volumes.filter(v => v.kind === 'vault_roof').sort((a,b) => a.v0-b.v0);
    expect(roofs).toHaveLength(expected.length);
    for (const [j,roof] of roofs.entries()) {
      const v = (roof.v0+roof.v1)/2;
      const apt = plot.apartments.find(a => a.id === expected[j])!;
      const hit = aimAtFace(b,(roof.u0+roof.u1)/2,roof.y0+roof.arch_h!*.925,v,new Vector3(0,1,0));
      expect((hit.object as Mesh).geometry.type).toBe('ExtrudeGeometry');
      expect(hit.object.userData.sightlineOccluder).not.toBe(false);
      tapAndExpect(apt,'touch');
    }
  }
});

it('opens the actual twin, with no apartment or floor invented, from shared stone, garage doors and joined apron faces', () => {
  for (const [i,project] of projects.entries()) {
    const plot = project.plots[0], b = plot.buildings[1];
    const pickBuilding = () => {
      act(() => useAppStore.getState().selectPlot(plot.plot,plot.apartments[0].id));
      pointer('pointermove');
      expect(tip().textContent).toBe(`Plot ${plot.plot} · Building ${b.code}`);
      expect(useAppStore.getState().hoveredAptId).toBeNull();
      pointer('pointerdown',400,1); pointer('pointerup'); pointer('click');
      expect(useAppStore.getState()).toMatchObject({selectedPlot:plot.plot, selectedBuildingCode:b.code,
        selectedAptId:null, toolsOpen:true,toolsTab:'plots',sheetSnap:'peek'});
    };
    const garage = b.volumes.find(v => v.garage)!, g = garage.garage!;
    const sign = garage.garage_side === 'east' ? 1 : -1;
    const door = aimAtFace(b, (sign > 0 ? garage.u1 : garage.u0)-sign*.12,
      (garage.y0+garage.y1!-.17)/2,(garage.v0+garage.v1)/2,new Vector3(sign,0,0));
    expect(door.object.name).toBe(`p${project.lottery_id}-garage`);
    pickBuilding();

    const stone = b.volumes.find(v => v.kind === (i ? 'core' : 'foundation'))!;
    const hit = aimAtFace(b,stone.u1,(stone.y0+stone.y1!)/2,(stone.v0+stone.v1)/2,new Vector3(1,0,0));
    expect(hit.object.name).toBe(`p${project.lottery_id}-stone`);
    pickBuilding();

    const corner = (r: number, j: number) => {
      const [u0,v0,u1,v1] = g.edges_uv[r];
      return new Vector3(u0+(u1-u0)*j/4,g.stations[r][j],v0+(v1-v0)*j/4);
    };
    const center = corner(0,1).add(corner(1,1)).add(corner(1,2)).divideScalar(3);
    const apron = aimAtFace(b,center.x,center.y,center.z,new Vector3(0,1,0));
    expect(apron.object.name).toBe(`p${project.lottery_id}-forecourts`);
    pickBuilding();
  }
});

it.each([['mouse',6],['touch',12]] as const)('accepts the exact %s slop edge and rejects overshoots, even on a returned drag', (type,limit) => {
  pointAt(wing);
  const down = () => pointer('pointerdown',400,1,type);
  const move = (dx: number, dy = 0) => pointer('pointermove',400+dx,1,type,1,300+dy);
  const up = (dx: number) => pointer('pointerup',400+dx,0,type);
  down(); move(limit); up(limit); pointer('click',400+limit);
  expect(useAppStore.getState()).toMatchObject({selectedAptId:wing.id, selectedBuildingCode:wing.building, sheetSnap:'peek'});
  act(() => useAppStore.getState().selectPlot(null));
  down(); up(limit+1); pointer('click');
  expect(useAppStore.getState().selectedPlot).toBeNull();
  down(); move(Math.ceil(limit*.75), Math.ceil(limit*.75)); move(0); up(0); pointer('click');
  expect(useAppStore.getState().selectedPlot).toBeNull();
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
