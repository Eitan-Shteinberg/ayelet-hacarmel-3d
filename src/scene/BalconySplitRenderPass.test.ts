import { act, createElement as h, Fragment, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BoxGeometry, Color, Group, Mesh, PerspectiveCamera, Scene, Vector4, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApartmentSlot, Project1961Data } from '../types';
import { BalconyHud } from '../components/BalconyHud';
import { requiredOccluders, type Coast } from '../lib/coast';
import { registerCameraPose } from '../lib/cameraPose';
import { decodeUrlState } from '../lib/geo';
import { usePlanningRecords, type PlanningRecords } from '../lib/approvedNearby';
import { analyzeSightline } from '../lib/sightline';
import { useAppStore } from '../store/useAppStore';
import { closeSplit, MAX_WIPE, MIN_WIPE, useBalconySplit } from '../store/balconySplit';
import { BalconySplitRenderPass, drawBalconySplit, splitScratch } from './BalconySplitRenderPass';

const a = { id: 'a', plot: '1', building: 'X', wing:'N', floor: 3, elevation_asl_m:100, eye_height_asl_m: 101.6,
  balcony_world_3js: [0,101.6,0], label_en:'Unit A' } as ApartmentSlot;
const b = { ...a, id: 'b', plot: '16', floor: 5, elevation_asl_m:88, eye_height_asl_m: 89.6, balcony_world_3js: [0,89.6,140], label_en:'Unit B' } as ApartmentSlot;
const project = { plots: [a,b].map(apt => ({ plot: apt.plot, ew_angle_deg: 0,
  buildings:[{code:apt.building,datum_00_asl_m:75}], apartments: [apt] })) } as Project1961Data;
const coast: Coast = [[-1000,-1800],[-1000,1800]];
const get = useAppStore.getState;
let roots: Map<string,Object3D>, root: Root, host: HTMLDivElement;
const scheduled = new Set<unknown>();
vi.mock('@react-three/fiber', () => ({ useFrame: (fn: unknown, priority: number) => {
  expect(priority).toBe(1);
  useLayoutEffect(() => { scheduled.add(fn); return () => { scheduled.delete(fn); }; }, [fn]);
} }));
vi.mock('./Occluders', () => ({ useOccluderRoots: () => roots }));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useAppStore.setState({ ...useAppStore.getInitialState(), lang: 'en', chooserOpen: false });
  get().saveComparisonSlot('A',a); get().showComparisonSlot('A',project.plots);
  roots = new Map(requiredOccluders(get().layers,'proposed').map(key => [key, new Group()]));
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); closeSplit(); useAppStore.setState(useAppStore.getInitialState()); vi.unstubAllGlobals();
});
function mount(isMobile = false, model = project) {
  act(() => root.render(h(Fragment,null,
    !isMobile && h(BalconySplitRenderPass,{ plots:model.plots,coast,trees:null }),
    h(BalconyHud,{ p1961:model,isMobile }))));
}
const find = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = (label: string) => act(() => find(label)!.click());

