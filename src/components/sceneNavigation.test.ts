import { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getSeasonSolarPresets } from '../lib/solar';
import { t } from '../i18n/translations';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data, SceneMetadata } from '../types';
import { NavigationHud } from './NavigationHud';
import { LayersTab } from './LayersTab';
import { usePlanningRecords } from '../lib/approvedNearby';
import { PlotBadgesOverlay } from './PlotBadgesOverlay';
import { requiredOccluders } from '../lib/coast';
import { horizontalSpeed } from '../lib/navigation';
import { PlotPicker } from './PlotPicker';
import { TopBar, MobileDock } from './TopBar';
import { ToolsDrawer } from './ToolsDrawer';
import { WelcomeChooser } from './WelcomeChooser';

const [p1961, p1960] = ['1961', '1960'].map(id => JSON.parse(readFileSync(
  resolve('public', 'data', `project${id}-architecture.json`), 'utf8')) as Project1961Data);
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  useAppStore.setState({ ...useAppStore.getInitialState(), lang: 'en', chooserOpen: false });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const drawHud = (isMobile: boolean) => act(() => root.render(h(NavigationHud, { isMobile })));
const padButton = (key: string) => host.querySelector<HTMLButtonElement>(`[aria-keyshortcuts="${key}"]`)!;
const padToggle = () => host.querySelector<HTMLButtonElement>('button[aria-label="Navigation pad"]')!;
function pointer(button: HTMLElement, type: string, id = 1, x = 0) {
  const e = new MouseEvent(type, { bubbles: true, button: 0, detail: 1, clientX: x });
  Object.defineProperties(e, { pointerId: { value: id }, isPrimary: { value: id === 1 }, pointerType: { value: 'touch' } });
  act(() => { button.dispatchEvent(e); });
}

it.each([false, true])('exposes eight physically ordered, tappable controls (mobile=%s)', isMobile => {
  vi.useFakeTimers();
  if(isMobile)useAppStore.setState({cameraPreset:'street3_eye'});
  drawHud(isMobile);
  expect(padToggle().getAttribute('aria-expanded')).toBe('false');
  act(() => padToggle().click());
  act(() => useAppStore.setState({ lang: 'he' }));
  const pad = host.querySelector('#camera-navigation-pad')!;
  expect(pad.getAttribute('dir')).toBe('ltr');
  const buttons = Array.from(pad.querySelectorAll('button'));
  expect(buttons.map(b => b.getAttribute('aria-keyshortcuts'))).toEqual(['Q','W','E','R','A','S','D','F']);
  expect(Array.from(pad.querySelectorAll('kbd'), k => k.textContent)).toEqual(isMobile ? [] : ['Q','W','E','R','A','S','D','F']);
  const actions = ['rotateLeft','forward','rotateRight','altitudeUp','left','back','right','altitudeDown'];
  for (const [i,b] of buttons.entries()) {
    pointer(b, 'pointerdown'); act(() => vi.advanceTimersByTime(199));
    expect(useAppStore.getState().navigationHeld.size).toBe(0);
    pointer(b, 'pointerup'); pointer(b, 'click');
    expect(useAppStore.getState().cameraAction).toEqual({ type: actions[i], seq: i+1 });
    pointer(b, 'pointerdown'); act(() => vi.advanceTimersByTime(200));
    expect([...useAppStore.getState().navigationHeld]).toEqual([actions[i]]);
    pointer(b, 'pointerup'); pointer(b, 'click');
    expect(useAppStore.getState().cameraAction?.seq).toBe(i+1);
  }
  act(() => padButton('Q').click()); // Keyboard/assistive activation has no pointer sequence.
  expect(useAppStore.getState().cameraAction).toEqual({ type: 'rotateLeft', seq: 9 });
  expect(host.querySelector('[aria-label="הגבהת גובה (R)"]')).not.toBeNull();
  act(() => useAppStore.setState({ lang: 'en' }));
  act(() => padToggle().click());
  expect(host.querySelector('#camera-navigation-pad')).toBeNull();
  expect(useAppStore.getState().cameraAction).toBeNull();
});

