import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { useAppStore } from '../store/useAppStore';
import { attachNearbyGeometry, decodeNearbyDirectory } from '../lib/useNearbyDirectory';
import { NearbyRoadIndex } from '../lib/nearbyLabels';
import { distanceText, nameOf, nearbyOrigin, straightLineMetres } from '../lib/nearby';
import { shareQuery } from '../lib/sceneClock';
import type { Language, Project1961Data } from '../types';

// Keep the full application chrome, data loader, sheets and routing; no renderer or WebGL.
vi.mock('../scene/SceneCanvas', () => ({SceneCanvas: () => null}));
const file = (name:string) => readFileSync(resolve('public','data',name),'utf8');
const p1961: Project1961Data = JSON.parse(file('project1961-architecture.json'));
const plot = p1961.plots.find(p => p.plot === '16')!;
let host: HTMLDivElement, root: Root;
let calls: string[];
async function mount(width: number, lang: Language, state: Partial<ReturnType<typeof useAppStore.getState>> = {}) {
  vi.stubGlobal('innerWidth',width);
  vi.stubGlobal('matchMedia', () => ({matches:width < 1024,addEventListener:() => {},removeEventListener:() => {}}));
  useAppStore.setState({...useAppStore.getInitialState(),chooserOpen:false,lang,...state});
  await act(async () => root.render(h(App)));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string) => values.get(k) ?? null,setItem:(k:string,v:string) => values.set(k,v)});
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url:string) => {
    const name = String(url).split('/').pop()!;
    calls.push(name);
    return new Response(file(name));
  }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove();
  useAppStore.setState(useAppStore.getInitialState());
  history.replaceState(null,'','/');
  vi.unstubAllGlobals();
});
const get = useAppStore.getState;
const click = (el: HTMLElement) => act(async () => { el.focus(); el.click(); });
const byText = (parent: Element, text: string) => {
  const found = [...parent.querySelectorAll('button')].find(el => (el.getAttribute('aria-label') ?? el.textContent).trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
};
const requestCount = () => calls.filter(c => c === 'local-wayfinding.json').length;
function typeSearch(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

it.each([[390,'en'],[390,'he'],[1280,'en'],[1280,'he']] as const)('browses Plot 16 → Map → Nearby → MATAM at %d px in %s without moving the camera', async (width,lang) => {
  await mount(width,lang);
  const he = lang === 'he', directory = decodeNearbyDirectory(JSON.parse(file('local-wayfinding.json')));
  const matam = directory.places.find(p => p.id === 'matam')!;
  await click(byText(host,`${he ? 'מגרש' : 'Plot'} 16 · 1961`));
  await click(byText(host,he ? 'מבט על' : 'Top Map'));
  expect(requestCount()).toBe(1);
  expect(host.querySelector('.nearby-scene-labels')).not.toBeNull();
  expect(host.querySelector('#nearby-panel')).toBeNull();
  const before = get();
  const trigger = host.querySelector<HTMLButtonElement>('#nearby-open-map')!;
  const labels = () => [...host.querySelectorAll<HTMLButtonElement>('.nearby-scene-label')].map(e=>e.id);
  const initialLabels = labels();
  expect(initialLabels.length).toBeGreaterThan(10);
  await click(trigger);
  expect(requestCount()).toBe(1);
  expect(calls.filter(n => n === 'local-wayfinding-geometry.json')).toHaveLength(1);
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  expect(panel.dir).toBe(he ? 'rtl' : 'ltr');
  expect(panel.dataset.mobile).toBe(String(width === 390));
  expect(host.querySelector<HTMLElement>('.plot-inspector')!.hidden).toBe(width === 390);
  await click(panel.querySelector<HTMLButtonElement>('.nearby-filters button:last-child')!);
  const input = panel.querySelector<HTMLInputElement>('input[type=search]')!;
  for (const q of ['מתם','מת״ם','MATAM']) {
    typeSearch(input,q);
    expect(panel.querySelectorAll('.nearby-category button')).toHaveLength(1);
    expect(labels()).toEqual(initialLabels);
  }
  const entry = [...panel.querySelectorAll<HTMLButtonElement>('.nearby-category button')].find(b => b.textContent.includes(nameOf(matam,lang)))!;
  act(() => {input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
  expect(document.activeElement).toBe(entry); expect(get().hoveredPlaceId).toBe('matam'); expect(get().selectedPlaceId).toBeNull();
  await click(entry);
  const card = panel.querySelector<HTMLElement>('.nearby-detail')!;
  expect(card.textContent).toContain(nameOf(matam,lang));
  expect(card.textContent).toContain(he ? 'מגרש 16' : 'Plot 16');
  expect(card.textContent).toContain(he ? 'מחוץ לגבול המודל התלת־ממדי' : 'Outside 3D model');
  expect(card.textContent).toContain(distanceText(Math.hypot(plot.centroid_3js[0]-matam.pos_local[0],-plot.centroid_3js[2]-matam.pos_local[1]),lang));
  expect(panel.querySelector('[data-distance-line]')).not.toBeNull();
  expect(card.querySelector('.nearby-show')).toBeNull();
  const maps = new URL(card.querySelector<HTMLAnchorElement>('.nearby-directions a[href^="https://www.google.com/maps/dir/"]')!.href);
  expect(maps.searchParams.get('origin')).toBe(`${directory.departure.lat},${directory.departure.lon}`);
  expect(maps.searchParams.get('destination')).toBe(`${matam.lat},${matam.lon}`);
  expect(get().focusPoint).toBe(before.focusPoint);
  expect(get().cameraSeq).toBe(before.cameraSeq);
  expect(shareQuery(get())).not.toContain('nearby=');
  act(() => { card.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true})); });
  expect(host.querySelector('#nearby-panel')).toBeNull();
  expect(labels()).toEqual(initialLabels);
  expect(get().selectedPlaceId).toBe('matam');
  expect(get()).toMatchObject({selectedPlot:'16',selectedAptId:before.selectedAptId,cameraPreset:'overview',nearbyEnabled:true,nearbyReturnState:null});
  expect(document.activeElement).toBe(trigger);
  await click(trigger);
  expect(requestCount()).toBe(1);
  expect(calls.filter(n => n === 'local-wayfinding-geometry.json')).toHaveLength(1);
});

it('enables and disables labels in Layers without opening the guide or moving the camera', async () => {
  await mount(390,'en',{nearbyEnabled:false});
  expect(requestCount()).toBe(0);
  await click(byText(host,'Tools'));
  const toggle = [...host.querySelectorAll('label')].find(l => l.textContent.includes('Nearby places & streets'))!.querySelector('input')!;
  const preset = get().cameraPreset, seq = get().cameraSeq;
  await click(toggle);
  expect(get()).toMatchObject({nearbyEnabled:true,nearbyPanelOpen:false,toolsOpen:true,cameraPreset:preset,cameraSeq:seq});
  expect(requestCount()).toBe(1);
  expect(host.querySelector('#nearby-panel')).toBeNull();
  await click(toggle);
  expect(get()).toMatchObject({nearbyEnabled:false,nearbyPanelOpen:false,toolsOpen:true});
  expect(new URLSearchParams(location.search).get('nearby')).toBe('0');
  expect(host.querySelector('.nearby-scene-labels')).toBeNull();
  await click(toggle); await click(byText(host,'Open Nearby guide'));
  expect(get()).toMatchObject({nearbyEnabled:true,nearbyPanelOpen:true,toolsOpen:false});
});

it('replaces the expanded plot sheet, restores it on dismissal, and reframes only on Show on map', async () => {
  await mount(390,'en');
  await click(byText(host,'Plot 16 · 1961'));
  await click(byText(host,'Plot details · Plot 16'));
  const trigger = host.querySelector<HTMLButtonElement>('#nearby-open-plot')!;
  await click(trigger);
  expect(host.querySelector<HTMLElement>('.plot-inspector')!.hidden).toBe(true);
  expect(get().nearbyReturnState).toMatchObject({selectedPlot:'16',cameraPreset:'west_uphill'});
  await click(byText(host,'Close Nearby'));
  expect(document.activeElement).toBe(trigger);
  expect(host.querySelector<HTMLElement>('.inspector-details')!.hidden).toBe(false);
  await click(trigger);
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  await click(byText(panel,'Landmarks'));
  const first = panel.querySelector<HTMLButtonElement>('.nearby-category button')!;
  const before = get().cameraSeq;
  await click(first);
  expect(get().cameraSeq).toBe(before);
  await click(byText(panel,'Show on map'));
  expect(get().cameraSeq).toBeGreaterThan(before);
  expect(get()).toMatchObject({cameraPreset:'overview',selectedPlot:'16',nearbyPanelOpen:false,focusPoint:{map:true}});
});

it('anchors off-model distances at the documented center when no plot is selected', () => {
  const directory = decodeNearbyDirectory(JSON.parse(file('local-wayfinding.json')));
  const center = nearbyOrigin(directory,null,'en');
  expect(center.pos).toEqual([0,0]);
  for (const id of ['matam','sammy-ofer','hof-hacarmel']) {
    const p = directory.places.find(p => p.id === id)!;
    expect(p.in_model).toBe(false);
    expect(straightLineMetres(center.pos,p.pos_local)).toBeCloseTo(Math.hypot(...p.pos_local),8);
  }
});

it('matches both shipped street-eye presets to planned road cells, not to an existing street', () => {
  const directory = decodeNearbyDirectory(JSON.parse(file('local-wayfinding.json')));
  const geometry = JSON.parse(file('local-wayfinding-geometry.json'));
  const roads = new NearbyRoadIndex(attachNearbyGeometry(directory,geometry));
  const presets = JSON.parse(file('scene-metadata.json')).camera_presets;
  for (const n of [3,5]) {
    const [x,,z] = presets[`street${n}_eye`].pos;
    expect(roads.nearest(x,-z,0,1)?.id).toBe(`planned-street-${n}`);
  }
  expect(() => attachNearbyGeometry(directory,{...geometry,verified_date:'2000-01-01'})).toThrow('Unmatched');
});

it('keeps the directory usable, with no projected street labels, if the companion fails', async () => {
  let geometryCalls = 0;
  vi.spyOn(console,'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url:string) => {
    const name=String(url).split('/').pop()!;
    if (name==='local-wayfinding-geometry.json' && ++geometryCalls===1) return new Response('',{status:503});
    return new Response(file(name));
  }));
  await mount(390,'en');
  await click(byText(host,'Top Map')); await click(byText(host,'Nearby'));
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  expect(panel.querySelectorAll('.nearby-category button').length).toBeGreaterThan(10);
  expect(host.querySelector('.nearby-scene-labels')).toBeNull();
  await click(byText(panel,'Retry labels'));
  expect(host.querySelector('.nearby-scene-labels')).not.toBeNull();
  expect(geometryCalls).toBe(2);
});

it('treats orientation-only landmarks as references, not verified visitor arrivals', async () => {
  await mount(1280,'en');
  await click(byText(host,'Top Map')); await click(byText(host,'Nearby'));
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  await click(byText(panel,'Landmarks'));
  for (const name of ['HaHotrim School','Academics Building']) {
    await click(byText(panel,name));
    const card = panel.querySelector<HTMLElement>('.nearby-detail')!;
    expect(card.textContent).toContain('for orientation only');
    expect(card.querySelector('.nearby-directions')).toBeNull();
    expect(card.querySelector('.nearby-show')).not.toBeNull();
  }
});
