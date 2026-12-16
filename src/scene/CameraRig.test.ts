import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, Fragment, forwardRef, useImperativeHandle, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Box3, Line3, Mesh, MOUSE, Object3D, PerspectiveCamera, PlaneGeometry, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three-stdlib';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ALTITUDE_SPEED_MPS, TerrainElevationIndex } from '../lib/terrainCollision';
import { resolveActiveProject1961 } from '../lib/geo';
import { streetBuilding, streetFrontage } from '../lib/streetFrontage';
import { TopBar } from '../components/TopBar';
import { useAppStore } from '../store/useAppStore';
import type { NavigationAction, Project1961Data, SceneMetadata } from '../types';
import { CameraRig } from './CameraRig';
import { projectLabel } from '../lib/nearbyLabels';
import {initializeExploration,useExploration} from '../store/exploration';
import {panoramaPose} from '../lib/exploreEntry';

// Use a real camera and OrbitControls; only replace the renderer/frame scheduler.
let frame: (_: unknown, dt: number) => void, camera: PerspectiveCamera, controls: OrbitControls;
let size={width:1020,height:680,left:0,top:0};
const roots = new Map<string, Object3D>();
let published: ReadonlyMap<string, Object3D> = roots;
vi.mock('@react-three/fiber', () => ({
  useThree: () => ({ camera,size }), useFrame: (cb: typeof frame) => { frame = cb; },
}));
vi.mock('./Occluders', () => ({ useOccluderRoots: () => published }));
vi.mock('@react-three/drei', () => ({
  OrbitControls: forwardRef<OrbitControls, Pick<OrbitControls, 'minPolarAngle' | 'maxPolarAngle' |
    'minDistance' | 'maxDistance' | 'enableDamping' | 'dampingFactor' | 'rotateSpeed' | 'mouseButtons' | 'touches' |
    'enablePan' | 'enableZoom' | 'enableRotate' | 'zoomToCursor' | 'screenSpacePanning'>>((props, ref) => {
    useImperativeHandle(ref, () => controls);
    const { minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed,
      mouseButtons, touches, enablePan, enableZoom, enableRotate, zoomToCursor, screenSpacePanning } = props;
    useLayoutEffect(() => {
      Object.assign(controls, { minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed,
        mouseButtons,touches,enablePan,enableZoom,enableRotate,zoomToCursor,screenSpacePanning });
    }, [minPolarAngle, maxPolarAngle, minDistance, maxDistance, enableDamping, dampingFactor, rotateSpeed,
      mouseButtons,touches,enablePan,enableZoom,enableRotate,zoomToCursor,screenSpacePanning]);
    return null;
  }),
}));