it.each(['en','he'] as const)('shows altitude, floor and help shortcuts in the %s navigation guide', lang => {
  drawHud(false);
  act(() => useAppStore.getState().setLang(lang));
  const help = host.querySelector<HTMLButtonElement>('[aria-keyshortcuts="Shift+/ H"]')!;
  act(() => help.click());
  const rows = host.querySelector('#navigation-guide dl')!;
  expect(host.querySelector('#navigation-guide')!.textContent).toContain(lang==='en'?'Drag the map to pan':'גרירה מזיזה את המפה');
  expect(host.querySelector('#navigation-guide')!.textContent).toContain(lang==='en'?'optical zoom':'הזום האופטי');
  expect(rows.textContent).toContain(lang === 'en' ? 'Altitude up / down' : 'הגבהה / הנמכה');
  expect(rows.textContent).toContain(lang === 'en' ? 'floors with a plot selected' : 'קומות כשנבחר מגרש');
  for (const keys of ['R / F','Space / C','PageUp / PageDown','Home / 0','? / H']) expect(rows.textContent).toContain(keys);
  expect(help.getAttribute('aria-expanded')).toBe('true');
  const active=document.activeElement!;
  expect(host.querySelector('#navigation-guide')!.contains(active)).toBe(true);
  act(() => {active.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
  expect(host.querySelector('#navigation-guide')).toBeNull(); expect(document.activeElement).toBe(help);
});

it.each(['en','he'] as const)('handles tool tabs, grouping and focus restoration in %s', lang => {
  const meta=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8')) as SceneMetadata;
  useAppStore.setState({lang,toolsOpen:true,toolsTab:'layers',cameraPreset:'overview'});
  act(() => root.render(h(Fragment,null,h(TopBar,{isMobile:true}),h(ToolsDrawer,{meta,isMobile:true}),h(MobileDock))));
  const [plots,nearby,sun,layers]=host.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]');
  const panel=host.querySelector('#tools-panel-layers')!;
  expect(document.activeElement).toBe(layers);
  const scenarios = [...panel.querySelectorAll('[role="group"]')].find(g => g.getAttribute('aria-label') === t(lang,'planScenarioHeading'));
  expect(scenarios?.textContent).toContain(t(lang,'planBothBase'));
  expect(scenarios?.querySelector('[aria-pressed="true"]')?.textContent).toBe(t(lang,'planBothExpanded'));
  expect(panel.textContent).toContain(t(lang,'plan1960FilingNote'));
  expect(panel.textContent).toContain(t(lang,'planShevesNote'));
  expect(panel.querySelectorAll('fieldset')).toHaveLength(3);
  for(const group of panel.querySelectorAll('[role="group"]')) expect(group.querySelector('button[aria-pressed="true"]')).not.toBeNull();
  const key=(s:string) => act(() => {document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:s,bubbles:true,cancelable:true}));});
  key('Home'); expect(document.activeElement).toBe(plots);
  key(lang === 'he' ? 'ArrowLeft' : 'ArrowRight'); expect(document.activeElement).toBe(nearby);
  key(lang === 'he' ? 'ArrowLeft' : 'ArrowRight'); expect(document.activeElement).toBe(sun); expect(sun.getAttribute('aria-selected')).toBe('true');
  key('End'); expect(document.activeElement).toBe(layers);
  key('Escape'); expect(document.activeElement?.id).toBe('dock-layers');
});

it.each([true,false])('switches walking and flying from the navigation rail (mobile=%s)', isMobile => {
  if(isMobile)useAppStore.setState({cameraPreset:'street5_eye'});
  drawHud(isMobile);
  const pace = host.querySelector<HTMLButtonElement>('[aria-label="Walk / fly pace"]')!;
  expect(pace.textContent).toBe('Fly');
  act(() => pace.click());
  expect(useAppStore.getState().travelPace).toBe('walk');
  expect(pace.getAttribute('aria-pressed')).toBe('true');
  act(() => pace.click());
  expect(horizontalSpeed('fly',0,800)).toBe(12);
  expect(horizontalSpeed('fly',1000,800)).toBe(340);
  const mid = horizontalSpeed('fly',80,800);
  expect(mid).toBeGreaterThan(12); expect(mid).toBeLessThan(340);
});

