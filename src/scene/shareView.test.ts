import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, forwardRef, StrictMode, useImperativeHandle, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { OrbitControls } from 'three-stdlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SceneMetadata, Project1961Data } from '../types';
import type { CameraPose } from '../lib/cameraPose';

// Real App, URL bootstrap, pin directory, camera and orbit controller; no renderer or GL context.
let Rig: typeof import('./CameraRig')['CameraRig'], App: typeof import('../App')['App'];
let frame: (_: unknown, dt: number) => void, camera: PerspectiveCamera, ctrl: OrbitControls;
let controlsReady: boolean, roots: Map<string,Object3D>, root: Root | undefined, host: HTMLDivElement;
let sceneProjects: [Project1961Data, Project1961Data];
vi.mock('./SceneCanvas', () => ({
  SceneCanvas: ({meta,p1961,p1960,combinedProjects,onCoreMounted}: {meta:SceneMetadata; p1961:Project1961Data; p1960:Project1961Data; combinedProjects:Project1961Data; onCoreMounted:()=>void}) => {
    sceneProjects = [p1961,p1960];
    useLayoutEffect(() => {if(roots.has('site-proposed')) onCoreMounted();},[onCoreMounted, roots]);
    return h(Rig, {meta,p1961:combinedProjects});
  },
}));
vi.mock('../components/PlotInspectorCard', () => ({PlotInspectorCard:() => null}));
vi.mock('../components/ProvenanceModal', () => ({ProvenanceModal:() => null}));
vi.mock('../components/PlotBadgesOverlay', () => ({PlotBadgesOverlay:() => null}));
vi.mock('../components/NavigationHud', () => ({NavigationHud:() => null}));
vi.mock('@react-three/fiber', () => ({useThree:() => ({camera,size:{width:Math.round(600*camera.aspect),height:600}}), useFrame:(cb:typeof frame) => { frame = cb; }}));
vi.mock('./Occluders', () => ({useOccluderRoots:() => roots}));
vi.mock('@react-three/drei', () => ({
  OrbitControls: forwardRef<OrbitControls,Pick<OrbitControls,'minDistance'|'maxDistance'|'minPolarAngle'|'maxPolarAngle'>>(
    ({minDistance,maxDistance,minPolarAngle,maxPolarAngle}, ref) => {
      useImperativeHandle(ref, () => controlsReady ? ctrl : null!, [controlsReady]);
      useLayoutEffect(() => { Object.assign(ctrl,{minDistance,maxDistance,minPolarAngle,maxPolarAngle,enableDamping:true,dampingFactor:.09}); },
        [minDistance,maxDistance,minPolarAngle,maxPolarAngle]);
      return null;
    }),
}));

const read = (file:string) => JSON.parse(readFileSync(resolve('public','data',file),'utf8'));
const files = new Map<string,unknown>(['scene-metadata.json','project1961-architecture.json','project1960-architecture.json',
  'local-wayfinding.json','local-wayfinding-geometry.json'].map(name => [name,read(name)]));