it('only takes the render pass for a valid desktop pair; labels the two measured sectors, including genuine zero and missing data', async () => {
  const obstacle = new Mesh(new BoxGeometry(1,12,16));
  obstacle.position.set(-3,b.eye_height_asl_m,140); roots.get('osm-instances')!.add(obstacle);
  try {
    mount();
    expect(find('Split view')).toBeNull(); expect(scheduled.size).toBe(0);
    act(() => get().saveComparisonSlot('B',b)); act(() => get().toggleSunsetPlayback());
    const hour = get().sunHour;
    click('Split view'); expect(scheduled.size).toBe(1);
    await act(async()=>{await vi.dynamicImportSettled();});
    expect(get()).toMatchObject({ selectedAptId:a.id, sunsetPlayback:'paused', sunHour:hour });
    const card = (letter: string) => host.querySelector(`[aria-label="Balcony ${letter}"]`)!.textContent;
    expect(card('A')).toContain('Plot 1 · Floor 3'); expect(card('A')).toContain('101.6'); expect(card('A')).toContain('7/7 open to sea');
    expect(card('B')).toContain('Plot 16 · Floor 5'); expect(card('B')).toContain('89.6'); expect(card('B')).toContain('0/7 open to sea');
    const slider = host.querySelector<HTMLElement>('[role=slider]')!;
    expect(document.activeElement).toBe(slider);
    const press = (key: string) => act(() => { slider.dispatchEvent(new KeyboardEvent('keydown',{ key,bubbles:true,cancelable:true })); });
    press('End'); expect(slider.getAttribute('aria-valuenow')).toBe(String(MAX_WIPE));
    press('Home'); press('ArrowRight'); expect(slider.getAttribute('aria-valuenow')).toBe(String(MIN_WIPE + 1));
    act(() => get().setTerrainMode('existing'));
    expect(card('A')).toContain('Sea sightline unavailable'); expect(card('B')).not.toMatch(/\d\/7/);
    roots = new Map(); act(() => get().setTerrainMode('proposed'));
    expect(card('B')).toContain('Sea sightline unavailable');
    press('Escape'); expect(scheduled.size).toBe(0); expect(document.activeElement).toBe(find('Split view'));
    expect(get()).toMatchObject({ selectedAptId:a.id, cameraPreset:'balcony_west', sunHour:hour });
    click('Split view'); click('View B: Unit B'); expect(get().selectedAptId).toBe(b.id); expect(scheduled.size).toBe(0);
  } finally { obstacle.geometry.dispose(); }
});

it('does not reactivate stale comparisons after a clear, dataset change, mobile resize, or leaving the balcony', async () => {
  get().saveComparisonSlot('B',b); mount(); click('Split view');
  act(() => get().clearComparisonSlot('B')); expect(scheduled.size).toBe(0);
  expect(find('Split view')).toBeNull();
  act(() => get().saveComparisonSlot('B',b)); expect(scheduled.size).toBe(0); click('Split view');
  mount(false,{ ...project, plots:[project.plots[0]] }); expect(find('Split view')).toBeNull();
  mount(); expect(scheduled.size).toBe(0); click('Split view');
  mount(true); expect(find('Split view')).toBeNull(); expect(useBalconySplit.getState().pair).toBeNull();
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(host.querySelector('.balcony-elevator')?.contains(find('Floor Up'))).toBe(true);
  expect(host.querySelector('.balcony-dock')?.contains(find('Motion look'))).toBe(true);
  expect(host.querySelector('.balcony-head-actions')?.contains(find('Manage balcony comparison'))).toBe(true);
  mount(); click('Split view'); click('Exit Balcony View'); expect(scheduled.size).toBe(0);
  act(() => get().showComparisonSlot('A',project.plots)); expect(useBalconySplit.getState().pair).toBeNull();
});