const load = (file: string) => JSON.parse(readFileSync(resolve('public', 'data', file), 'utf8'));
const meta: SceneMetadata = load('scene-metadata.json'), project: Project1961Data = load('project1961-architecture.json');
const fixture: SceneMetadata = { ...meta, terrain: { ...meta.terrain, site_bounds_local: [-15,-15,15,15] },
  camera_presets: { ...meta.camera_presets, east_to_sea: { pos: [0,130,0], target: [0,120,-10] } } };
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
  for (const [key,file] of [['site-proposed','site-proposed'],['site-existing','site-existing'],['terrain-regional','regional']]) {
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
  size={width:1020,height:680,left:0,top:0};
  controls = new OrbitControls(camera);
  published = roots;
  useAppStore.setState({ ...useAppStore.getInitialState(), chooserOpen: false, cameraPreset: 'east_to_sea' });
  host = document.body.appendChild(document.createElement('div'));
  controls.connect(host);
  root = createRoot(host);
  act(() => root.render(createElement(CameraRig, { meta: fixture, p1961: project })));
});
afterEach(() => {
  act(() => root.unmount());
  controls.dispose(); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  useExploration.setState(useExploration.getInitialState());
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it.each([[390,844],[844,390],[1366,768]])('keeps the first panoramic frame stationary at %i by %i, and leaves a gesture alone', (w,h)=>{
  size={width:w,height:h,left:0,top:0};camera.aspect=w/h;camera.updateProjectionMatrix();act(()=>initializeExploration(''));
  const pose=panoramaPose(w,h),eye=new Vector3(...pose.eye),pivot=new Vector3(...pose.target);
  const assertOpening=()=>{
    expect(camera.position.distanceTo(eye)).toBeLessThan(.02);
    expect(controls.target.distanceTo(pivot)).toBeLessThan(.02);
    expect(camera.fov).toBeCloseTo(pose.fov,5);
  };
  for(const surfaces of [new Map(),new Map([['site-proposed',shipped.get('site-proposed')!]]),shipped]){
    published=surfaces;act(()=>root.render(createElement(CameraRig,{key:'ridge',meta,p1961:project})));
    tick(10,assertOpening);
  }
  expect(eye.y).toBeGreaterThan(real.cameraFloor(eye,pivot));
  controls.dispatchEvent({type:'start'});camera.position.x+=6;controls.update();const moved=camera.position.clone();
  size={...size,width:w+4};act(()=>root.render(createElement(CameraRig,{key:'ridge',meta,p1961:project})));
  tick(10);expect(camera.position.distanceTo(moved)).toBeLessThan(.01);
});
it('guards a manual cold panorama move immediately and does not reset it when the terrain registers',()=>{
  size={width:390,height:844,left:0,top:0};camera.aspect=390/844;camera.updateProjectionMatrix();
  published=new Map();act(()=>initializeExploration(''));
  const render=()=>act(()=>root.render(createElement(CameraRig,{key:'cold',meta,p1961:project})));
  render();tick();const initial=panoramaPose(390,844);
  expect(camera.position.y).toBeCloseTo(initial.eye[1]);
  key('keydown','KeyW');tick(5);key('keyup','KeyW');
  const guarded=camera.position.clone();expect(guarded.y).toBeGreaterThan(meta.terrain.carmel_peak_m);
  published=shipped;size={...size,width:400};render();tick(10);
  expect(camera.position.distanceTo(guarded)).toBeLessThan(.02);
});
it('keeps the entire interpolated opening envelope above both shipped surfaces before a visitor takes control',()=>{
  const ends=[panoramaPose(320,844),panoramaPose(1920,720)];
  for(const mode of ['existing','proposed'] as const){
    const ground=new TerrainElevationIndex(meta.terrain,mode,shipped);
    for(const key of ['eye','target'] as const){
      const [[x0,y0,z0],[x1,y1,z1]]=ends.map(p=>p[key]);
      const high=ground.heightIn(Math.min(x0,x1)-6,Math.min(z0,z1)-6,Math.max(x0,x1)+6,Math.max(z0,z1)+6);
      expect(Math.min(y0,y1)-high,`${mode} ${key} clearance`).toBeGreaterThan(3);
    }
  }
});
it('parks the precise free camera for the separate drone renderer and discards held motion before resuming',()=>{
  key('keydown','KeyW');tick(5);
  const {position,quaternion}=camera,eye=position.clone(),look=quaternion.clone(),target=controls.target.clone();
  const original=useAppStore.getState(),lens=camera.fov;
  const draw=(piloting:boolean)=>act(()=>root.render(createElement(CameraRig,{meta:fixture,p1961:project,piloting})));
  draw(true);key('keydown','Home');key('keydown','PageUp');key('keydown','KeyE');key('keyup','KeyW');
  act(()=>{for(let n=0;n<12;n++)frame(null,1/60);});
  expect(position.distanceTo(eye)).toBeLessThan(1e-9);expect(controls.target.distanceTo(target)).toBeLessThan(1e-9);
  draw(false);tick(5);
  expect(position.distanceTo(eye)).toBeLessThan(1e-8);expect(look.angleTo(quaternion)).toBeLessThan(1e-6);
  expect(camera.fov).toBe(lens);expect(controls.target.distanceTo(target)).toBeLessThan(1e-8);
  expect(useAppStore.getState()).toMatchObject({cameraPreset:original.cameraPreset,cameraSeq:original.cameraSeq,selectedPlot:original.selectedPlot});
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

it('snaps a flight and zoom without damping or a subsequent swoop under reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({matches:true,addEventListener:() => {},removeEventListener:() => {}}));
  mountShippedTerrain();
  expect(controls.enableDamping).toBe(false);
  const before=camera.position.clone();
  act(() => useAppStore.getState().flyToPoint([30,135,45]));
  const after=camera.position.clone();
  expect(after.distanceTo(before)).toBeGreaterThan(1);
  tick(12); expect(camera.position.distanceTo(after)).toBeLessThan(1e-6);
  act(() => useAppStore.getState().triggerCameraAction('zoomIn'));
  const zoomed=camera.position.clone();
  expect(zoomed.distanceTo(after)).toBeGreaterThan(1);
  tick(12); expect(camera.position.distanceTo(zoomed)).toBeLessThan(1e-6);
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

function connectPointerControls() {
  class Pointer extends MouseEvent {
    readonly pointerId: number; readonly pointerType: string; readonly isPrimary: boolean;
    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'mouse'; this.isPrimary = true;
    }
  }
  vi.stubGlobal('PointerEvent', Pointer);
  Object.defineProperties(host, { clientHeight: {value:600}, clientWidth: {value:800}, releasePointerCapture: {value:vi.fn()} });
  controls.connect(host);
  camera.position.set(0,500,0); controls.target.set(0,490,-25); controls.update();
  return (type: string, clientX: number, pointerType = 'mouse', pointerId = 1) => act(() => {
    host.dispatchEvent(new Pointer(type, { pointerType, pointerId, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, bubbles:true }));
  });
}

it('pans and pinches without rotating Top Map; two-finger orbit remains available in 3D Pan', () => {
  const ptr = connectPointerControls(), s = useAppStore.getState();
  const setView = (preset: 'overview'|'west_uphill') => { act(() => s.setCameraPreset(preset)); tick(100); };
  const pan = (device: string) => {
    const eye = camera.position.clone(), pivot = controls.target.clone();
    ptr('pointerdown',100,device); ptr('pointermove',140,device); ptr('pointerup',140,device); tick(120);
    const shift = controls.target.clone().sub(pivot);
    expect(shift.length()).toBeGreaterThan(1);
    expect(camera.position.clone().sub(eye).distanceTo(shift)).toBeLessThan(1e-6);
  };
  expect(s.dragMode).toBe('orbit');
  for (const view of ['overview','west_uphill'] as const) {
    setView(view);
    if (view === 'west_uphill') {
      expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE);
      expect(controls.touches).toEqual({ONE:TOUCH.ROTATE,TWO:TOUCH.DOLLY_PAN});
      act(() => s.setDragMode('pan'));
    }
    // Keep floor guards out of this gesture measurement.
    controls.target.set(0,500,0);camera.position.set(0,600,view==='overview'?.001:100);controls.update();
    expect(controls.mouseButtons.LEFT).toBe(MOUSE.PAN);
    expect(controls.touches).toEqual({ONE:TOUCH.PAN,TWO:view==='overview'?TOUCH.DOLLY_PAN:TOUCH.DOLLY_ROTATE});
    pan('mouse'); pan('touch');
    const gaze = camera.getWorldDirection(new Vector3()), radius = controls.getDistance();
    ptr('pointerdown',100,'touch',1); ptr('pointerdown',200,'touch',2);
    ptr('pointermove',260,'touch',2); ptr('pointerup',100,'touch',1); ptr('pointerup',260,'touch',2); tick(120);
    expect(controls.getDistance()).toBeLessThan(radius*.9);
    if(view==='overview')expect(camera.getWorldDirection(new Vector3()).angleTo(gaze)).toBeLessThan(1e-6);
    else expect(camera.getWorldDirection(new Vector3()).angleTo(gaze)).toBeGreaterThan(.1);
  }
  act(() => s.setDragMode('orbit')); expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE);
});

function wheel(deltaY: number, extra: WheelEventInit = {}) {
  const e = new WheelEvent('wheel',{deltaY,clientX:660,clientY:345,bubbles:true,cancelable:true,...extra});
  act(() => { host.dispatchEvent(e); });
  return e;
}

it('smooths free wheel packets proportionally, bounds bursts per frame and in total, and stays on the cursor ray', () => {
  vi.spyOn(host,'getBoundingClientRect').mockReturnValue({left:0,top:0,width:800,height:600} as DOMRect);
  camera.position.set(0,600,300); controls.target.set(0,550,100); controls.update(); camera.updateMatrixWorld();
  const start = controls.getDistance();
  const cursorPoint = new Vector3(.65,-.15,.5).unproject(camera).sub(camera.position).setLength(400).add(camera.position);
  expect(controls.zoomToCursor).toBe(true);
  expect(wheel(-1).defaultPrevented).toBe(true); expect(controls.getDistance()).toBe(start);
  tick(60);
  const fine = controls.getDistance();
  expect(fine).toBeGreaterThan(start*.997); expect(fine).toBeLessThan(start);
  for (let i=0;i<150;i++) wheel(-100000,{deltaMode:i%3});
  let prev = fine;
  tick(100,() => {
    const distance = controls.getDistance();
    expect(distance).toBeGreaterThan(prev*.97); expect(distance).toBeLessThanOrEqual(prev+1e-6);
    prev = distance;
  });
  expect(prev).toBeGreaterThan(fine*.75); expect(prev).toBeLessThan(fine*.9);
  expect(camera.position.x).toBeGreaterThan(1);
  const projected = cursorPoint.project(camera);
  expect(projected.x).toBeCloseTo(.65,7); expect(projected.y).toBeCloseTo(-.15,7);
  wheel(1e6,{deltaMode:2}); tick(80); expect(controls.getDistance()).toBeGreaterThan(prev);
});

it('changes only the balcony lens on wheel, pinch and keyboard, keeps it on a floor step, and resets it on turning to the other aspect', () => {
  const ptr = connectPointerControls(), s = useAppStore.getState(), plot = project.plots[0], apt = plot.apartments[0];
  act(() => { s.selectPlot(apt.plot,apt.id); s.setDragMode('pan'); s.selectApt(apt.id,true); });
  expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE); expect(controls.enableZoom).toBe(false);
  const gaze = camera.quaternion.clone();
  ptr('pointerdown',140,'touch',1); ptr('pointerdown',240,'touch',2);
  ptr('pointermove',340,'touch',2);
  expect(camera.fov).toBe(28); expect(camera.position.toArray()).toEqual(apt.balcony_world_3js);
  ptr('pointermove',150,'touch',2); expect(camera.fov).toBe(56);
  expect(camera.quaternion.angleTo(gaze)).toBeLessThan(1e-7);
  ptr('pointerup',140,'touch',1); ptr('pointerup',150,'touch',2);
  wheel(-50,{ctrlKey:true}); expect(camera.fov).toBeLessThan(56);
  key('keydown','Digit0'); expect(camera.fov).toBe(46);
  key('keydown','Equal'); expect(camera.fov).toBeLessThan(46);
  const zoomed = camera.fov;
  key('keydown','PageUp'); tick(2);
  const next = plot.apartments.find(a => a.id === useAppStore.getState().selectedAptId)!;
  expect(camera.fov).toBe(zoomed); expect(camera.position.toArray()).toEqual(next.balcony_world_3js);
  // OrbitControls can update between frames; even an immediate share must have the modeled eye.
  controls.setAzimuthalAngle(controls.getAzimuthalAngle()+.3);
  expect(camera.position.toArray()).toEqual(next.balcony_world_3js);
  act(() => s.setCameraPreset('balcony_east')); expect(camera.fov).toBe(46);
  expect(camera.position.toArray()).toEqual(next.balcony_world_3js);
});

it('Escape returns to the actual pre-balcony pose, lens and preset, keeping the newly viewed floor and Inspector', () => {
  const s = useAppStore.getState(), apt = project.plots[0].apartments[0];
  act(() => s.selectPlot(apt.plot,apt.id)); tick(160);
  act(() => s.setCameraPreset('overview')); tick(160);
  camera.position.set(19,600,70); controls.target.set(-31,572,-40);
  camera.up.set(.1,1,0).normalize(); camera.fov=52; camera.updateProjectionMatrix(); controls.update();
  const before = camera.position.clone(), pivot = controls.target.clone(), orientation = camera.quaternion.clone();
  act(() => { s.setTravelPace('walk'); s.selectApt(apt.id,true); });
  expect(camera.fov).toBe(46);
  key('keydown','PageUp'); key('keydown','Minus'); tick();
  const floor = useAppStore.getState().selectedAptId;
  expect(floor).not.toBe(apt.id); expect(camera.fov).not.toBe(46);
  expect(key('keydown','Escape').defaultPrevented).toBe(true); tick(60);
  expect(useAppStore.getState()).toMatchObject({cameraPreset:'overview',balconyFov:46,travelPace:'walk',
    selectedPlot:apt.plot,selectedAptId:floor,toolsTab:'plots',toolsOpen:true,sheetSnap:'half'});
  expect(camera.position.distanceTo(before)).toBeLessThan(1e-7); expect(controls.target.distanceTo(pivot)).toBeLessThan(1e-7);
  expect(camera.quaternion.angleTo(orientation)).toBeLessThan(1e-7); expect(camera.fov).toBe(52);
});

it('uses native OrbitControls pan for Space + primary drag without orbit or altitude, then restores left orbit', () => {
  act(() => useAppStore.getState().setCameraPreset('west_uphill')); tick(120);
  const ptr = connectPointerControls();
  const start = camera.position.clone(), pivot = controls.target.clone();
  key('keydown','Space'); ptr('pointerdown',0); ptr('pointermove',60); tick(28);
  expect(controls.target.distanceTo(pivot)).toBeGreaterThan(1);
  expect(controls.target.clone().sub(pivot).distanceTo(camera.position.clone().sub(start))).toBeLessThan(1e-7);
  expect(camera.position.y).toBeCloseTo(start.y,8);
  ptr('pointerup',60); key('keyup','Space'); tick(80);
  expect(camera.position.y).toBeCloseTo(start.y,8);
  expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE);
  const panned = controls.target.clone(), eye = camera.position.clone();
  ptr('pointerdown',0); ptr('pointermove',60); ptr('pointerup',60); tick(80);
  expect(controls.target.distanceTo(panned)).toBeLessThan(1e-7);
  expect(camera.position.distanceTo(eye)).toBeGreaterThan(1);
  const y = camera.position.y;
  key('keydown','Space'); ptr('pointerdown',40); ptr('pointerup',40); key('keyup','Space'); tick(100);
  expect(camera.position.y).toBeCloseTo(y+16,7);
});