const floor = new Mesh(new PlaneGeometry(120,120).rotateX(-Math.PI/2).translate(0,100,0));
function readyTerrain() { return new Map<string,Object3D>([['site-proposed',floor],['terrain-regional',floor]]); }
function gate() {
  let release!: () => void;
  const wait = new Promise<void>(r => {release = r;});
  return {wait,release};
}
const writes = vi.fn<(url:string)=>Promise<void>>();
let previousClipboard: PropertyDescriptor | undefined;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia', () => ({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  vi.stubGlobal('localStorage',{getItem:() => null, setItem:vi.fn()});
  previousClipboard = Object.getOwnPropertyDescriptor(navigator,'clipboard');
  Object.defineProperty(navigator,'clipboard',{value:{writeText:writes.mockReset().mockResolvedValue()},configurable:true});
  host = document.body.appendChild(document.createElement('div'));
});
function close() { if (root) {act(() => root!.unmount()); root = undefined; ctrl.dispose();} }
afterEach(() => {
  close(); host.remove();
  if (previousClipboard) Object.defineProperty(navigator,'clipboard',previousClipboard); else Reflect.deleteProperty(navigator,'clipboard');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  history.replaceState(null,'','/');
});
const render = () => act(() => root!.render(h(StrictMode,null,h(App))));
async function boot(path:string, aspect:number, delayed?:{architecture:Promise<void>;directory:Promise<void>}) {
  close(); vi.resetModules(); history.replaceState(null,'',path);
  camera = new PerspectiveCamera(46,aspect,.6,25000); ctrl = new OrbitControls(camera);
  controlsReady = !delayed; roots = delayed ? new Map() : readyTerrain();
  vi.stubGlobal('fetch', async (url:string) => {
    const name = url.split('/').pop()!;
    if (name.startsWith('project1960')) await delayed?.architecture; // The other project can finish first.
    if (name.startsWith('local-wayfinding')) await delayed?.directory;
    return {ok:true,json:async () => files.has(name)?files.get(name):name==='apartment-views.json'?read(name):[]};
  });
  const [rig, app, {useAppStore}] = await Promise.all([
    import('./CameraRig'), import('../App'), import('../store/useAppStore'),
  ]);
  Rig=rig.CameraRig; App=app.App;
  root = createRoot(host);
  await act(async () => root!.render(h(StrictMode,null,h(App))));
  await act(async()=>{await vi.dynamicImportSettled();});
  return useAppStore;
}
const tick = (count = 1) => act(() => {
  for (let i=0;i<count;i++) {if (controlsReady) ctrl.update(); frame(null,1/60);}
});
const byLabel = (label:string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
function expectSamePose(pose:CameraPose) {
  expect(camera.position.distanceTo(new Vector3(...pose.eye))).toBeLessThan(.002);
  expect(ctrl.target.distanceTo(new Vector3(...pose.target))).toBeLessThan(.002);
  expect(camera.fov).toBeCloseTo(pose.fov,3);
}

it('opens both expanded building sets, and shares the statutory sets only when selected', async () => {
  const store = await boot('/',1.5);
  const slotCounts = () => sceneProjects.map(p => p.plots.reduce((sum,plot) => sum + plot.apartments.length,0));
  const floors1960 = () => new Set(sceneProjects[1].plots.flatMap(plot => plot.buildings.map(b => b.floors)));
  expect(store.getState()).toMatchObject({activeProject:'both',planMode:'sheves_2026'});
  expect(slotCounts()).toEqual([107,190]);
  expect(floors1960()).toEqual(new Set([9]));
  expect(new URLSearchParams(location.search).get('plan')).toBe('sheves');
  act(() => store.getState().setPlanMode('base_2019'));
  expect(slotCounts()).toEqual([90,160]);
  expect(floors1960()).toEqual(new Set([8]));
  expect(new URLSearchParams(location.search).get('plan')).toBe('base');
},15000); // Includes the first cold import of the complete app, like the cold-restore test below.

it('does not render a substitute deck or change the address while resolving a legacy apartment after both catalogs', async () => {
  const base = (files.get('project1960-architecture.json') as Project1961Data).plots.find(p => p.plot === '33')!;
  const apt = base.apartments.find(a => a.building === '33B' && a.wing === 'S')!;
  const q = `?lang=en&apt=${apt.id}&wing=S&view=balcony_east`, architecture = gate();
  const store = await boot(q,1.4,{architecture:architecture.wait,directory:Promise.resolve()});
  expect(store.getState()).toMatchObject({catalogLinkStatus:'pending',selectedAptId:null,selectedPlot:null});
  expect(host.querySelector('header,.balcony-hud')).toBeNull();
  expect(location.search).toBe(q);
  await act(async () => architecture.release());
  await act(async () => vi.dynamicImportSettled());
  expect(store.getState()).toMatchObject({catalogLinkStatus:'ready',selectedAptId:apt.id,selectedPlot:apt.plot,
    selectedBuildingCode:'33B',activeProject:'1960',planMode:'base_2019',cameraPreset:'balcony_east'});
  expect(new URLSearchParams(location.search).get('plan')).toBe('base');
});

it('keeps an invalid link intact with bilingual recovery, discarding the bad identity and its camera only on deliberate recovery', async () => {
  const q = '?project=1960&plot=33&apt=p33-33b-f01-n&building=33A&plan=base&view=balcony_west&pose=12,100,20,12,100,-30,54';
  const store = await boot(q,1.4);
  expect(store.getState()).toMatchObject({catalogLinkStatus:'unidentified',selectedAptId:null,selectedPlot:null,pendingSharedPose:null});
  expect(host.querySelector('header,.balcony-hud')).toBeNull();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('לא נבחרה דירה חלופית');
  act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'English')!.click());
  expect(host.querySelector('[role=alert]')?.textContent).toContain('No substitute apartment was selected');
  expect(location.search).toBe(q);
  await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Choose a plot and apartment')!.click());
  await act(async () => vi.dynamicImportSettled());
  expect(store.getState()).toMatchObject({catalogLinkStatus:'ready',selectedPlot:null,selectedAptId:null,toolsOpen:true,
    planMode:'base_2019',activeProject:'1960',cameraPreset:'focus_1960'});
  const query = new URLSearchParams(location.search);
  for (const key of ['apt','building','pose','plot']) expect(query.has(key)).toBe(false);
  expect(query.get('plan')).toBe('base');
});