it('keeps statutory rights independent of scope and preserves explicitly selected scenarios', () => {
  const get = useAppStore.getState;
  expect(get().planMode).toBe('sheves_2026');
  for (const mode of ['base_2019','sheves_2026'] as const) {
    get().setPlanMode(mode);
    for (const scope of ['both','1960','1961'] as const) for (const welcome of [true,false]) {
      get().setActiveProject(scope,welcome);
      expect(get().planMode).toBe(mode);
    }
  }
});

it('hides proposed layers and concept badges for comparison, without losing layer choices or camera state', () => {
  const meta = JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8')) as SceneMetadata;
  const get = useAppStore.getState;
  get().toggleLayer('retainingWalls');
  const before = get();
  act(() => root.render(h(Fragment,null,h(LayersTab),h(PlotBadgesOverlay,{badges:meta.plot_badges,elMapRef:{current:new Map()}}))));
  const setMode = (mode: string) => act(() => [...host.querySelectorAll('button')].find(b => b.textContent === mode)!.click());
  const badges = () => host.querySelector('[aria-label="3D plot labels"]');
  expect(badges()).not.toBeNull();
  setMode('Existing site · Feb 2025 aerial');
  expect(badges()).toBeNull();
  expect(requiredOccluders(get().layers,'existing')).toEqual(['site-existing','terrain-regional','osm-instances','osm-complex-buildings']);
  const boxes = Array.from(host.querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]'));
  expect(boxes.filter(b => b.disabled && !b.checked)).toHaveLength(10);
  act(() => get().setVisualStyle('zoning'));
  expect(badges()).not.toBeNull();
  setMode('Proposed build-out');
  expect(get()).toMatchObject({ cameraSeq:before.cameraSeq, cameraPreset:before.cameraPreset, layers:before.layers, planMode:before.planMode });
});

it.each(['en','he'] as const)('keeps the optional record legend in the planning group with accessible source and scale in %s', lang => {
  useAppStore.setState({lang});
  const records = JSON.parse(readFileSync(resolve('public','data','approved-nearby.json'),'utf8'));
  usePlanningRecords.setState({data:records});
  try {
    act(() => root.render(h(LayersTab)));
    const toggle = host.querySelector<HTMLInputElement>('input[aria-describedby="planning-records-note"]')!;
    const group = toggle.closest('fieldset')!;
    expect(group.querySelector('legend')!.textContent).toContain(lang === 'he' ? 'שלב א׳' : 'Stage A');
    expect(toggle.checked).toBe(false);
    act(() => toggle.click());
    expect(group.textContent).toContain('3.1');
    expect(group.textContent).toContain('355-0898726');
    expect(group.textContent).toContain(lang === 'he' ? 'לא גובה גג מדוד' : 'Not a measured roof');
    expect(group.querySelectorAll('a')).toHaveLength(records.statutory.length+records.stage_a.length);
    const risk = group.querySelector<HTMLInputElement>('input[aria-describedby="future-plan-note"]')!;
    expect(risk.parentElement!.textContent).toContain(lang === 'he' ? 'בדיקת סיכון' : 'Check future plan risk');
    act(() => risk.click()); act(() => risk.click());
    expect(toggle.checked).toBe(true); // An independent layer permission survives.
    act(() => toggle.click()); act(() => risk.click());
    expect(toggle.checked).toBe(true);
    act(() => toggle.click());
    expect(risk.checked).toBe(false);
  } finally {act(() => usePlanningRecords.setState({data:null}));}
});

