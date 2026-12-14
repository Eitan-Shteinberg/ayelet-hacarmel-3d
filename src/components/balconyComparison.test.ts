import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, forwardRef, Fragment, useImperativeHandle, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, PerspectiveCamera, Quaternion, Vector3, type Object3D } from 'three';
import { OrbitControls } from 'three-stdlib';
import { registerCityFaces } from '../lib/cityEvidence';
import { requiredOccluders } from '../lib/coast';
import { usePlanningRecords, type PlanningRecords } from '../lib/approvedNearby';
import { SightlineAnalyzer } from '../scene/SightlineAnalyzer';
import { CameraRig } from '../scene/CameraRig';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data, SceneMetadata } from '../types';
import { BalconyHud } from './BalconyHud';
import { PlotInspectorCard } from './PlotInspectorCard';
import { PlotPicker } from './PlotPicker';

const load = (name: string) => JSON.parse(readFileSync(resolve('public', 'data', name+'.json'), 'utf8'));
const p1961: Project1961Data = load('project1961-architecture'), p1960: Project1961Data = load('project1960-architecture');
const meta: SceneMetadata = load('scene-metadata');
const plots = [...p1961.plots, ...p1960.plots], project = { ...p1961, plots };
const a = p1961.plots[0].apartments[0], b = p1960.plots[0].apartments[0];
const get = useAppStore.getState;

let camera: PerspectiveCamera, controls: OrbitControls, frame: (s: unknown, dt: number) => void;
let roots: Map<string, Object3D>, root: Root, host: HTMLElement;
vi.mock('@react-three/fiber', () => ({
  useThree: () => ({ camera,size:{width:426,height:600} }), useFrame: (cb: typeof frame) => { frame = cb; },
}));
vi.mock('../scene/Occluders', () => ({ useOccluderRoots: () => roots }));
vi.mock('@react-three/drei', () => ({
  Line: ({color,dashed}: {color:string; dashed:boolean}) => h('i',{'data-ray-color':color,'data-dashed':String(dashed)}),
  OrbitControls: forwardRef<OrbitControls, Pick<OrbitControls, 'minDistance'|'maxDistance'|'minPolarAngle'|'maxPolarAngle'>>(
    ({ minDistance, maxDistance, minPolarAngle, maxPolarAngle }, ref) => {
      useImperativeHandle(ref, () => controls);
      useLayoutEffect(() => { Object.assign(controls, { minDistance, maxDistance, minPolarAngle, maxPolarAngle, enableDamping: true }); },
        [minDistance, maxDistance, minPolarAngle, maxPolarAngle]);
      return null;
    }),
}));