it('copies a panned/orbited Top Map and verified pin, then cold-restores once after delayed data and controls on a portrait screen', async () => {
  const project = files.get('project1961-architecture.json') as Project1961Data;
  const apt = project.sheves_scenario!.plots[0].apartments[0].id;
  const sender = await boot(`/explorer/?project=both&lang=en&plot=1&apt=${apt}&plan=sheves&style=zoning&sat=0&season=winter&hour=9.25&vis=hazy&unrelated=private#unrelated`,1.8);
  act(() => byLabel('Top Map').click()); tick(4);
  const historyWrites = vi.spyOn(history,'replaceState');
  act(() => {
    ctrl.dispatchEvent({type:'start',target:ctrl});
    const pan = new Vector3(27,8,-39);
    camera.position.add(pan); ctrl.target.add(pan); ctrl.setAzimuthalAngle(1.02);
    camera.fov = 58; camera.updateProjectionMatrix();
  });
  tick(6);
  expect(historyWrites).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>('#nearby-open-map')!.click());
  await act(async()=>{await vi.dynamicImportSettled();});
  const place = (files.get('local-wayfinding.json') as {items:{id:string;name_en:string;in_model:boolean}[]}).items.find(p=>p.id==='matam')!;
  expect(place.in_model).toBe(false);
  const pin = [...host.querySelectorAll<HTMLButtonElement>('#nearby-results button')].find(b=>b.textContent?.startsWith(place.name_en))!;
  act(() => pin.click());
  expect(sender.getState().selectedPlaceId).toBe(place.id);
  const actual: CameraPose = {eye:camera.position.toArray(),target:ctrl.target.toArray(),fov:camera.fov};
  await act(async () => byLabel('Copy view link').click());
  const url = new URL(writes.mock.calls[0][0]);
  expect(url.pathname).toBe('/explorer/');
  expect(url.searchParams.get('plan')).toBe('sheves');
  expect(url.searchParams.get('view')).toBe('overview'); expect(url.searchParams.get('pin')).toBe(place.id);
  expect(url.searchParams.get('guide')).toBe('1');
  expect(url.href).not.toContain('private'); expect(url.hash).toBe('');
  expect(location.search).toBe(url.search);

  const architecture = gate(), directory = gate();
  const receiver = await boot(url.pathname+url.search,.48,{architecture:architecture.wait,directory:directory.wait});
  expect(receiver.getState().pendingSharedPose).not.toBeNull();
  expect(host.querySelector('header')).toBeNull();
  await act(async () => architecture.release());
  tick(); expect(receiver.getState().pendingSharedPose).not.toBeNull(); // no controls
  controlsReady = true; render(); tick(); expect(receiver.getState().pendingSharedPose).not.toBeNull(); // no terrain
  roots = readyTerrain(); render(); tick(8);
  expectSamePose(actual); expect(camera.aspect).toBe(.48);
  expect(receiver.getState()).toMatchObject({pendingSharedPose:null, selectedPlaceId:null, cameraPreset:'overview',chooserOpen:false,
    selectedPlot:'1', selectedAptId:apt, activeProject:'both', planMode:'sheves_2026', visualStyle:'zoning',
    satelliteOverlay:false, season:'winter', sunHour:9.25, visibilityMode:'hazy'});
  expect(receiver.getState().nearbyPanelOpen).toBe(false); expect(host.querySelector('#nearby-panel')).toBeNull();
  await act(async () => directory.release());
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(receiver.getState()).toMatchObject({selectedPlaceId:place.id, nearbyPanelOpen:true});
  expect(host.querySelector('.nearby-detail')?.textContent).toContain(place.name_en);
  expect(document.activeElement).toBe(host.querySelector('.nearby-detail'));
  expect(location.search).toBe(url.search);
  act(() => byLabel('Close Nearby').click());
  expect(new URLSearchParams(location.search).get('pose')).toBe(url.searchParams.get('pose'));
  historyWrites.mockClear();
  act(() => { // Top Map is north-up; panning moves a fresh view without rewriting its last snapshot.
    ctrl.dispatchEvent({type:'start',target:ctrl});
    const pan = new Vector3(12,0,-6); camera.position.add(pan); ctrl.target.add(pan);
  });
  tick(6);
  expect(camera.position.distanceTo(new Vector3(...actual.eye))).toBeGreaterThan(1);
  expect(historyWrites).not.toHaveBeenCalled();
  await act(async () => byLabel('Copy view link').click());
  const closed = new URL(writes.mock.calls[1][0]);
  expect(closed.searchParams.has('guide')).toBe(false);
  const next = await boot(closed.search,1.4); tick();
  expect(next.getState()).toMatchObject({selectedPlaceId:place.id, nearbyPanelOpen:false});
},15000);