it('releases each thumb independently, including cancellations, focus loss and HUD changes', () => {
  vi.useFakeTimers();
  drawHud(false);
  act(() => padToggle().click());
  const forward = padButton('W'), down = padButton('F');
  const wait = () => act(() => vi.advanceTimersByTime(250));
  pointer(forward, 'pointerdown', 1); pointer(down, 'pointerdown', 2); wait();
  expect([...useAppStore.getState().navigationHeld]).toEqual(['forward','altitudeDown']);
  pointer(forward, 'pointerup', 2); // Not the pointer that owns this button.
  pointer(down, 'pointermove', 2, 1000);
  expect([...useAppStore.getState().navigationHeld]).toEqual(['forward']);
  pointer(forward, 'pointerup', 1);
  for (const cancel of ['pointercancel', 'pointerout', 'lostpointercapture']) {
    for (const held of [false,true]) {
      pointer(down, 'pointerdown'); if (held) wait();
      pointer(down, cancel); pointer(down, 'pointerup'); pointer(down, 'click'); wait();
      expect(useAppStore.getState().navigationHeld.size).toBe(0);
      expect(useAppStore.getState().cameraAction).toBeNull();
    }
  }
  for (const cancel of ['blur','visibilitychange']) {
    pointer(forward, 'pointerdown'); wait();
    if (cancel === 'visibilitychange') vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => { (cancel === 'blur' ? window : document).dispatchEvent(new Event(cancel)); });
    expect(useAppStore.getState().navigationHeld.size).toBe(0);
  }
  pointer(down, 'pointerdown'); wait(); drawHud(true);
  expect(padButton('F')).toBeNull();
  expect(useAppStore.getState().navigationHeld.size).toBe(0);
  drawHud(false);
  act(() => useAppStore.setState({ helpOpen: true }));
  expect(padButton('F')).toBeNull();
  expect(host.textContent).toContain('R / F');
});

it('keeps the mobile pad out of the inspector, drawers, dialogs and both balcony views', () => {
  useAppStore.setState({cameraPreset:'street5_eye'});
  drawHud(true);
  act(() => padToggle().click());
  const saved = useAppStore.getState();
  for (const hide of [{ selectedPlot: '16',toolsOpen:true }, { toolsOpen: true }, { chooserOpen: true }, { provenanceOpen: true },
    { cameraPreset: 'balcony_west' }, { cameraPreset: 'balcony_east' }] as const) {
    act(() => useAppStore.setState(hide));
    expect(host.querySelector('button')).toBeNull();
    act(() => useAppStore.setState(saved));
    expect(padButton('R')).not.toBeNull();
  }
});

it.each(['en', 'he'] as const)('offers both unselected street viewpoints and traverses all 17 plot buttons in %s', (lang) => {
  useAppStore.setState({ lang, activeProject: 'both', toolsOpen:true,toolsTab:'plots' });
  vi.stubGlobal('innerWidth', 390);
  act(() => root.render(h(Fragment, null,
    h(TopBar, { isMobile: true }), h(MobileDock), h(PlotPicker, { isMobile: true, p1961, p1960 }))));
  expect(host.querySelectorAll('header nav button')).toHaveLength(0);
  for (const [index, preset] of ['west_uphill', 'overview', 'street3_eye','street5_eye'].entries()) {
    act(()=>host.querySelector<HTMLButtonElement>('#dock-views')!.click());
    const views=host.querySelectorAll<HTMLButtonElement>('#dock-camera-views nav button');
    expect(views).toHaveLength(4);
    act(() => views[index].click());
    expect(useAppStore.getState().cameraPreset).toBe(preset);
    expect(host.querySelector('#dock-camera-views')).toBeNull();
  }
  const plots = host.querySelectorAll<HTMLButtonElement>('.plot-grid button');
  expect(plots).toHaveLength(17);
  const key = (name: string) => document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name }));
  plots[0].focus();
  key(lang === 'he' ? 'ArrowLeft' : 'ArrowRight');
  expect(document.activeElement).toBe(plots[1]);
  key('End');
  expect(document.activeElement).toBe(plots[16]);
  act(() => plots[16].click());
  expect(useAppStore.getState().selectedPlot).toBe(p1960.plots.at(-1)?.plot);
  act(()=>host.querySelector<HTMLButtonElement>('#dock-views')!.click());
  const views=host.querySelectorAll<HTMLButtonElement>('#dock-camera-views nav button');
  expect(views).toHaveLength(3);
  expect(views[2].getAttribute('aria-label')).toBe(lang==='en'?'Street 3':'רחוב 3');
});