it('adds separate statutory evidence per deck without recasting, replacing the active eye, or withholding either baseline', async () => {
  const records:PlanningRecords = {schema:1, marker:{radius_m:8,metres_per_floor:3}, statutory:[],
    stage_a:[{geometry:'registry_point',project_id:1,building_id:2,point_xyz:[-40,50,145.5],floors_above_ground:25,
      name:{en:'Registry marker',he:'סימון'},source_url:'https://data.gov.il/test'}]};
  const cell = (plan:string, id:string, z:number): PlanningRecords['statutory'][number] => ({
    geometry:'land_use_cell', plan, cell:id, name:{en:'Plan '+plan,he:'תכנית '+plan}, height_m_above_designated_entrance:100,
    outline_xyz:[[-39,50,z-1],[-41,50,z-1],[-41,50,z+1],[-39,50,z+1]], floors_above_designated_entrance:25,
    table:5,rights_url:'https://apps.land.gov.il/test'});
  records.statutory.push(cell('P1','A1',0),cell('P1','A2',0),cell('P2','A3',0),cell('P3','B1',140));
  const obstacle = new Mesh(new BoxGeometry(2,16,2));
  obstacle.name = 'standing facade'; obstacle.position.set(-20,88.5,140); roots.get('osm-instances')!.add(obstacle);
  const raycast = vi.spyOn(obstacle,'raycast');
  try {
    get().saveComparisonSlot('B',b); mount(); click('Split view');
    await act(async () => { await vi.dynamicImportSettled(); });
    const read = () => useBalconySplit.getState().evidence!;
    const card = (side:string) => host.querySelector<HTMLElement>(`[aria-label="Balcony ${side}"]`)!;
    const baseline = read(), count = raycast.mock.calls.length, before = get();
    expect(baseline.map(r => [r?.clearRays,r?.futureRisk])).toEqual([[7,undefined],[6,undefined]]);
    act(() => card('A').querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    expect(get().futureSightlineRisk).toBe(true);
    expect(read().map(r => r?.futureRisk)).toEqual([null,null]);
    for (const side of ['A','B']) expect(card(side).textContent).toContain('check pending');
    act(() => usePlanningRecords.setState({error:true}));
    expect(card('A').textContent).toContain('check unavailable');
    expect(card('B').textContent).toContain('6/7 open to sea');
    act(() => usePlanningRecords.setState({data:records,error:false}));
    expect(read().map(r => r?.futureRisk?.crossingClearRays)).toEqual([1,0]);
    expect(read().map(r => r?.futureRisk?.plans)).toEqual([['P1','P2'],[]]);
    expect(card('A').textContent).toContain('1/7 rays are clear now'); expect(card('A').textContent).toContain('Plan P2');
    expect(card('B').textContent).toContain('0/7 rays are clear now'); expect(card('B').textContent).not.toContain('P3');
    expect(raycast).toHaveBeenCalledTimes(count);
    for (const [i,apt] of [a,b].entries()) {
      expect(read()[i]!.rays).toBe(baseline[i]!.rays);
      const {futureRisk, ...unchanged} = read()[i]!;
      expect(unchanged).toEqual(baseline[i]);
      expect(futureRisk).toEqual(analyzeSightline(apt,coast,roots,requiredOccluders(get().layers,'proposed'),0,null,records.statutory)!.result.futureRisk);
    }
    act(() => get().setFutureSightlineRisk(false));
    expect(read()).toEqual(baseline);
    expect(get()).toMatchObject({cameraSeq:before.cameraSeq,selectedAptId:a.id,cameraPreset:before.cameraPreset,sunHour:before.sunHour});
    expect(useBalconySplit.getState().pair).toBe(before.comparisonSlots);
  } finally {
    act(() => usePlanningRecords.setState({data:null,error:false}));
    obstacle.geometry.dispose(); raycast.mockRestore();
  }
});

it('copies the real active deck while split and returns to it without including split cameras or stale slots in the link', async () => {
  const shared = { eye: b.balcony_world_3js, target: [0,89.6,139.55] as [number,number,number], fov: 53 };
  const unregister = registerCameraPose({ read: () => shared, apply: () => false });
  const location = window.location.href;
  try {
    get().saveComparisonSlot('B',b); get().showComparisonSlot('B',project.plots); mount(); click('Split view');
    act(() => get().setFutureSightlineRisk(true));
    await act(async () => { find('Copy view link')!.click(); });
    const query = new URL(host.querySelector<HTMLInputElement>('input[type=url]')!.value).search;
    expect(decodeUrlState(query)).toMatchObject({ plot:b.plot, apt:b.id, pose:shared, view:'balcony_west', futureSightlineRisk:true });
    expect(useBalconySplit.getState().pair).toBe(get().comparisonSlots);
    click('Return to single view'); expect(host.querySelector('[role=slider]')).toBeNull();
    expect(get()).toMatchObject({ selectedAptId:b.id, selectedPlot:b.plot, cameraPreset:'balcony_west' });
  } finally { unregister(); history.replaceState(null,'',location); }
});

it('draws adjacent scissor rectangles through independent deck cameras using the live roll and full lens; restores state after either draw fails', () => {
  const active = new PerspectiveCamera(57, 1.5, .42, 17300), scene = new Scene(), scratch = splitScratch();
  active.position.set(8,125,11); active.rotation.set(-.27,1.6,.17,'YXZ');
  active.zoom = 1.3; active.filmOffset = 3; active.updateProjectionMatrix(); active.updateMatrixWorld();
  const originalEye = active.position.clone(), originalQ = active.quaternion.clone(), originalLens = active.projectionMatrix.clone();
  const initialViewport = new Vector4(2,4,91,117), initialScissor = new Vector4(1,5,65,33);
  const viewport = initialViewport.clone(), scissor = initialScissor.clone(), color = new Color(.12,.21,.34);
  const clearColor = color.clone();
  let test = false, alpha = .75, fail = -1, calls = 0;
  const set = (v: Vector4, values: [Vector4] | [number,number,number,number]) =>
    values.length === 1 ? v.copy(values[0]) : v.set(...values);
  const gl = {
    getScissor: (v: Vector4) => v.copy(scissor), getViewport: (v: Vector4) => v.copy(viewport),
    setScissor: (...v: Parameters<typeof set>[1]) => set(scissor,v), setViewport: (...v: Parameters<typeof set>[1]) => set(viewport,v),
    getScissorTest: () => test, setScissorTest: (v:boolean) => { test=v; }, autoClear: true,
    getClearColor: (v:Color) => v.copy(color), setClearColor: (v:Color,a:number) => { color.copy(v); alpha=a; }, getClearAlpha: () => alpha,
    clear: vi.fn(), render: (s:Scene, cam:PerspectiveCamera) => {
      const i = calls++;
      expect(s).toBe(scene); expect(cam).not.toBe(active); expect(cam.position.toArray()).toEqual([a,b][i].balcony_world_3js);
      expect(cam.quaternion.equals(active.quaternion)).toBe(true); expect(cam.projectionMatrix.equals(active.projectionMatrix)).toBe(true);
      expect(cam.zoom).toBe(active.zoom); expect(cam.aspect).toBe(1.5);
      expect(viewport.toArray()).toEqual([0,0,900,600]); expect(test).toBe(true);
      expect(scissor.toArray()).toEqual(i === 0 ? [0,0,324,600] : [324,0,576,600]);
      color.setRGB(1,1,1); alpha = 0; if (fail === i) throw new Error('interrupted');
    },
  };
  for (fail of [-1,0,1]) {
    calls = 0; gl.clear.mockClear();
    const render = () => drawBalconySplit(gl as unknown as WebGLRenderer,scene,active,[a,b],900,600,36,scratch);
    if (fail >= 0) expect(render).toThrow('interrupted'); else render();
    expect(gl.clear).toHaveBeenCalledTimes(fail === 0 ? 1 : 2);
    expect(viewport.equals(initialViewport) && scissor.equals(initialScissor)).toBe(true); expect(test).toBe(false);
    expect(color.equals(clearColor)).toBe(true); expect(alpha).toBe(.75); expect(gl.autoClear).toBe(true);
    expect(active.position.equals(originalEye) && active.quaternion.equals(originalQ) && active.projectionMatrix.equals(originalLens)).toBe(true);
  }
  // Resize between camera/layout updates: both borrowed cameras use the current *full* viewport,
  // not half its width, and never change the interactive camera's lens.
  const resized: {aspect:number;fov:number;rect:number[];eye:number[]}[]=[];
  const resizeGl={...gl,render:(_scene:Scene,cam:PerspectiveCamera)=>resized.push({
    aspect:cam.aspect,fov:cam.getEffectiveFOV(),rect:scissor.toArray(),eye:cam.position.toArray()})};
  drawBalconySplit(resizeGl as unknown as WebGLRenderer,scene,active,[a,b],501,800,50,scratch);
  expect(resized.map(x=>x.aspect)).toEqual([501/800,501/800]);
  expect(resized.map(x=>x.fov)).toEqual([active.getEffectiveFOV(),active.getEffectiveFOV()]);
  expect(resized.map(x=>x.rect)).toEqual([[0,0,251,800],[251,0,250,800]]);
  expect(resized.map(x=>x.eye)).toEqual([a.balcony_world_3js,b.balcony_world_3js]);
  expect(active.aspect).toBe(1.5);expect(viewport.equals(initialViewport)&&scissor.equals(initialScissor)).toBe(true);
});