it('guards an underground eye at the receiver’s FOV/aspect, ignores an unknown pin, and supports one explicit photo alignment', async () => {
  const store = await boot('/?project=both&lang=en&view=overview&pin=unknown&guide=1&pose=12,10,3,44,10,3,94',4);
  tick(3);
  const {readCameraPose,applyCameraPose} = await import('../lib/cameraPose');
  expect(camera.position.x).toBeCloseTo(12,6);
  expect(camera.position.y).toBeGreaterThan(102.2);
  expect(camera.getWorldDirection(new Vector3()).distanceTo(new Vector3(1,0,0))).toBeLessThan(1e-8);
  for (const x of [-1,1]) for (const y of [-1,1]) expect(new Vector3(x,y,-1).unproject(camera).y).toBeGreaterThan(100);
  expect(store.getState()).toMatchObject({selectedPlaceId:null,pendingSharedPin:null,nearbyPanelOpen:false});
  expect(new URLSearchParams(location.search).has('guide')).toBe(false);
  expect(new URLSearchParams(location.search).has('pose')).toBe(true);
  const pose: CameraPose = {eye:[25,180,35],target:[10,169,-80],fov:11.89};
  const historyWrites = vi.spyOn(history,'replaceState');
  expect(applyCameraPose(pose)).toBe(true); tick(6); expectSamePose(pose);
  expect(readCameraPose()?.fov).toBeCloseTo(11.89,8);
  expect(historyWrites).not.toHaveBeenCalled();
});

