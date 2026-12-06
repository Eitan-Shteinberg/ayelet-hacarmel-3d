import { act, createElement as h, Fragment, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BoxGeometry, Color, Group, Mesh, PerspectiveCamera, Scene, Vector4, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApartmentSlot, Project1961Data } from '../types';
import { BalconyHud } from '../components/BalconyHud';
import { requiredOccluders, type Coast } from '../lib/coast';
import { registerCameraPose } from '../lib/cameraPose';
import { decodeUrlState } from '../lib/geo';
import { useAppStore } from '../store/useAppStore';
import { closeSplit, MAX_WIPE, MIN_WIPE, useBalconySplit } from '../store/balconySplit';
import { BalconySplitRenderPass, drawBalconySplit, splitScratch } from './BalconySplitRenderPass';

const a = { id: 'a', plot: '1', building: 'X', floor: 3, eye_height_asl_m: 101.6,
  balcony_world_3js: [0,101.6,0], label_en:'Unit A' } as ApartmentSlot;
const b = { ...a, id: 'b', plot: '16', floor: 5, eye_height_asl_m: 89.6, balcony_world_3js: [0,89.6,140], label_en:'Unit B' } as ApartmentSlot;
const project = { plots: [a,b].map(apt => ({ plot: apt.plot, ew_angle_deg: 0, apartments: [apt] })) } as Project1961Data;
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

it('only takes the render pass for a valid desktop pair; labels the two measured sectors, including genuine zero and missing data', () => {
  const obstacle = new Mesh(new BoxGeometry(1,12,16));
  obstacle.position.set(-3,b.eye_height_asl_m,140); roots.get('osm-instances')!.add(obstacle);
  try {
    mount();
    expect(find('Split view')).toBeNull(); expect(scheduled.size).toBe(0);
    act(() => get().saveComparisonSlot('B',b)); act(() => get().toggleSunsetPlayback());
    const hour = get().sunHour;
    click('Split view'); expect(scheduled.size).toBe(1);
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

it('does not reactivate stale comparisons after a clear, dataset change, mobile resize, or leaving the balcony', () => {
  get().saveComparisonSlot('B',b); mount(); click('Split view');
  act(() => get().clearComparisonSlot('B')); expect(scheduled.size).toBe(0);
  expect(find('Split view')).toBeNull();
  act(() => get().saveComparisonSlot('B',b)); expect(scheduled.size).toBe(0); click('Split view');
  mount(false,{ ...project, plots:[project.plots[0]] }); expect(find('Split view')).toBeNull();
  mount(); expect(scheduled.size).toBe(0); click('Split view');
  mount(true); expect(find('Split view')).toBeNull(); expect(useBalconySplit.getState().pair).toBeNull();
  expect(host.querySelector('.balcony-elevator')?.contains(find('Floor Up'))).toBe(true);
  expect(host.querySelector('.balcony-dock')?.contains(find('Motion look'))).toBe(true);
  expect(host.querySelector('.balcony-head-actions')?.contains(find('Manage balcony comparison'))).toBe(true);
  mount(); click('Split view'); click('Exit Balcony View'); expect(scheduled.size).toBe(0);
  act(() => get().showComparisonSlot('A',project.plots)); expect(useBalconySplit.getState().pair).toBeNull();
});

it('copies the real active deck while split and returns to it without including split cameras or stale slots in the link', async () => {
  const shared = { eye: b.balcony_world_3js, target: [0,89.6,139.55] as [number,number,number], fov: 53 };
  const unregister = registerCameraPose({ read: () => shared, apply: () => false });
  const location = window.location.href;
  try {
    get().saveComparisonSlot('B',b); get().showComparisonSlot('B',project.plots); mount(); click('Split view');
    await act(async () => { find('Copy view link')!.click(); });
    const query = new URL(host.querySelector<HTMLInputElement>('input[type=url]')!.value).search;
    expect(decodeUrlState(query)).toMatchObject({ plot:b.plot, apt:b.id, pose:shared, view:'balcony_west' });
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
});