it.each(['keyup','blur','focus','modal','pointercancel','lostpointercapture'] as const)('terminates a latched Space pan on %s even with the mouse still down', reason => {
  act(() => useAppStore.getState().setCameraPreset('west_uphill')); tick(120);
  const ptr = connectPointerControls();
  key('keydown','Space'); ptr('pointerdown',10); ptr('pointermove',70);
  if (reason === 'keyup') key('keyup','Space');
  else if (reason === 'blur') act(() => { window.dispatchEvent(new Event('blur')); });
  else if (reason === 'focus') act(() => { host.appendChild(document.createElement('button')).focus(); });
  else if (reason === 'modal') act(() => useAppStore.getState().setProvenanceOpen(true));
  else ptr(reason,70);
  const end = controls.target.clone(), eye = camera.position.clone();
  ptr('pointermove',150); ptr('pointerup',150); key('keyup','Space'); tick(80);
  expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE);
  expect(controls.target.distanceTo(end)).toBeLessThan(1e-7);
  expect(camera.position.distanceTo(eye)).toBeLessThan(1e-7);
});

it('leaves mobile primary drag and touch controls alone even with a hardware Space key', () => {
  act(() => useAppStore.getState().setCameraPreset('west_uphill')); tick(120);
  const ptr = connectPointerControls();
  act(() => root.render(createElement(CameraRig, { meta:fixture, p1961:project, isMobile:true })));
  for (const device of ['mouse','touch']) {
    key('keydown','Space'); ptr('pointerdown',0,device); ptr('pointermove',60,device);
    expect(controls.mouseButtons.LEFT).toBe(MOUSE.ROTATE);
    ptr('pointerup',60,device); key('keyup','Space'); tick(60);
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
  const start = camera.position.clone(), gaze = camera.getWorldDirection(new Vector3());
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
  expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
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
  act(() => useAppStore.getState().setCameraPreset('west_uphill')); tick(120);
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
  expect(camera.position.distanceTo(new Vector3(250,451,100))).toBeLessThan(.003);
  expect(camera.getWorldDirection(new Vector3()).y).toBeLessThan(-.999999);
});

it.each([[390,844,'ltr'],[1366,768,'rtl'],[844,390,'ltr'],[844,390,'rtl']] as const)(
  'frames actual 1961 geometry at %s×%s %s without recapturing a manually moved camera', (width,height,dir)=>{
    vi.stubGlobal('innerWidth',width);vi.stubGlobal('innerHeight',height);
    size={width,height,left:0,top:0};camera.aspect=width/height;camera.updateProjectionMatrix();
    const mobile=width<1024,portrait=width<height;
    const chrome=(x:number,y:number,w:number,h:number)=>{
      const el=host.appendChild(document.createElement('aside'));el.setAttribute('data-nearby-reserve','');
      vi.spyOn(el,'getBoundingClientRect').mockReturnValue(new DOMRect(x,y,w,h));return el;
    };
    chrome(0,0,width,48);
    const sidebarWidth=portrait?0:Math.min(340,width*.36);
    if(sidebarWidth)chrome(dir==='ltr'?0:width-sidebarWidth,48,sidebarWidth,height-48);
    if(mobile)chrome(0,height-54,width,54);
    const s=useAppStore.getState();
    act(()=>{s.setActiveProject('1961',true);});mountShippedTerrain();tick(120);
    const hits=meta.plot_badges.filter(b=>b.group==='lottery_1961').map(b=>
      projectLabel(new Vector3(...b.pos_3js),camera,width,height)!);
    expect(hits).toHaveLength(8);
    for(const p of hits) {
      expect(p).not.toBeNull();expect(p.y).toBeGreaterThan(48);expect(p.y).toBeLessThan(height-(mobile?54:0));
      expect(p.x).toBeGreaterThan(dir==='ltr'?sidebarWidth:0);expect(p.x).toBeLessThan(width-(dir==='rtl'?sidebarWidth:0));
    }
    // Cancel a new scripted flight mid-way and keep the exact manual eye while
    // selection, scenario, language, panel and viewport change beneath it.
    act(()=>s.setCameraPreset('overview'));tick(4);
    controls.dispatchEvent({type:'start',target:controls});
    camera.position.set(-250,300,65);controls.target.set(0,115,75);controls.update();
    const eye=camera.position.clone(),q=camera.quaternion.clone();
    act(()=>{s.selectPlot('16');s.setPlanMode('base_2019');s.setLang('en');s.setToolsOpen(false);
      root.render(createElement(CameraRig,{key:'ridge',meta:{...meta},p1961:{...project},isMobile:mobile}));});
    size={...size,width:width-16};camera.aspect=size.width/height;camera.updateProjectionMatrix();tick(135);
    expect(camera.position.distanceTo(eye)).toBeLessThan(1e-7);expect(camera.quaternion.angleTo(q)).toBeLessThan(1e-7);
    act(()=>s.setCameraPreset('overview'));tick(135);
    expect(camera.position.distanceTo(eye)).toBeGreaterThan(1);
    expect(camera.getWorldDirection(new Vector3()).y).toBeLessThan(-.999999);
    expect(projectLabel(new Vector3(...project.plots.find(p=>p.plot==='16')!.centroid_3js),camera,size.width,height)).toBeTruthy();
  });

it('keeps a shared oblique Map pose and FOV through eager context and panel hydration; only explicit Map resets it',()=>{
  const pose={eye:[-320,290,95],target:[10,155,30],fov:36} as const;
  const s=useAppStore.getState();
  act(()=>{s.setCameraPreset('overview');useAppStore.setState({pendingSharedPose:{eye:[...pose.eye],target:[...pose.target],fov:pose.fov}});});
  mountShippedTerrain();tick(90);
  expect(camera.fov).toBe(36);expect(camera.position.distanceTo(new Vector3(...pose.eye))).toBeLessThan(1e-7);
  act(()=>{s.setToolsOpen(true);s.selectPlot('16');root.render(createElement(CameraRig,{key:'ridge',meta:{...meta},p1961:{...project}}));});
  tick(60);
  expect(camera.fov).toBe(36);expect(controls.target.distanceTo(new Vector3(...pose.target))).toBeLessThan(1e-7);
  act(()=>s.setCameraPreset('overview'));tick(140);
  expect(camera.getWorldDirection(new Vector3()).y).toBeLessThan(-.999999);expect(camera.fov).toBe(46);
});

it('does not convert a plot or building selection into an invented apartment on floor shortcuts',()=>{
  const s=useAppStore.getState();
  act(()=>{s.selectPlot('1');s.selectBuildingCode(project.plots[0].buildings[1].code);});
  key('keydown','PageUp');key('keyup','PageUp');key('keydown','BracketRight');tick(5);
  expect(useAppStore.getState().selectedAptId).toBeNull();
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

it.each([
  ['base_2019','proposed'], ['sheves_2026','proposed'], ['base_2019','existing'], ['sheves_2026','existing'],
] as const)('starts all 19 %s buildings on the nearest station of their plan frontage on %s terrain', (mode, terrainMode) => {
  const cells: {num:string; geometry_local:{coordinates:[number,number][][]}}[] =
    JSON.parse(readFileSync(resolve('pipeline','infrastructure-plan.json'),'utf8')).cells;
  const projects = [project, load('project1960-architecture.json') as Project1961Data];
  published = shipped;
  const surface = new TerrainElevationIndex(meta.terrain,terrainMode,shipped);
  for (const data of projects.map(p => resolveActiveProject1961(p,mode))) for (const plot of data.plots) for (const b of plot.buildings) {
    const cell = ['1','8','16'].includes(plot.plot) ? '501' : '502';
    const preset = cell === '501' ? 'street5_eye' : 'street3_eye';
    expect(streetFrontage(plot,b)?.preset, b.code).toBe(preset);
    act(() => {
      useAppStore.setState({selectedPlot:plot.plot, selectedBuildingCode:b.code, cameraPreset:preset, travelPace:'walk', terrainMode});
      root.render(createElement(CameraRig,{key:b.id,meta,p1961:data}));
    });
    tick(2);
    const eye = camera.position, gaze = camera.getWorldDirection(new Vector3());
    expect(eye.y).toBeCloseTo(surface.cameraFloor(eye,controls.target),7);
    expect(eye.y-surface.groundY(eye.x,eye.z)).toBeGreaterThanOrEqual(2.2-1e-8);
    const box = new Box3();
    for (const v of b.volumes.filter(v => v.kind === 'unit_slab')) {
      box.expandByPoint(new Vector3(v.u0,v.y0,-v.v1)); box.expandByPoint(new Vector3(v.u1,v.y1,-v.v0));
    }
    const center = box.getCenter(new Vector3()).applyAxisAngle(new Vector3(0,1,0),b.angle_rad)
      .add(new Vector3(b.center_local[0],0,-b.center_local[1]));
    const range = Math.hypot(center.x-eye.x,center.z-eye.z);
    const aimed = eye.clone().addScaledVector(gaze,range/Math.hypot(gaze.x,gaze.z));
    expect(aimed.x).toBeCloseTo(center.x,7); expect(aimed.z).toBeCloseTo(center.z,7);
    expect(aimed.y).toBeGreaterThan(b.datum_00_asl_m);
    expect(aimed.y).toBeLessThan(b.roof_peak_asl_m);
    // Independent check against the unsimplified archived statutory outlines (not the helper's rings).
    center.y = 0;
    for (const road of cells.filter(c => c.num === '501' || c.num === '502')) {
      const ring = road.geometry_local.coordinates[0];
      let crossings = 0, nearest = Infinity;
      for (let i=1; i<ring.length; i++) {
        const [x0,n0] = ring[i-1], [x1,n1] = ring[i];
        if ((n0 > -eye.z) !== (n1 > -eye.z) && eye.x < x0+(x1-x0)*(-eye.z-n0)/(n1-n0)) crossings++;
        const edge = new Line3(new Vector3(x0,0,-n0),new Vector3(x1,0,-n1));
        nearest = Math.min(nearest,edge.closestPointToPoint(center,true,new Vector3()).distanceTo(center));
      }
      expect(crossings%2, `${b.code} in cell ${road.num}`).toBe(Number(road.num === cell));
      if (road.num === cell) expect(Math.abs(range-nearest-3)).toBeLessThan(.2);
      else if (plot.plot === '16' || plot.plot === '8') expect(nearest).toBeLessThan(range-3);
      else expect(nearest).toBeGreaterThan(range-3);
    }
  }
});

it('matches a selected twin, falls back to its apartment or first building, and retains fixed views without a plot', () => {
  const twins = project.plots[0], [a,b] = twins.buildings, aptB = twins.apartments.find(s => s.building === b.code)!;
  const frontage = (code: string | null, id: string | null) => streetFrontage(twins,streetBuilding(twins,code,id))!;
  const first = frontage(null,null), second = frontage(null,aptB.id);
  expect(Math.hypot(second.x-first.x,second.z-first.z)).toBeGreaterThan(30);
  expect(frontage(a.code,aptB.id)).toEqual(first);
  expect(frontage('absent',aptB.id)).toEqual(second);
  expect(frontage('absent','stale')).toEqual(first);
  expect(streetFrontage(undefined,streetBuilding(undefined,b.code,aptB.id))).toBeNull();
  mountShippedTerrain();
  for (const preset of ['street5_eye','street3_eye'] as const) {
    act(() => useAppStore.getState().setCameraPreset(preset)); tick(100);
    const {pos,target} = meta.camera_presets[preset];
    expect(camera.position.x).toBeCloseTo(pos[0],7); expect(camera.position.z).toBeCloseTo(pos[2],7);
    const gaze = new Vector3(...target).sub(new Vector3(...pos)).normalize();
    expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
  }
});

it('offers Plot 16 the Street 5 view on the far side of open-space 414, not the closer Street 3', () => {
  const plot = project.plots.find(p => p.plot === '16')!;
  const cells: {num:string; geometry_local:{coordinates:[number,number][][]}}[] =
    JSON.parse(readFileSync(resolve('pipeline','garage-frontages.json'),'utf8')).cells;
  const green = cells.find(c => c.num === '414')!.geometry_local.coordinates[0];
  published = shipped;
  act(() => {
    useAppStore.setState({lang:'en',selectedPlot:plot.plot});
    root.render(createElement(Fragment,null,createElement(CameraRig,{meta,p1961:project}),createElement(TopBar,{isMobile:false})));
  });
  const button = host.querySelector<HTMLButtonElement>('header nav button[aria-label="Street 5"]')!;
  expect(button.title).toContain('not an access route');
  act(() => button.click()); tick(100);
  expect(useAppStore.getState().cameraPreset).toBe('street5_eye');
  const gaze = camera.getWorldDirection(new Vector3());
  expect(gaze.x).toBeGreaterThan(.8);
  const crossings: number[] = [];
  for (let i=1; i<green.length; i++) {
    const [x0,n0] = green[i-1], [x1,n1] = green[i];
    if ((n0 > -camera.position.z) !== (n1 > -camera.position.z)) {
      crossings.push(x0+(x1-x0)*(-camera.position.z-n0)/(n1-n0));
    }
  }
  expect(crossings).toHaveLength(2);
  expect(camera.position.x).toBeLessThan(Math.min(...crossings));
  expect(plot.centroid_3js[0]).toBeGreaterThan(Math.max(...crossings));
});

it('settles a cold Street start on the loaded surface and reframes when the selected twin changes', () => {
  const plot = project.plots[0], [a,b] = plot.buildings;
  const draw = () => root.render(createElement(CameraRig,{key:'cold-street',meta,p1961:project}));
  published = new Map();
  act(() => {
    useAppStore.getState().selectPlot(plot.plot,plot.apartments.find(s => s.building === b.code)!.id);
    useAppStore.getState().setCameraPreset('street5_eye'); draw();
  });
  tick(2);
  const loadingY = camera.position.y;
  published = shipped;
  act(draw); tick(120);
  const station = (p: typeof plot, building: typeof a) => {
    const f = streetFrontage(p,building)!;
    expect(camera.position.x).toBeCloseTo(f.x,7); expect(camera.position.z).toBeCloseTo(f.z,7);
    expect(camera.position.y).toBeCloseTo(real.cameraFloor(camera.position,controls.target),7);
  };
  station(plot,b);
  expect(camera.position.y).toBeLessThan(loadingY-20);
  act(() => useAppStore.getState().selectBuildingCode(a.code)); tick(120);
  station(plot,a);
  const plot16 = project.plots.find(p => p.plot === '16')!;
  act(() => {
    useAppStore.getState().selectPlot(plot16.plot);
    useAppStore.getState().setCameraPreset('street3_eye'); // A stale generic request still uses the plot frontage.
  });
  expect(useAppStore.getState().cameraPreset).toBe('street5_eye');
  tick(120); station(plot16,plot16.buildings[0]);
});

it('follows a sustained descending and ascending grade in Walk, but retains deliberate altitude and Fly height', () => {
  const start = () => {
    camera.position.set(9,115,0); controls.target.set(-11,113,0);
    const dy = index.cameraFloor(camera.position,controls.target)-camera.position.y;
    camera.position.y += dy; controls.target.y += dy; controls.update();
  };
  start();
  const y = camera.position.y, gaze = camera.getWorldDirection(new Vector3());
  act(() => useAppStore.getState().setTravelPace('walk'));
  let prev = y;
  const follow = (direction: 1 | -1) => {
    expect(camera.position.y-prev).toBeCloseTo(direction*1.8/60,7); prev = camera.position.y;
    expect(prev).toBeCloseTo(index.cameraFloor(camera.position,controls.target),7);
    expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
  };
  key('keydown','KeyW'); tick(240,() => follow(-1)); key('keyup','KeyW');
  expect(camera.position.y).toBeCloseTo(y-7.2,7);
  act(() => useAppStore.getState().setNavigationHeld('back',true));
  tick(240,() => follow(1));
  act(() => useAppStore.getState().setNavigationHeld('back',false));
  act(() => useAppStore.getState().triggerCameraAction('altitudeUp')); tick(100);
  key('keydown','KeyW'); tick(120); key('keyup','KeyW');
  expect(camera.position.y).toBeCloseTo(y+16,7);
  start(); act(() => useAppStore.getState().setTravelPace('fly'));
  key('keydown','KeyW'); tick(30); key('keyup','KeyW');
  expect(9-camera.position.x).toBeGreaterThan(6);
  expect(camera.position.y).toBeCloseTo(y,7);
  expect(camera.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-7);
});

it('eases off a steep Walk seam rather than dropping in a single frame, and Fly cancels settling', () => {
  camera.position.set(15,202.2,0); controls.target.set(-5,202.2,0); controls.update();
  act(() => useAppStore.getState().setTravelPace('walk'));
  let prev = camera.position.y;
  const bounded = () => {
    expect(prev-camera.position.y).toBeLessThanOrEqual(.1+1e-8);
    expect(camera.position.y).toBeGreaterThanOrEqual(index.cameraFloor(camera.position,controls.target)-1e-8);
    prev = camera.position.y;
  };
  key('keydown','KeyW'); tick(100,bounded); key('keyup','KeyW');
  const stop = camera.position.clone();
  expect(stop.y).toBeLessThan(200);
  tick(30,bounded);
  expect(camera.position.x).toBeCloseTo(stop.x,8);
  expect(camera.position.y).toBeCloseTo(stop.y-3,8);
  act(() => useAppStore.getState().setTravelPace('fly')); tick(30);
  expect(camera.position.y).toBeCloseTo(stop.y-3,8);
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