it('copies the real balcony gaze through the discreet action even when clipboard access fails; the receiver stays on the modeled deck', async () => {
  const project = files.get('project1961-architecture.json') as Project1961Data;
  const apt = project.plots[0].apartments[0];
  const peer = (files.get('project1960-architecture.json') as Project1961Data).plots[0].apartments[0];
  const sender = await boot(`/?project=1961&plot=1&apt=${apt.id}&view=balcony_east&lang=en&plan=base`,.6); tick();
  act(() => sender.getState().setBalconyFov(34));
  ctrl.setAzimuthalAngle(.91); tick(4);
  camera.rotateZ(.71);
  const gaze = camera.getWorldDirection(new Vector3());
  const orientation = camera.quaternion.clone();
  const seq = sender.getState().cameraSeq;
  act(() => { sender.getState().saveComparisonSlot('A',{...apt}); sender.getState().saveComparisonSlot('B',peer); });
  expect(sender.getState().cameraSeq).toBe(seq);
  expect(camera.quaternion.angleTo(orientation)).toBeLessThan(1e-7);
  expect(camera.fov).toBe(34);
  writes.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await act(async () => byLabel('Copy view link').click());
  const field = host.querySelector<HTMLInputElement>('input[readonly]')!;
  expect(field.value).toBe(writes.mock.calls[0][0]);
  const url = new URL(field.value);
  expect(url.searchParams.get('plan')).toBe('base');
  expect(url.searchParams.get('apt')).toBe(apt.id);
  expect(url.searchParams.get('building')).toBe(apt.building);
  expect(url.searchParams.get('wing')).toBe(apt.wing);
  expect(url.searchParams.get('slotA')).toBe(`base,${apt.plot},${apt.id}`);
  expect(url.searchParams.get('slotB')).toBe(`base,${peer.plot},${peer.id}`);
  const fields = url.searchParams.get('pose')!.split(',').map(Number);
  expect(fields).toHaveLength(10);
  expect(fields[6]).toBe(34);
  // A modified share may change gaze, but must never teleport a balcony eye into a building.
  fields[0] += 150; fields[3] += 150;
  url.searchParams.set('pose',fields.join(',')); url.searchParams.delete('plot'); url.searchParams.set('pin','city-hall'); url.searchParams.set('guide','1');
  const receiver = await boot(url.search,1.9); tick(3);
  expect(camera.position.toArray()).toEqual(apt.balcony_world_3js);
  expect(camera.fov).toBe(34);
  expect(camera.getWorldDirection(new Vector3()).angleTo(gaze)).toBeLessThan(.004);
  expect(camera.quaternion.angleTo(orientation)).toBeLessThan(.004);
  expect(receiver.getState()).toMatchObject({selectedPlaceId:null,pendingSharedPin:null, nearbyPanelOpen:false, cameraPreset:'balcony_east', planMode:'base_2019'});
  expect(receiver.getState().comparisonSlots).toEqual(sender.getState().comparisonSlots);
  act(() => receiver.getState().clearComparisonSlot('A'));
  expect(new URLSearchParams(location.search).has('slotA')).toBe(false);
  expect(new URLSearchParams(location.search).get('slotB')).toBe(`base,${peer.plot},${peer.id}`);
  expect(camera.quaternion.angleTo(orientation)).toBeLessThan(.004);
  const next = project.plots[0].apartments[1];
  act(() => receiver.getState().selectApt(next.id,false)); tick(4);
  expect(camera.position.toArray()).toEqual(next.balcony_world_3js);
  expect(camera.quaternion.angleTo(orientation)).toBeLessThan(.004);
  expect(camera.fov).toBe(34);
  act(() => byLabel('Exit Balcony View').click()); tick(180);
  expect(receiver.getState()).toMatchObject({cameraPreset:'focus_1961', selectedPlot:next.plot,selectedAptId:next.id,
    selectedBuildingCode:next.building, toolsOpen:true,toolsTab:'plots',balconyFov:46});
  expect(camera.fov).toBe(46);
  expect(camera.position.distanceTo(new Vector3(...next.balcony_world_3js))).toBeGreaterThan(50);
  expect(camera.up.toArray()).toEqual([0,1,0]);
  act(() => receiver.getState().setPlanMode('sheves_2026'));
  expect(new URLSearchParams(location.search).has('slotB')).toBe(false);
  expect(new URLSearchParams(location.search).has('apt')).toBe(false);
  act(() => receiver.getState().saveComparisonSlot('B',peer));
  expect(receiver.getState().comparisonSlots).toEqual({A:null,B:null});
});