it.each([false,true])('switches the drag gesture with one button, and reflects Top Map’s effective pan (mobile=%s)',isMobile=>{
  drawHud(isMobile);
  const toggle=host.querySelector<HTMLButtonElement>('[aria-label="Orbit / Pan"]')!;
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(!!padToggle()).toBe(!isMobile);
  expect(!!host.querySelector('[aria-label="Walk / fly pace"]')).toBe(!isMobile);
  act(()=>toggle.click());expect(useAppStore.getState().dragMode).toBe('pan');
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  act(()=>toggle.click());act(()=>useAppStore.getState().setCameraPreset('overview'));
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  act(()=>toggle.click());
  expect(useAppStore.getState()).toMatchObject({dragMode:'orbit',cameraPreset:'west_uphill'});
});

it('switches unselected desktop street stations but offers only the matched frontage for a selected plot',()=>{
  const get=useAppStore.getState;
  act(()=>root.render(h(TopBar,{isMobile:false})));
  const street=(n:number)=>host.querySelector<HTMLButtonElement>(`header nav button[aria-label="Street ${n}"]`);
  act(()=>street(3)!.click());
  act(()=>street(5)!.click());expect(get().cameraPreset).toBe('street5_eye');
  act(()=>get().selectPlot('29'));
  expect(street(5)).toBeNull();act(()=>street(3)!.click());expect(get().cameraPreset).toBe('street3_eye');
});

it('keeps global navigation out of both balcony perspectives, even on desktop', () => {
  const meta = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8')) as SceneMetadata;
  useAppStore.setState({ toolsOpen: true });
  act(() => root.render(h(Fragment, null,
    h(TopBar, { isMobile: false }),
    h(NavigationHud, { isMobile: false }),
    h(ToolsDrawer, { isMobile: false, meta }))));
  expect(host.querySelector('header')).not.toBeNull();
  for (const cameraPreset of ['balcony_west', 'balcony_east'] as const) {
    act(() => useAppStore.getState().setCameraPreset(cameraPreset));
    expect([...host.querySelectorAll('button')].every(b=>b.closest('[hidden]'))).toBe(true);
  }
});

it('launches sunset as a secondary action without replacing any project choice', () => {
  // jsdom does not implement native dialog top-layer behavior.
  const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true; },
  });
  try {
    useAppStore.setState({ chooserOpen: true, activeProject: '1960' });
    act(() => root.render(h(Fragment, null, h(WelcomeChooser),
      h(TopBar, { isMobile: false }))));
    const dialog = host.querySelector('dialog[open]')!;
    expect(dialog.querySelectorAll('.project-choices button')).toHaveLength(3);
    const launch = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent.includes('sunset'))!;
    act(() => launch.click());
    const { activeProject, sunHour, season, chooserOpen, selectedAptId } = useAppStore.getState();
    expect([activeProject, chooserOpen, selectedAptId]).toEqual(['both', false, null]);
    expect(sunHour).toBe(getSeasonSolarPresets(season).sunset);
    expect(document.activeElement).toBe(host.querySelector('button[aria-label="Choose project"]'));
  } finally {
    if (original) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  }
});

it('keeps the actual view URL selected for manual copy, and only announces confirmed success', async () => {
  const url = `${location.origin}/?view=overview&pin=city-hall&pose=1,2,3,4,5,6,46`;
  const copy = vi.fn()
    .mockResolvedValueOnce({status:'manual',url}).mockResolvedValueOnce({status:'copied',url});
  act(() => root.render(h(TopBar, { isMobile: true, onCopyShareUrl: copy })));
  const share = host.querySelector<HTMLButtonElement>('button[aria-label="Copy view link"]')!;
  await act(async () => share.click());
  const field = host.querySelector<HTMLInputElement>('input[readonly]')!;
  expect(field.value).toBe(url);
  expect(document.activeElement).toBe(field);
  await act(async () => share.click());
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Link copied');
});