function button(name: string) {
  const found = [...host.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') ?? x.textContent) === name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
const tap = (name: string) => act(() => button(name).click());
const tick = () => act(() => { controls.update(); frame({ camera, clock: { elapsedTime: 1 } }, 1/60); });
function expectPose(q: Quaternion, eye: number[]) {
  expect(camera.position.toArray()).toEqual(eye);
  const sign = camera.quaternion.dot(q) < 0 ? -1 : 1;
  expect(Math.hypot(...camera.quaternion.toArray().map((n,i) => n-sign*q.toArray()[i]))).toBeLessThan(1e-11);
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useAppStore.setState({ ...useAppStore.getInitialState(), planMode: 'base_2019', activeProject: '1961', lang: 'en', chooserOpen: false });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  roots = new Map();
  camera = new PerspectiveCamera(46, .71, .6, 25000);
  controls = new OrbitControls(camera);
});
afterEach(() => {
  act(() => root.unmount());
  controls.dispose(); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  vi.unstubAllGlobals();
});

it('offers a direction-aware Back, real optical stops and a compact mobile summary that never reports missing evidence as zero', async () => {
  get().selectPlot(a.plot,a.id); get().setCameraPreset('east_to_sea'); get().selectApt(a.id,true);
  await act(async () => {root.render(h(Fragment,null,h(CameraRig,{meta,p1961:project}),h(BalconyHud,{p1961:project,isMobile:true})));});
  await act(async () => {await vi.dynamicImportSettled();});
  const summary = host.querySelector<HTMLElement>('.balcony-mobile-status summary')!;
  expect(summary.querySelector('.lucide-chevron-down')).not.toBeNull();
  expect(summary.getAttribute('aria-label')).toContain('60 m: No estimate; 500 m: No estimate');
  expect(summary.textContent).not.toContain('0/7');
  expect(button('Back · Exit Balcony View').querySelector('.lucide-arrow-left')).not.toBeNull();
  for (let i=0;i<8;i++) tap('Zoom in');
  expect(button('Zoom in').disabled).toBe(true); expect(camera.fov).toBe(28);
  for (let i=0;i<12;i++) tap('Zoom out');
  expect(button('Zoom out').disabled).toBe(true); expect(camera.fov).toBe(56);
  tap('Reset zoom to 1×'); expect(camera.fov).toBe(46);
  expect(camera.position.toArray()).toEqual(a.balcony_world_3js);
  act(() => get().setSightline({aptId:a.id,clearRays:0,totalRays:7,verdict:'blocked',rays:[],treesChecked:false,
    treesInClearRays:0,nearestBlockerDistM:null,blockerSummary:null,coastDistanceKm:2}));
  expect([...summary.querySelectorAll('i')].map(i=>i.dataset.verdict)).toEqual(['unavailable','unavailable']);
  act(() => get().setSightline({...get().sightline!,clearRays:5,verdict:'partial'}));
  expect(summary.getAttribute('aria-label')).not.toContain('5/7');
  expect(host.querySelector('.sea-readout')?.closest('details')?.querySelector('summary')?.textContent).toBe('What if? · visible layers');
  act(() => summary.click()); expect(summary.closest('details')?.open).toBe(true);
  act(() => { get().setTerrainMode('existing'); get().setLang('he'); });
  expect(summary.querySelector('i')?.dataset.verdict).toBe('unavailable');
  const back = button('חזרה · יציאה ממבט המרפסת');
  expect(back.querySelector('.lucide-arrow-right')).not.toBeNull(); expect(back.textContent).toBe('חזרה');
  act(() => back.click());
  expect(get()).toMatchObject({cameraPreset:'east_to_sea',selectedPlot:a.plot,selectedAptId:a.id,toolsOpen:true});
});

it('uses supported mobile system Back for the pin manager, deck details and finally the balcony, without adding history', async () => {
  const watchers = new Set<EventTarget>();
  vi.stubGlobal('CloseWatcher',class extends EventTarget {
    constructor(){super(); watchers.add(this);}
    destroy(){watchers.delete(this);}
  });
  const back = () => {
    expect(watchers.size).toBe(1);
    const [watcher] = watchers;
    watchers.delete(watcher);
    act(() => {watcher.dispatchEvent(new Event('close'));});
  };
  const prev = location.href;
  get().selectPlot(a.plot,a.id); get().selectApt(a.id,true);
  await act(async () => root.render(h(BalconyHud,{p1961:project,isMobile:true})));
  const status = host.querySelector<HTMLDetailsElement>('.balcony-mobile-status')!;
  act(() => status.querySelector('summary')!.click());
  tap('Manage balcony comparison');
  back();
  expect(button('Manage balcony comparison').getAttribute('aria-expanded')).toBe('false');
  expect(status.open).toBe(true);
  back();
  expect(status.open).toBe(false);expect(document.activeElement).toBe(status.querySelector('summary'));
  expect(get().cameraPreset).toBe('balcony_west');
  back();
  expect(get()).toMatchObject({selectedAptId:a.id,toolsOpen:true,toolsTab:'plots'});
  expect(get().cameraPreset.startsWith('balcony')).toBe(false);
  expect(watchers.size).toBe(0);
  expect(location.href).toBe(prev);
});

it('chooses real floors through the mobile picker and carries the live rolled gaze through browsing and repeated cross-project switches', () => {
  act(() => root.render(h(Fragment, null,
    h(CameraRig, { meta, p1961: project }), h(BalconyHud, { p1961: project, isMobile: true }),
    h(PlotInspectorCard, { p1961, p1960, isMobile: true }), h(PlotPicker, { p1961, p1960, isMobile: true }))));
  tap(`Plot ${a.plot} · 1961`); tap(a.label_en);
  tap(`Save A: ${a.label_en}`); tap('Balcony View'); tap('Turn around · toward the apartment');
  camera.rotation.set(.21, -1.32, .13, 'YXZ');
  controls.target.set(0,0,-.45).applyQuaternion(camera.quaternion).add(camera.position);
  tap('Zoom in'); expect(camera.fov).toBeLessThan(46);
  const savedFov = camera.fov;
  camera.updateMatrixWorld();
  const original = camera.quaternion.clone();
  act(() => { get().setSunHour(16.375); get().setVisibilityMode('hazy'); });
  tap('Manage balcony comparison'); tap('Choose plot / floor · both projects');
  tap(`Plot ${b.plot} · 1960`); tap(b.label_en);
  tick(); // The free camera is already leaving the original balcony.
  tap(`Save B: ${b.label_en}`); tap(`View B: ${b.label_en}`);
  expectPose(original, b.balcony_world_3js); tick(); expectPose(original, b.balcony_world_3js);
  act(() => get().setActiveProject('1960'));
  // Leave some inertial rotation in the real orbit controller just before switching.
  controls.setAzimuthalAngle(controls.getAzimuthalAngle()+.22);
  const live = camera.quaternion.clone();
  for (let i=0; i<12; ++i) {
    tap(`View A: ${a.label_en}`); tick(); expectPose(live, a.balcony_world_3js);
    expect(get().activeProject).toBe('1961');
    tap(`View B: ${b.label_en}`); tick(); expectPose(live, b.balcony_world_3js);
  }
  expect(camera.fov).toBe(savedFov); expect(camera.zoom).toBe(1);
  expect(get()).toMatchObject({ activeProject:'1960', selectedPlot:b.plot, selectedBuildingCode:b.building,
    selectedAptId:b.id, cameraPreset:'balcony_east', sunHour:16.375, visibilityMode:'hazy' });
  expect(button(`View B: ${b.label_en}`).getAttribute('aria-pressed')).toBe('true');
  tap('Back · Exit Balcony View');
  expect(host.querySelector('.balcony-hud')).toBeNull();
  expect(get().selectedAptId).toBe(b.id);
  expect(document.activeElement).toBe(button('Balcony View'));
  expect(camera.up.toArray()).toEqual([0,1,0]);
});

it('applies phone motion through the real orbit rig without moving either saved eye, then releases it to manual drag', async () => {
  vi.stubGlobal('DeviceOrientationEvent', class {});
  get().saveComparisonSlot('A',a); get().saveComparisonSlot('B',b); get().showComparisonSlot('A',plots);
  await act(async () => {root.render(h(Fragment,null,h(CameraRig,{ meta,p1961:project,isMobile:true }),h(BalconyHud,{p1961:project,isMobile:true})));});
  await act(async()=>{await vi.dynamicImportSettled();});
  const sample = (alpha: number) => act(() => { window.dispatchEvent(Object.assign(new Event('deviceorientation'),{ alpha,beta:90,gamma:0 })); });
  const before = camera.getWorldDirection(new Vector3());
  await act(async () => button('Motion look').click()); sample(0); tick(); sample(27);
  for (let i = 0; i < 20; i++) { tick(); expect(camera.position.toArray()).toEqual(a.balcony_world_3js); }
  expect(before.angleTo(camera.getWorldDirection(new Vector3()))).toBeGreaterThan(.2);
  tap(`View B: ${b.label_en}`); sample(42);
  for (let i = 0; i < 12; i++) { tick(); expect(camera.position.toArray()).toEqual(b.balcony_world_3js); }
  act(() => controls.dispatchEvent({type:'start'})); expect(button('Motion look').getAttribute('aria-pressed')).toBe('false');
  const manual = camera.quaternion.clone(); sample(87); tick(); expectPose(manual,b.balcony_world_3js);
});

it('invalidates old evidence atomically and reports the active deck’s own seven water rays, crowns and city height evidence', () => {
  get().saveComparisonSlot('A',a); get().saveComparisonSlot('B',b); get().showComparisonSlot('A',plots);
  for (const key of requiredOccluders(get().layers,'proposed')) roots.set(key, new Group());
  const box = new Mesh(new BoxGeometry(1,10,10));
  box.position.fromArray(b.balcony_world_3js); box.position.x -= 3;
  roots.get('osm-instances')!.add(box);
  registerCityFaces(box,[{first_wall_triangle:0,wall_triangles:12,first_roof_triangle:0,roof_triangles:0,height_source:'class_prior'}],false);
  const [x,y,z] = a.balcony_world_3js;
  act(() => root.render(h(Fragment, null, h(SightlineAnalyzer,{p1961:project, coast:[[-1500,-1200],[-1500,1200]], trees:[[x,y-3,z,3,5,0]]}),
    h(BalconyHud,{p1961:project}))));
  const readout = () => host.querySelector('.sea-readout')?.textContent;
  expect(readout()).toContain('7/7 open to sea'); expect(readout()).toContain('Crowns on clear path');
  const transitions: unknown[] = [];
  const unsub = useAppStore.subscribe((s,prev) => {
    if (s.selectedAptId !== prev.selectedAptId) transitions.push([s.sightline, s.sightlineFrame]);
  });

  try {
    act(() => get().setSightlineFrame(7));
    tap(`View B: ${b.label_en}`);
    expect(readout()).toContain('0/7 open to sea'); expect(readout()).toContain('Estimated roof height');
    expect(readout()).not.toContain('Crowns on clear path');
    tap(`View A: ${a.label_en}`);
    expect(readout()).not.toContain('Estimated roof height'); expect(readout()).toContain('Crowns on clear path');
    expect(transitions).toEqual([[null,null],[null,null]]);
    act(() => get().toggleLayer('trees'));
    expect(readout()).toContain('Crowns not checked'); expect(readout()).not.toContain('Crowns on clear path');
    act(() => get().setTerrainMode('existing'));
    expect(readout()).toBeUndefined(); expect(get().sightline).toBeNull();
  } finally { unsub(); box.geometry.dispose(); }
});

it('opens the optional check from the balcony and distinguishes the crossing lines on the map without changing the view measurement', () => {
  get().saveComparisonSlot('A',a); get().showComparisonSlot('A',plots);
  for (const key of requiredOccluders(get().layers,'proposed')) roots.set(key,new Group());
  const [x,y,z] = a.balcony_world_3js;
  const records:PlanningRecords = load('approved-nearby');
  const cell = records.statutory[0];
  const near = {...records,statutory:[{...cell,outline_xyz:[
    [x-8,y-10,z-15],[x-9,y-10,z-15],[x-9,y-10,z+15],[x-8,y-10,z+15],
  ] as typeof cell.outline_xyz,other_rings_xyz:undefined,max_asl_m:undefined,height_m_above_designated_entrance:30}]};
  act(() => root.render(h(Fragment,null,h(SightlineAnalyzer,{p1961:project,coast:[[-1500,-1200],[-1500,1200]],trees:null}),h(BalconyHud,{p1961:project}))));
  try {
    const baseline = get().sightline!, toggle = host.querySelector<HTMLInputElement>('.sea-readout input')!;
    act(() => get().setSightlineFrame(13));
    act(() => toggle.click());
    expect(get().sightline!.futureRisk).toBeNull(); expect(get().toolsOpen).toBe(false);
    act(() => usePlanningRecords.setState({data:near}));
    expect(get().sightline!.futureRisk).toMatchObject({crossingClearRays:7,plans:[cell.plan]});
    expect(host.querySelectorAll('.sea-bars i[data-future=true][data-clear=true]').length).toBe(7);
    expect(get().sightline!.rays).toBe(baseline.rays); expect(get().sightlineFrame).toBe(13);
    act(() => get().setLang('he')); expect(host.querySelector('.sea-readout')!.textContent).toContain('קווים פתוחים כיום');
    act(() => get().setCameraPreset('west_uphill'));
    const strokes = () => [...host.querySelectorAll<HTMLElement>('[data-ray-color]')];
    const crossing = strokes(); expect(crossing).toHaveLength(7);
    expect(crossing.every(s => s.dataset.dashed === 'true')).toBe(true);
    const color = crossing[0].dataset.rayColor;
    act(() => get().setFutureSightlineRisk(false));
    expect(strokes().every(s => s.dataset.dashed === 'false' && s.dataset.rayColor !== color)).toBe(true);
    expect(get().sightline).toEqual(baseline);
  } finally { act(() => usePlanningRecords.setState({data:null,error:false})); }
});

it('never substitutes an unavailable deck; supports Hebrew replace/clear and forgets the pair on scenario change', () => {
  const other = p1961.plots[0].apartments[1];
  get().setLang('he'); get().saveComparisonSlot('A',a); get().saveComparisonSlot('B',b);
  get().selectPlot(other.plot,other.id);
  const missing1960 = {...p1960, plots:[]};
  act(() => root.render(h(PlotInspectorCard,{p1961,p1960:missing1960,isMobile:true})));
  expect(button('הצגת B: לא זמינה').disabled).toBe(true);
  get().showComparisonSlot('B',p1961.plots);
  expect(get().selectedAptId).toBe(other.id);
  tap('ניהול השוואת מרפסות'); tap(`החלפת B: ${other.label_he}`);
  expect(get().comparisonSlots.B?.aptId).toBe(other.id);
  tap('ניקוי A'); expect(get().comparisonSlots.A).toBeNull();
  tap(`הצגת B: ${other.label_he}`); act(() => get().setPlanMode('sheves_2026'));
  expect(get()).toMatchObject({ comparisonSlots:{A:null,B:null}, selectedAptId:null, sightline:null, sightlineFrame:null,
    cameraPreset:'west_uphill', comparisonTrip:null });
});

it('freezes a running sunset at its displayed hour on save, same-slot activation and A/B switches', () => {
  const startSweep = () => { get().toggleSunsetPlayback(); get().advanceSunsetPlayback(310); return get().sunHour; };
  const frozen = (hour:number) => {
    expect(get().sunsetPlayback).toBe('paused');
    for (let i=0;i<12;i++) get().advanceSunsetPlayback(100);
    expect(get().sunHour).toBe(hour);
  };
  const saved=startSweep(); get().saveComparisonSlot('A',a); frozen(saved);
  get().saveComparisonSlot('B',b); get().showComparisonSlot('A',plots);
  const same=startSweep(); get().showComparisonSlot('A',plots); frozen(same);
  const switched=startSweep(); get().showComparisonSlot('B',plots); frozen(switched);
  get().showComparisonSlot('A',plots); frozen(switched);
  get().setLightingMood('day'); expect(get().sunHour).toBe(13.5);
});
