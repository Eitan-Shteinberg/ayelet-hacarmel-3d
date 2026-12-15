import { act, createElement as h, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { useAppStore } from '../store/useAppStore';
import { attachNearbyGeometry, decodeNearbyDirectory } from '../lib/useNearbyDirectory';
import { decodeNearbyRoutes } from '../lib/nearbyRoutes';
import { NearbyRoadIndex } from '../lib/nearbyLabels';
import { distanceText, nameOf, nearbyOrigin, straightLineMetres } from '../lib/nearby';
import { shareQuery } from '../lib/sceneClock';
import { CONTEXT_FALLBACK_MS } from '../lib/useCoreLoading';
import type { Language, Project1961Data } from '../types';

// Keep the full application chrome, data loader, sheets and routing; no renderer or WebGL.
let mountImmediately=true, signalMount:(()=>void) | undefined;
vi.mock('../scene/SceneCanvas', () => ({SceneCanvas: ({onCoreMounted}:{onCoreMounted:()=>void}) => {
  useLayoutEffect(() => {signalMount=onCoreMounted; if(mountImmediately) onCoreMounted();},[onCoreMounted]);
  return null;
}}));
vi.mock('./PhotoComparison', () => ({default:() => null}));
const file = (name:string) => readFileSync(resolve('public','data',name),'utf8');
const p1961: Project1961Data = JSON.parse(file('project1961-architecture.json'));
const plot = p1961.sheves_scenario!.plots.find(p => p.plot === '16')!;
let host: HTMLDivElement, root: Root;
let calls: string[];
async function mount(width: number, lang: Language, state: Partial<ReturnType<typeof useAppStore.getState>> = {}) {
  vi.stubGlobal('innerWidth',width);
  vi.stubGlobal('matchMedia', (q:string) => ({matches:q.includes('max-width') && width < 1024,addEventListener:() => {},removeEventListener:() => {}}));
  useAppStore.setState({...useAppStore.getInitialState(),chooserOpen:false,lang,...state});
  await act(async () => root.render(h(App)));
}
beforeEach(() => {
  mountImmediately=true; signalMount=undefined;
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
  vi.useRealTimers();
});
const get = useAppStore.getState;
const click = (el: HTMLElement) => act(async () => { el.focus(); el.click(); });
const byText = (parent: Element, text: string) => {
  const found = [...parent.querySelectorAll('button')].find(el => !el.closest('[hidden]') && (el.getAttribute('aria-label') ?? el.textContent).trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
};
const requestCount = () => calls.filter(c => c === 'local-wayfinding.json').length;

it.each([[390,'he'],[1280,'en']] as const)('returns from third-person flight to the exact selected floor, sheet and opener at %i px', async(width,lang)=>{
  const mobile=width<1024,slot=plot.apartments.find(a=>a.floor===6&&a.wing==='N')!;
  await mount(width,lang,{selectedPlot:'16',selectedAptId:slot.id,selectedBuildingCode:slot.building,
    toolsOpen:true,toolsTab:'plots',sheetSnap:'full',sectionEnabled:true,cameraPreset:'overview'});
  const pane=host.querySelector<HTMLElement>('.explore-panes')!;
  pane.scrollTop=111;
  const before=get(),url=location.href;
  if(mobile)await click(host.querySelector<HTMLButtonElement>('#dock-views')!);
  await click(byText(host,lang==='he'?'רחפן':'Drone'));
  await act(async()=>{await vi.dynamicImportSettled();});
  const flight=host.querySelector<HTMLElement>('.drone-hud')!;
  expect(flight.getAttribute('role')).toBe('dialog');expect(flight.contains(document.activeElement)).toBe(true);
  expect(host.querySelector('#explore-panel')?.closest('[hidden]')).not.toBeNull();
  await click(flight.querySelector<HTMLButtonElement>('[aria-keyshortcuts=Escape]')!);
  expect(host.querySelector('.drone-hud')).toBeNull();expect(location.href).toBe(url);
  expect(get()).toMatchObject({selectedPlot:'16',selectedAptId:slot.id,selectedBuildingCode:slot.building,
    toolsOpen:true,toolsTab:'plots',sheetSnap:'full',sectionEnabled:true,cameraPreset:'overview',cameraSeq:before.cameraSeq});
  expect(host.querySelector('.explore-panes')).toBe(pane);expect(pane.scrollTop).toBe(111);
  expect(document.activeElement?.id).toBe(mobile?'dock-views':'enter-drone');
});

it('keeps the loading screen through 503 → 503 → 200; healthy startup assets are fetched only once', async () => {
  vi.useFakeTimers(); mountImmediately=false;
  const fetcher=vi.mocked(fetch), original=fetcher.getMockImplementation()!;
  let attempts=0;
  fetcher.mockImplementation(async (...args) => {
    if (String(args[0]).endsWith('scene-metadata.json') && ++attempts<=2) return new Response(null,{status:503});
    return original(...args);
  });
  await mount(390,'en');
  for (const [ms,n] of [[399,1],[1,2],[899,2]]) {
    await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
    expect(attempts).toBe(n);
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(host.querySelector('[role=status]')).not.toBeNull();
    expect(host.querySelector('header')).toBeNull();
  }
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(attempts).toBe(3);
  expect(host.querySelector('header')).not.toBeNull();
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(calls.filter(f=>f.startsWith('project'))).toHaveLength(2);
});

it.each(['he','en'] as const)('shows a localized startup error and retries in place in %s', async lang => {
  const fetcher=vi.mocked(fetch), original=fetcher.getMockImplementation()!;
  const signals:AbortSignal[]=[];
  fetcher.mockImplementation(async (...args) => {
    if (String(args[0]).endsWith('scene-metadata.json')) {
      signals.push(args[1]!.signal!);
      if (signals.length===1) return new Response(null,{status:404});
    }
    return original(...args);
  });
  await mount(1280,lang,{selectedPlot:'16',toolsOpen:false});
  const card=host.querySelector('main')!;
  expect(card.dir).toBe(lang==='he'?'rtl':'ltr'); expect(card.lang).toBe(lang);
  expect(card.querySelector('[role=alert]')?.textContent).toContain('scene-metadata.json HTTP 404');
  expect(signals).toHaveLength(1);
  await click(byText(card,lang==='he'?'נסה שוב':'Retry'));
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('header')).not.toBeNull();
  expect(signals).toHaveLength(2); expect(signals[1].aborted).toBe(false);
  expect(fetcher.mock.calls.filter(([url])=>String(url).endsWith('scene-metadata.json')).at(-1)?.[1]?.cache).toBe('no-cache');
  expect(get().selectedPlot).toBe('16');
});

it('abandons all pending startup backoffs on unmount', async () => {
  vi.useFakeTimers();
  const fetcher=vi.mocked(fetch).mockImplementation(async()=>new Response(null,{status:503}));
  await mount(390,'en');
  expect(fetcher).toHaveBeenCalledTimes(3);
  const signals=fetcher.mock.calls.map(([,init])=>init?.signal);
  act(()=>root.render(null));
  expect(signals.every(signal=>signal?.aborted)).toBe(true);
  await act(async()=>{await vi.runAllTimersAsync();});
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it.each(['mounted','timeout'])('starts local context only after the core terrain gate (%s)', async release => {
  mountImmediately=false;
  vi.useFakeTimers();
  await mount(390,'en');
  expect(calls).toEqual(['scene-metadata.json','project1961-architecture.json','project1960-architecture.json']);
  expect(signalMount).toBeTypeOf('function');
  await act(async () => {
    if(release === 'mounted') signalMount!(); else vi.advanceTimersByTime(CONTEXT_FALLBACK_MS);
  });
  expect(calls).toContain('osm-buildings.json');
  expect(calls).toContain('carmel-trees.json');
  expect(requestCount()).toBe(1);
});
it('releases the photo comparison context without waiting for the interactive site',async () => {
  mountImmediately=false;
  await mount(390,'en',{toolsOpen:true,toolsTab:'layers'});
  expect(calls).not.toContain('osm-buildings.json');
  await click(document.getElementById('photo-study-open')!);
  expect(calls).toContain('osm-buildings.json'); expect(calls).toContain('carmel-trees.json');
});

it('announces the selected plot, floor and terrain, not frame-by-frame camera movement', async () => {
  await mount(1280,'en');
  const status=host.querySelector('[aria-live="polite"][data-scene-announcement]')!;
  const a=plot.apartments[0];
  act(() => {get().selectPlot(plot.plot); get().selectApt(a.id,false); get().setTerrainMode('existing');});
  const text=status.textContent;
  for(const word of [`Plot ${plot.plot}`,`Floor ${a.floor}`,'Existing site']) expect(text).toContain(word);
  act(() => useAppStore.setState({compassDeg:83}));
  expect(status.textContent).toBe(text);
});
function typeSearch(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

it('keeps the RTL mobile sheet above a panning visual viewport while the keyboard is open',async()=>{
  const vv=Object.assign(new EventTarget(),{height:800,offsetTop:0});
  vi.stubGlobal('innerHeight',800);vi.stubGlobal('visualViewport',vv);
  await mount(390,'he'); await click(host.querySelector<HTMLButtonElement>('#dock-nearby')!);
  await act(async()=>{await vi.dynamicImportSettled();});
  const sheet=host.querySelector<HTMLElement>('#explore-panel')!, search=sheet.querySelector<HTMLInputElement>('#nearby-search')!;
  await act(async()=>search.focus());expect(sheet.dir).toBe('rtl');expect(sheet.dataset.detent).toBe('full');
  act(()=>{vv.height=440;vv.dispatchEvent(new Event('resize'));});
  expect(sheet.style.getPropertyValue('--keyboard-inset')).toBe('360px');
  act(()=>{vv.offsetTop=64;vv.dispatchEvent(new Event('scroll'));});
  expect(sheet.style.getPropertyValue('--keyboard-inset')).toBe('296px');
  expect(parseFloat(sheet.style.getPropertyValue('--sheet-height'))).toBeCloseTo(440*.84);
  expect(document.activeElement).toBe(search);
});

it('opens one desktop pane at a time and collapses without changing the plot or moving the camera',async()=>{
  await mount(1280,'en');
  const tab=(id:string)=>host.querySelector<HTMLButtonElement>(`#tools-tab-${id}`)!;
  const visible=()=>[...host.querySelectorAll<HTMLElement>('[role=tabpanel]')].filter(x=>!x.closest('[hidden]')).map(x=>x.id);
  expect(visible()).toEqual([]); expect(host.querySelector('dialog[open]')).toBeNull();
  expect(host.querySelector('[aria-label="Exploring tip"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Exploring tip"]')?.textContent).toContain('scroll to zoom');
  expect(host.querySelector('#scene-tools-toggle')?.textContent).toBe('Plots & Views');
  await click(host.querySelector<HTMLButtonElement>('#scene-tools-toggle')!);
  await click(byText(host,'Plot 16 · 1961'));
  expect(visible()).toEqual(['tools-panel-plots']);expect(host.querySelector('[aria-label="Exploring tip"]')).toBeNull();
  const seq=get().cameraSeq, preset=get().cameraPreset;
  for(const id of ['nearby','sun','layers','plots']){
    await click(tab(id));expect(visible()).toEqual([`tools-panel-${id}`]);expect(host.querySelectorAll('#explore-panel')).toHaveLength(1);
  }
  await click(byText(host,'Switch existing / proposed terrain'));expect(get().terrainMode).toBe('existing');
  await click(byText(host,'Switch existing / proposed terrain'));expect(get()).toMatchObject({terrainMode:'proposed',cameraPreset:preset,cameraSeq:seq,selectedPlot:'16'});
  await click(byText(host,'Close panel'));expect(visible()).toEqual([]);
  expect(document.activeElement?.id).toBe('scene-tools-toggle');
  await click(byText(host,'Street 5'));await click(byText(host,'Nearby'));expect(visible()).toEqual(['tools-panel-nearby']);
});

it.each(['en','he'] as const)('opens a tapped plot as a compact peek, keeps its stepper in scope, and expands from the dock in %s',async(lang)=>{
  const he=lang==='he';vi.stubGlobal('innerHeight',800);
  await mount(390,lang);
  const sheet=host.querySelector<HTMLElement>('#explore-panel')!;
  expect(sheet.querySelector('[role=tablist]')).toBeNull(); // Dock is the single mobile navigation row.
  const legend=()=>host.querySelector<HTMLElement>('.project-legend');
  const pickBadge=async(id:string)=>{
    const b=[...host.querySelectorAll<HTMLButtonElement>('.plot-hit')].find(el=>el.querySelector('strong')?.textContent===id)!;
    await click(b);await act(async()=>{await vi.dynamicImportSettled();});
  };
  expect(host.querySelector('.explore-tip')?.textContent).toContain(he?'צבטו לזום':'pinch to zoom');
  await click(legend()!.querySelector<HTMLButtonElement>('[data-scope="1961"]')!);
  expect(get().activeProject).toBe('1961');
  await pickBadge('16');
  expect(legend()).toBeNull();
  expect(sheet.dataset.detent).toBe('peek');
  expect(sheet.style.getPropertyValue('--sheet-height')).toBe('240px');
  expect(sheet.querySelector('.peek-sea-score')?.textContent).toMatch(/\d\/7/);
  expect(sheet.querySelectorAll('.inspector-entry button')).toHaveLength(2);
  const next=byText(sheet,he?'מגרש הבא':'Next plot'), prev=byText(sheet,he?'מגרש קודם':'Previous plot');
  expect(next.querySelector(he?'.lucide-chevron-left':'.lucide-chevron-right')).not.toBeNull();
  await click(next);expect(get().selectedPlot).toBe('1');expect(document.activeElement).toBe(next);
  await click(prev);expect(get().selectedPlot).toBe('16');expect(sheet.dataset.detent).toBe('peek');
  await click(byText(sheet,he?'קומות ופרטים':'Floors & details'));expect(sheet.dataset.detent).toBe('half');
  expect(sheet.querySelector('.inspector-details[hidden]')).toBeNull();
  await click(byText(sheet,he?'סגירת חלונית':'Close panel'));
  await click(legend()!.querySelector<HTMLButtonElement>('[data-scope="both"]')!);
  await pickBadge('16');await click(byText(sheet,he?'מגרש הבא':'Next plot'));
  expect(get()).toMatchObject({activeProject:'both',selectedPlot:'29'});
  await click(host.querySelector<HTMLButtonElement>('#scene-tools-toggle')!);
  expect(sheet.hidden).toBe(false);expect(sheet.dataset.detent).toBe('half');
  await pickBadge('31');await click(host.querySelector<HTMLButtonElement>('#dock-layers')!);
  expect(sheet.dataset.detent).toBe('half');expect(get().toolsTab).toBe('layers');
  await click(byText(sheet,he?'סגירת חלונית':'Close panel'));
  await click(legend()!.querySelector<HTMLButtonElement>('[data-scope="1960"]')!);
  await pickBadge('29');await click(byText(sheet,he?'מגרש קודם':'Previous plot'));
  expect(get()).toMatchObject({activeProject:'1960',selectedPlot:'37'});
});

it('offers all six mobile shortcuts, hides the inset during search, and permits an explicit map override',async()=>{
  await mount(390,'en'); await click(host.querySelector<HTMLButtonElement>('#dock-nearby')!);
  const chips=[...host.querySelectorAll<HTMLButtonElement>('.destination-chips button')];
  expect(chips.map(x=>x.textContent)).toEqual(['MATAM','Sammy Ofer','Hof HaCarmel','Route 4 North','Route 4 Central','Route 4 South']);
  const input=host.querySelector<HTMLInputElement>('#nearby-search')!, inset=host.querySelector<HTMLElement>('#directory-inset')!;
  await act(async()=>input.focus());typeSearch(input,'מתם');expect(inset.hidden).toBe(true);
  await click(byText(host,'Show map'));expect(inset.hidden).toBe(false);
  const preset=get().cameraPreset;
  await click(chips[0]);expect(get().selectedPlaceId).toBe('matam');expect(get().cameraPreset).toBe(preset);
  await click(chips[5]);expect(get().selectedPlaceId).toBe('entrance-south');
});

it('drags the one mobile sheet between all detents and dismisses it without changing the camera',async()=>{
  await mount(390,'he');await click(host.querySelector<HTMLButtonElement>('#scene-tools-toggle')!);
  const sheet=host.querySelector<HTMLElement>('#explore-panel')!, handle=sheet.querySelector<HTMLButtonElement>('.sheet-handle')!;
  const state=get();expect(sheet.dataset.detent).toBe('half');
  await click(handle);expect(sheet.dataset.detent).toBe('full');
  await click(handle);expect(sheet.dataset.detent).toBe('peek');
  function event(type:string,y:number){
    const e=new MouseEvent(type,{bubbles:true,button:0,clientY:y,cancelable:true});Object.defineProperties(e,{pointerId:{value:1},isPrimary:{value:true}});
    act(()=>{handle.dispatchEvent(e);});
  }
  const height=window.visualViewport?.height||window.innerHeight;
  event('pointerdown',height*.8);event('pointermove',height*.52);event('pointerup',height*.52);
  expect(sheet.dataset.detent).toBe('half');
  event('pointerdown',height*.52);event('pointermove',height*.16);event('pointerup',height*.16);
  expect(sheet.dataset.detent).toBe('full');
  event('pointerdown',height*.16);event('pointermove',height*.98);event('pointerup',height*.98);
  expect(sheet.hidden).toBe(true);expect(get().cameraSeq).toBe(state.cameraSeq);
});

it.each([[390,'en'],[390,'he'],[1280,'en'],[1280,'he']] as const)('browses Plot 16 → Map → Nearby → MATAM at %d px in %s without moving the camera', async (width,lang) => {
  await mount(width,lang);
  const he = lang === 'he', directory = decodeNearbyDirectory(JSON.parse(file('local-wayfinding.json')));
  const matam = directory.places.find(p => p.id === 'matam')!;
  await click(host.querySelector<HTMLButtonElement>('#scene-tools-toggle')!);
  await click(byText(host,`${he ? 'מגרש' : 'Plot'} 16 · 1961`));
  if(width===390) await click(host.querySelector<HTMLButtonElement>('#dock-views')!);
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
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(requestCount()).toBe(1);
  expect(calls.filter(n => n === 'local-wayfinding-geometry.json')).toHaveLength(1);
  expect(calls).not.toContain('local-wayfinding-routes.json');
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  expect(panel.dir).toBe(he ? 'rtl' : 'ltr');
  expect(panel.dataset.mobile).toBe(String(width === 390));
  expect(host.querySelector<HTMLElement>('.plot-inspector')!.closest('[hidden]')).not.toBeNull();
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
  await act(async () => { await vi.dynamicImportSettled(); });
  const card = panel.querySelector<HTMLElement>('.nearby-detail')!;
  expect(card.textContent).toContain(nameOf(matam,lang));
  expect(card.textContent).toContain(he ? 'מגרש 16' : 'Plot 16');
  expect(card.textContent).toContain(he ? 'מחוץ לגבול המודל התלת־ממדי' : 'Outside 3D model');
  expect(card.textContent).toContain(distanceText(Math.hypot(plot.centroid_3js[0]-matam.pos_local[0],-plot.centroid_3js[2]-matam.pos_local[1]),lang));
  expect(panel.querySelector('[data-distance-line]')).not.toBeNull();
  expect(card.querySelector('.nearby-show')).toBeNull();
  const maps = new URL(card.querySelector<HTMLAnchorElement>('.nearby-directions a[href^="https://www.google.com/maps/dir/"]')!.href);
  expect(maps.searchParams.get('origin')).toBe(`${directory.departure.lat},${directory.departure.lon}`);
  const route = decodeNearbyRoutes(directory, JSON.parse(file('local-wayfinding-routes.json'))).routes.matam.drive;
  if (typeof route === 'string') throw new Error('Expected a verified public road near the stop');
  expect(maps.searchParams.get('destination')).toBe(`${route.endpoint.lat},${route.endpoint.lon}`);
  expect(maps.searchParams.get('destination')).not.toBe(`${matam.lat},${matam.lon}`);
  expect(card.textContent).toContain(he ? 'כביש ציבורי ליד תחנת התחבורה הציבורית' : 'Public road near the transit stop');
  expect(panel.querySelector('[data-route-mode="drive"]')).not.toBeNull();
  await click(card.querySelector<HTMLButtonElement>('[data-mode="walk"]')!);
  expect(card.textContent).toContain(he ? 'לא אומת רצף ציבורי' : 'No continuous verified public path');
  expect(panel.querySelector('[data-route-mode]')).toBeNull();
  expect(card.querySelector('.nearby-directions')).toBeNull();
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
  expect(calls.filter(n => n === 'local-wayfinding-routes.json')).toHaveLength(1);
});

it('keeps a failed route fetch separate from the directory and selects different verified Route 4 approaches', async () => {
  const fetcher = vi.mocked(fetch), original = fetcher.getMockImplementation()!;
  let attempts=0;
  fetcher.mockImplementation(async (...args) => {
    if (String(args[0]).endsWith('local-wayfinding-routes.json') && ++attempts===1) return new Response('',{status:404});
    return original(...args);
  });
  await mount(390,'en');
  await click(byText(host,'Nearby'));
  const panel = host.querySelector<HTMLElement>('#nearby-panel')!;
  await click(byText(panel,'Route 4 access'));
  expect(panel.querySelector('[data-distance-line]')).not.toBeNull();
  expect(panel.querySelector('[data-route-mode]')).toBeNull();
  expect(panel.querySelectorAll('.nearby-category button').length).toBeGreaterThan(10);
  await click(byText(panel,'Retry journeys'));
  await act(async () => { await vi.dynamicImportSettled(); });
  const card=panel.querySelector<HTMLElement>('.nearby-detail')!;
  const driving = panel.querySelector('[data-route-mode="drive"]')!.getAttribute('points');
  expect(card.textContent).toContain('Southern junction');
  expect(card.querySelector('.nearby-directions a[href*="waze.com"]')).not.toBeNull();
  await click(card.querySelector<HTMLButtonElement>('[data-mode="walk"]')!);
  expect(panel.querySelector('[data-route-mode="walk"]')!.getAttribute('points')).not.toEqual(driving);
  expect(card.textContent).toContain('Public footway near the junction · Central junction');
  expect(card.querySelector('.nearby-directions a[href*="waze.com"]')).toBeNull();
  expect(card.querySelector('.nearby-directions a[href*="travelmode=walking"]')).not.toBeNull();
  expect(attempts).toBe(2);
});

it('enables and disables labels in Layers without opening the guide or moving the camera', async () => {
  await mount(390,'en',{nearbyEnabled:false});
  expect(requestCount()).toBe(0);
  await click(host.querySelector<HTMLButtonElement>('#dock-layers')!);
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
  await click(host.querySelector<HTMLButtonElement>('#scene-tools-toggle')!);
  await click(byText(host,'Plot 16 · 1961'));
  const trigger = host.querySelector<HTMLButtonElement>('#nearby-open-plot')!;
  await click(trigger);
  expect(host.querySelector<HTMLElement>('.plot-inspector')!.closest('[hidden]')).not.toBeNull();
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
    if (name==='local-wayfinding-geometry.json' && ++geometryCalls===1) return new Response('',{status:404});
    return new Response(file(name));
  }));
  await mount(390,'en');
  await click(byText(host,'Nearby'));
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
  for (const name of ['HaHotrim School','Academics Building','Tirat Carmel Police Station','Heikhal Avner']) {
    await click(byText(panel,name));
    const card = panel.querySelector<HTMLElement>('.nearby-detail')!;
    expect(card.textContent).toContain('no access route is provided');
    expect(card.querySelector('.nearby-directions')).toBeNull();
    expect(card.querySelector('.nearby-show')).not.toBeNull();
  }
  await click(byText(panel,'Streets'));
  await click(byText(panel,'Planned Street 3'));
  expect(panel.querySelector('.nearby-detail')?.textContent).toContain('not part of the existing public network');
  expect(panel.querySelector('.nearby-directions')).toBeNull();
  expect(calls).not.toContain('local-wayfinding-routes.json');
});
