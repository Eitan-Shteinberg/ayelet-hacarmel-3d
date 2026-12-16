import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportLayerFailure } from '../lib/sceneIssues';
import { useAppStore } from '../store/useAppStore';
import { useDrone } from '../store/drone';
import { useFlightGuide, type FlightFix, type GuideReading } from '../store/flightGuide';
import { identifyFlightBuilding, registerFlightIdentification, useFlightIdentification } from '../lib/flightIdentification';
import type { Project1961Data } from '../types';
import type { DiscoveryProps } from './FlightDiscovery';
import { DroneHud } from './DroneHud';

let host: HTMLDivElement, root: Root;
const flight = useDrone.getState;
const neutral = { forward: 0, right: 0, turn: 0, lift: 0, boost: false };
const originalLang = useAppStore.getState().lang;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  useAppStore.setState({ lang: 'en' });
  flight().enter();
});
afterEach(() => {
  act(() => root.unmount());
  flight().exit();
  useFlightGuide.getState().close();
  useAppStore.setState({ lang: originalLang });
  host.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const mount = (mobile = false, props:DiscoveryProps = {}) => act(() => root.render(<DroneHud isMobile={mobile} {...props}/>));
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const group = (name: string) => find(`[role="group"][aria-label="${name}"]`);
const button = (name: string) => Array.from(host.querySelectorAll('button'))
  .find(el => (el.getAttribute('aria-label') || el.textContent) === name)!;
function key(code: string, type = 'keydown', extra: KeyboardEventInit = {}) {
  const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: code, ...extra });
  act(() => { document.activeElement!.dispatchEvent(e); });
  return e;
}
function pointer(target: EventTarget, type: string, id: number, x = 0, y = 0, device = 'touch', buttons = 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons });
  Object.defineProperties(e, { pointerId: { value: id }, pointerType: { value: device }, isPrimary: { value: id === 1 } });
  act(() => { target.dispatchEvent(e); });
}
function padGeometry(el: HTMLElement, left: number) {
  const captured = new Set<number>();
  el.setPointerCapture = id => { captured.add(id); };
  el.hasPointerCapture = id => captured.has(id);
  el.releasePointerCapture = id => { captured.delete(id); };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 0, 100, 100));
  return captured;
}

it('takes focus only on entry, shows measured instruments only when ready, and releases the keyboard on exit', () => {
  flight().exit(); mount();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  act(() => flight().enter());
  const hud = find('[role="dialog"]');
  expect(document.activeElement).toBe(hud);
  expect(Array.from(host.querySelectorAll('output'), el => el.value)).toEqual(['—', '—', '—', '—']);
  act(() => flight().setTelemetry({...flight().telemetry,status:'blocked'}));
  expect(Array.from(host.querySelectorAll('output'), el => el.value)).toEqual(['—', '—', '—', '—']);
  act(() => flight().setTelemetry({status:'blocked',height:9,speed:0,heading:0,distance:0}));
  expect(Array.from(host.querySelectorAll('output'), el => el.value)).toEqual(['9 m','0.0 m/s','000°','0 m']);
  act(() => flight().setTelemetry({ status: 'limited', height: 23.8, speed: 4.65, heading: 365, distance: 83.1 }));
  expect(find('[role="status"]').textContent).toBe('Movement limited');
  expect(find('output[name="height"]').textContent).toBe('24 m');
  expect(find('output[name="speed"]').textContent).toBe('4.7 m/s');
  expect(find('output[name="heading"]').textContent).toBe('005°');
  expect(find('output[name="distance"]').textContent).toBe('83 m');
  expect(document.activeElement).toBe(hud);
  key('Escape', 'keydown', { repeat: true }); expect(flight().active).toBe(true);
  key('Escape'); expect(flight().active).toBe(false);
  expect(host.childElementCount).toBe(0);
  expect(key('ArrowUp').defaultPrevented).toBe(false);
});

it.each(['en', 'he'] as const)('offers a single localized retry for unavailable layers without trapping the pilot (%s)', lang => {
  useAppStore.setState({ lang });
  const name = lang === 'en' ? 'Retry layers' : 'טעינת השכבות מחדש';
  const stale = vi.fn(), terrain = vi.fn(() => removeTerrain()), trees = vi.fn(() => removeTrees());
  const cleanStale = reportLayerFailure('terrain', stale);
  const removeTerrain = reportLayerFailure('terrain', terrain), removeTrees = reportLayerFailure('trees', trees);
  try {
    mount(true);
    act(() => { cleanStale(); flight().setTelemetry({ ...flight().telemetry, status: 'blocked' }); });
    expect(find('[role="alert"]').textContent).toBe(lang === 'en' ? 'Flight layers unavailable' : 'שכבות הטיסה אינן זמינות');
    expect(button(lang === 'en' ? 'Exit flight' : 'יציאה מטיסה').disabled).toBe(false);
    act(() => flight().setTelemetry({ ...flight().telemetry, status: 'flying' }));
    expect(button(name)).toBeUndefined();
    act(() => flight().setTelemetry({ ...flight().telemetry, status: 'loading' }));
    act(() => { button(name).focus(); button(name).click(); });
    expect(stale).not.toHaveBeenCalled(); expect(terrain).toHaveBeenCalledOnce(); expect(trees).toHaveBeenCalledOnce();
    expect(button(name)).toBeUndefined(); expect(document.activeElement).toBe(find('.drone-hud'));
    key('Escape'); expect(flight().active).toBe(false);
  } finally { act(() => { cleanStale(); removeTerrain(); removeTrees(); }); }
});

it('composes physical keys, aliases, opposing directions and both shift keys without inheriting key repeats', () => {
  mount();
  key('KeyW', 'keydown', { repeat: true, key: "'" });
  key('KeyR', 'keydown', { ctrlKey: true });
  expect(flight().axes).toEqual(neutral);
  key('KeyW', 'keydown', { key: "'" }); key('ArrowUp'); key('KeyA'); key('KeyE'); key('KeyR'); key('ShiftLeft'); key('ShiftRight');
  expect(flight().axes).toEqual({ forward: 1, right: -1, turn: 1, lift: 1, boost: true });
  key('KeyW', 'keyup'); key('ShiftLeft', 'keyup');
  expect(flight().axes).toMatchObject({ forward: 1, boost: true });
  key('ArrowDown'); key('ArrowRight'); key('KeyQ'); key('KeyF');
  expect(flight().axes).toEqual({ ...neutral, boost: true });
  key('KeyA', 'keyup'); key('ArrowUp', 'keyup'); key('KeyE', 'keyup'); key('KeyR', 'keyup'); key('ShiftRight', 'keyup');
  expect(flight().axes).toEqual({ forward: -1, right: 1, turn: -1, lift: -1, boost: false });
  key('Space');
  expect(flight().brakeSeq).toBe(1); expect(flight().axes).toEqual(neutral);
  key('KeyS'); key('', 'keydown', { key: 'd' }); expect(flight().axes).toMatchObject({ forward: -1, right: 1 });
  expect(key('Home').defaultPrevented).toBe(true);
  expect(flight().homeSeq).toBe(1); expect(flight().axes).toEqual(neutral);
});

it('captures two Hebrew-layout thumbs independently, with physical right/up axes, a dead zone and cancellation', () => {
  useAppStore.setState({ lang: 'he' }); mount(true);
  const move = group('משטח תנועה'), look = group('משטח סיבוב וגובה');
  expect(find('[role="dialog"]').dir).toBe('rtl');
  expect(move.closest('[dir]')).toBe(look.closest('[dir]'));
  expect(move.closest<HTMLElement>('[dir]')!.dir).toBe('ltr');
  expect(move.compareDocumentPosition(look) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const leftCapture = padGeometry(move, 0), rightCapture = padGeometry(look, 200);
  key('ShiftLeft');
  pointer(move, 'pointerdown', 1, 53, 49);
  expect(flight().axes).toEqual({ ...neutral, boost: true });
  pointer(move, 'pointermove', 1, 50, 20);
  const fwd = flight().axes.forward;
  expect(fwd).toBeGreaterThan(0); expect(fwd).toBeLessThan(1);
  pointer(look, 'pointerdown', 2, 285, 15);
  expect(leftCapture.has(1) && rightCapture.has(2)).toBe(true);
  const { turn, lift } = flight().axes;
  expect(turn).toBeGreaterThan(0); expect(lift).toBeCloseTo(turn);
  pointer(move, 'pointerdown', 3, 0, 100); pointer(move, 'pointercancel', 3);
  expect(flight().axes.forward).toBe(fwd);
  pointer(move, 'pointercancel', 1);
  expect(leftCapture.size).toBe(0); expect(rightCapture.has(2)).toBe(true);
  expect(flight().axes).toEqual({ ...neutral, turn, lift, boost: true });
  pointer(look, 'pointermove', 2, 250, 300);
  expect(flight().axes.lift).toBe(-1);
  pointer(look, 'lostpointercapture', 2);
  pointer(look, 'pointermove', 2, 300, 50);
  expect(flight().axes).toEqual({ ...neutral, boost: true });
  pointer(move, 'pointerdown', 4, 95, 50); pointer(look, 'pointerdown', 5, 250, 10);
  pointer(window, 'pointerup', 4);
  expect(flight().axes).toMatchObject({ right: 0, boost: true }); expect(flight().axes.lift).toBeGreaterThan(0);
  pointer(look, 'pointerup', 5); expect(flight().axes).toEqual({ ...neutral, boost: true });
});

it('accumulates relative drag look only for the owner and suppresses wheel zoom, including after a lost release', () => {
  mount();
  const surface = group('Drag to look around');
  const capture = padGeometry(surface, 0);
  pointer(surface, 'pointerdown', 1, 160, 170, 'mouse');
  pointer(surface, 'pointermove', 2, 500, 300, 'touch');
  expect(flight().consumeLook()).toEqual({ yaw: 0, pitch: 0 });
  pointer(surface, 'pointermove', 1, 185, 140, 'mouse');
  const delta = flight().consumeLook();
  expect(delta.yaw).toBeGreaterThan(0); expect(delta.pitch).toBeGreaterThan(0);
  pointer(surface, 'pointermove', 1, 210, 110, 'mouse');
  expect(flight().consumeLook()).toEqual(delta);
  pointer(surface, 'pointermove', 1, 240, 100, 'mouse', 0);
  expect(capture.size).toBe(0);
  pointer(surface, 'pointermove', 1, 260, 100, 'mouse');
  expect(flight().consumeLook()).toEqual({ yaw: 0, pitch: 0 });
  const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 72 });
  const behind = vi.fn(); window.addEventListener('wheel', behind);
  try { surface.dispatchEvent(wheel); expect(wheel.defaultPrevented).toBe(true); expect(behind).not.toHaveBeenCalled(); }
  finally { window.removeEventListener('wheel', behind); }
});

it('pauses and clears for help, traps and restores focus, and consumes Escape before leaving flight', () => {
  mount();
  const move = group('Travel pad'), captured = padGeometry(move, 0);
  pointer(move, 'pointerdown', 1, 90, 50); key('KeyW');
  const help = button('Help');
  act(() => help.click());
  expect(flight().paused).toBe(true); expect(flight().axes).toEqual(neutral); expect(captured.size).toBe(0);
  const close = button('Close guide'); expect(document.activeElement).toBe(close);
  expect(key('Tab').defaultPrevented).toBe(true); expect(document.activeElement).toBe(close);
  key('KeyD'); pointer(move, 'pointermove', 1, 20, 10); expect(flight().axes).toEqual(neutral);
  key('Escape');
  expect(flight().active).toBe(true); expect(flight().paused).toBe(false); expect(document.activeElement).toBe(help);
  key('KeyW', 'keydown', { repeat: true }); expect(flight().axes).toEqual(neutral);
  act(() => button('Pause').click()); act(() => help.click()); act(() => button('Close guide').click());
  expect(flight().paused).toBe(true);
  act(() => button('Resume').click());
  expect(key('Space', 'keydown', { key: ' ' }).defaultPrevented).toBe(false); // Focused Help remains a native button.
  key('ArrowUp'); expect(document.activeElement).toBe(find('[role="dialog"]'));
  expect(key('Space').defaultPrevented).toBe(true); expect(flight().axes).toEqual(neutral);
  key('Escape'); expect(flight().active).toBe(false);
});

it('drops active keys, look and captured pads on blur, hidden tab, focus leaving the HUD or an external pause', () => {
  mount();
  const move = group('Travel pad'), surface = group('Drag to look around'), captured = padGeometry(move, 0);
  const hud = find('[role="dialog"]');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const outside = document.body.appendChild(document.createElement('button'));
  try {
    for (const reason of ['blur', 'hidden', 'focus', 'pause'] as const) {
      const brakeSeq=flight().brakeSeq;
      act(() => hud.focus()); key('KeyW');
      pointer(move, 'pointerdown', 1, 85, 50);
      pointer(surface, 'pointerdown', 2, 100, 100); pointer(surface, 'pointermove', 2, 120, 110);
      expect(flight().axes.forward).toBe(1); expect(captured.has(1)).toBe(true);
      if (reason === 'blur') act(() => { window.dispatchEvent(new Event('blur')); });
      if (reason === 'hidden') {
        hidden.mockReturnValue(true);
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        key('KeyS'); hidden.mockReturnValue(false);
      }
      if (reason === 'focus') act(() => outside.focus());
      if (reason === 'pause') act(() => flight().setPaused(true));
      if(reason==='blur'||reason==='hidden')expect(flight().brakeSeq).toBeGreaterThan(brakeSeq);
      expect(captured.size).toBe(0); expect(flight().axes).toEqual(neutral);
      pointer(surface, 'pointermove', 2, 180, 110); pointer(move, 'pointermove', 1, 50, 0);
      key('KeyW', 'keydown', { repeat: true });
      expect(flight().consumeLook()).toEqual({ yaw: 0, pitch: 0 }); expect(flight().axes).toEqual(neutral);
    }
  } finally { outside.remove(); }
});

it('uses mobile platform Back to dismiss the guide first, then exits on a fresh close request', () => {
  let watcher: EventTarget;
  vi.stubGlobal('CloseWatcher', class extends EventTarget {
    constructor() { super(); watcher = this; }
    destroy() {}
  });
  mount(true); act(() => button('Help').click());
  const guideWatcher = watcher!;
  act(() => { guideWatcher.dispatchEvent(new Event('close')); });
  expect(flight().active).toBe(true); expect(flight().paused).toBe(false); expect(document.activeElement).toBe(button('Help'));
  expect(watcher!).not.toBe(guideWatcher);
  act(() => { watcher.dispatchEvent(new Event('close')); });
  expect(flight().active).toBe(false); expect(host.childElementCount).toBe(0);
});

describe('opt-in discovery cockpit', () => {
  const fix: FlightFix = {position:[10,100,-10],home:[-10,70,-20],heading:Math.PI/2,elevation:.2,
    eye:[7,102,-10],target:[10,100,-10],fov:48};
  function begin(reading: Partial<GuideReading> = {}) {
    const g = useFlightGuide.getState(); g.begin();
    g.publish({fix,stop:'ridge',next:'terraces',mode:'still',reason:null,remaining:0,...reading});
  }
  const click = (selector: string) => act(() => find(selector).click());
  const input = (el:HTMLInputElement,value:string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
  });

  it('keeps checked chapter actions distinct from static jumps, camera look and interrupted recovery', () => {
    begin(); mount(true);
    expect(find('#flight-primary').textContent).toBe('Continue tour');
    click('#flight-primary'); expect(useFlightGuide.getState().action).toEqual({kind:'resume',stop:'terraces'});
    act(() => useFlightGuide.setState({mode:'tour',stop:null,next:'terraces'}));
    const surface = group('Drag to look around'); padGeometry(surface,0);
    pointer(surface,'pointerdown',2,45,20); pointer(surface,'pointermove',2,53,24); pointer(surface,'pointerup',2);
    expect(flight().consumeLook().yaw).toBeGreaterThan(0);
    expect(useFlightGuide.getState().action).toEqual({kind:'resume',stop:'terraces'});
    key('KeyW'); expect(flight().axes.forward).toBe(1);
    click('#flight-brake');
    expect(flight().paused).toBe(false); expect(flight().axes).toEqual(neutral);
    expect(useFlightGuide.getState().action).toEqual({kind:'pause'});
    click('#flight-navigate'); click('[data-flight-stop="terraces"]');
    expect(useFlightGuide.getState().action).toEqual({kind:'stop',stop:'terraces'});
    expect(flight().paused).toBe(false); expect(host.querySelector('.flight-sheet')).toBeNull();
    act(() => useFlightGuide.setState({mode:'still',stop:'terraces',next:'bend'}));
    click('#flight-navigate');click('#flight-orbit');expect(useFlightGuide.getState().action).toEqual({kind:'orbit'});
    act(() => useFlightGuide.setState({reason:'connection',stop:null,next:'city',mode:'still'}));
    click('#flight-navigate');expect(host.querySelector('#flight-resume-tour')).toBeNull();
    click('#flight-recovery-stop');expect(useFlightGuide.getState().action).toEqual({kind:'stop',stop:'city'});
  });

  it('supports dual physical pads, one-thumb steering, speed parity and checked steps without held contacts', () => {
    useAppStore.setState({lang:'he'}); begin(); mount(true);
    expect(find('.drone-pads').dir).toBe('ltr');
    click('#flight-faster');click('#flight-faster');expect(flight().speedMultiplier).toBe(4);
    expect(find('#flight-speed-reset').textContent).toBe('4×');click('#flight-slower');expect(flight().speedMultiplier).toBe(2);
    click('#flight-navigate');click('#flight-tab-controls');
    click('[data-flight-control="assist"]');click('#flight-close-navigation');
    const move = find('.drone-stick');padGeometry(move,0);
    pointer(move,'pointerdown',1,85,15);
    expect(flight().axes.forward).toBeGreaterThan(0);expect(flight().axes.turn).toBeCloseTo(flight().axes.forward);expect(flight().axes.right).toBe(0);
    pointer(move,'pointerup',1);
    click('[data-flight-step="lift:1"]');expect(useFlightGuide.getState().action).toEqual({kind:'step',axis:'lift',sign:1});
    click('#flight-speed-reset');expect(flight().speedMultiplier).toBe(1);
    click('#flight-navigate');click('#flight-tab-controls');click('[data-flight-control="steps"]');key('Escape');
    expect(host.querySelector('.drone-stick')).toBeNull();
    click('[data-flight-step="right:-1"]');expect(useFlightGuide.getState().action).toEqual({kind:'step',axis:'right',sign:-1});
    expect(flight().axes).toEqual(neutral);
    click('#flight-navigate');click('#flight-tab-controls');click('#flight-show-pads');key('Escape');
    expect(host.querySelector('.flight-step-keys')).toBeNull();expect(find('#flight-brake')).toBeTruthy();
  });

  it('clears inputs on resize and background interruption, and does not restart flight when leaving a search', () => {
    begin({mode:'tour',stop:null,next:'sea'});mount(true);
    const move=group('Travel pad'),captured=padGeometry(move,0);
    pointer(move,'pointerdown',1,90,50);key('KeyW');
    act(() => window.dispatchEvent(new Event('resize')));
    expect(captured.size).toBe(0);expect(flight().axes).toEqual(neutral);expect(flight().paused).toBe(false);
    click('#flight-navigate');click('#flight-tab-places');
    expect(document.activeElement).toBe(find('[data-flight-search]'));
    expect(key('KeyW').defaultPrevented).toBe(false);expect(key('Home').defaultPrevented).toBe(false);
    input(find('[data-flight-search]') as HTMLInputElement,'bend');
    click('[data-explore-place="stop-bend"]');
    expect(document.activeElement).toBe(find('.flight-place h4'));
    key('Escape');expect(flight().active).toBe(true);expect(document.activeElement).toBe(find('[data-explore-place="stop-bend"]'));
    expect((find('[data-flight-search]') as HTMLInputElement).value).toBe('bend');
    key('Escape');expect(flight().active).toBe(true);expect(flight().paused).toBe(false);
    expect(document.activeElement).toBe(find('#flight-navigate'));key('Escape');expect(flight().active).toBe(false);
  });

  it.each(['visibility','bfcache','freeze','blur','rotation'])('accepts a fresh touch after %s with no hidden frame and does not replay the old one',reason=>{
    begin({mode:'manual',stop:null});mount(true);
    const pad=group('Travel pad'),captured=padGeometry(pad,0),hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
    pointer(pad,'pointerdown',1,50,5);key('KeyR');expect(flight().axes.forward).toBeGreaterThan(.8);
    const cycle=()=>{
      if(reason==='visibility'){hidden.mockReturnValue(true);document.dispatchEvent(new Event('visibilitychange'));
        hidden.mockReturnValue(false);document.dispatchEvent(new Event('visibilitychange'));}
      else if(reason==='bfcache'){window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pageshow'));}
      else if(reason==='freeze'){document.dispatchEvent(new Event('freeze'));document.dispatchEvent(new Event('resume'));}
      else if(reason==='blur'){window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));}
      else window.dispatchEvent(new Event('orientationchange'));
    };
    act(cycle);expect(captured.size).toBe(0);expect(flight().axes).toEqual(neutral);expect(flight().paused).toBe(false);
    pointer(pad,'pointermove',1,50,1);key('KeyR','keydown',{repeat:true});expect(flight().axes).toEqual(neutral);
    pointer(pad,'pointerdown',3,95,50);expect(flight().axes.right).toBeGreaterThan(.8);pointer(pad,'pointerup',3);
    click('#flight-navigate');click('#flight-tab-places');const search=find('[data-flight-search]') as HTMLInputElement;
    input(search,'library');act(cycle);expect(search.value).toBe('library');expect(flight().paused).toBe(true);
    key('Escape');expect(flight().paused).toBe(false);
    act(()=>flight().setPaused(true));act(cycle);expect(flight().paused).toBe(true);
  });
  it('offers repeated speed changes on the main HUD by tap or key without changing the speed while typing',()=>{
    begin({mode:'manual'});mount(false);key('Equal');key('NumpadAdd');expect(flight().speedMultiplier).toBe(4);
    key('Minus');expect(flight().speedMultiplier).toBe(2);key('Digit1');expect(flight().speedMultiplier).toBe(1);
    click('#flight-navigate');click('#flight-tab-places');key('Equal');expect(flight().speedMultiplier).toBe(1);
    key('Escape');expect(find('#flight-faster').closest('[hidden],[inert]')).toBeNull();
  });

  it('pauses and clears the pilot before opening external composition and leaves the explorer snapshot to its owner', () => {
    const compose = vi.fn(() => {
      expect(flight().paused).toBe(true);
      expect(flight().axes).toEqual(neutral);
      expect(useFlightGuide.getState().action).toEqual({kind:'pause'});
    });
    begin({mode:'tour'});mount(false,{onCompose:compose});
    key('KeyW');click('#flight-navigate');click('#flight-postcard');
    expect(compose).toHaveBeenCalledOnce();expect(flight().active).toBe(true);
  });

  it('only a primary single tap identifies a building; inspection requires its own action and outline is temporary', () => {
    const resolve=vi.fn(()=>({plot:'1',building:'1B'})), remove=registerFlightIdentification(resolve);
    const project={plots:[{plot:'1',buildings:[{code:'1B',name_en:'Building 1B (South)',name_he:'בניין 1ב׳'}]}]} as Project1961Data;
    const inspect=vi.fn(), explorer=useAppStore.getState();
    try {
      begin({mode:'manual',stop:null,next:null});mount(true,{project,onInspect:inspect});
      const surface=find('#flight-look-surface');padGeometry(surface,0);
      const down=()=>pointer(surface,'pointerdown',1,20,20);
      const up=()=>pointer(surface,'pointerup',1,20,20,'touch',0);
      down();pointer(surface,'pointermove',1,50,20);pointer(surface,'pointermove',1,20,20);up();
      down();pointer(surface,'lostpointercapture',1);up();
      down();pointer(surface,'pointerdown',2,27,24);pointer(surface,'pointerup',2);up();
      down();pointer(find('#flight-brake'),'pointerdown',2);pointer(find('#flight-brake'),'pointerup',2);up();
      down();pointer(surface,'pointercancel',1);up();
      act(()=>flight().setPaused(false));
      pointer(surface,'pointerdown',2,20,20);pointer(surface,'pointerup',2,20,20);
      pointer(find('#flight-brake'),'pointerdown',1,20,20);pointer(find('#flight-brake'),'pointerup',1,20,20);
      act(()=>useFlightGuide.setState({mode:'tour'}));down();up();
      expect(resolve).not.toHaveBeenCalled();expect(useFlightIdentification.getState().picked).toBeNull();
      act(()=>useFlightGuide.setState({mode:'manual'}));down();pointer(surface,'pointermove',1,21,21);up();
      expect(resolve).toHaveBeenCalledOnce();expect(flight().paused).toBe(true);expect(inspect).not.toHaveBeenCalled();
      expect(find('.flight-place[data-picked-building="1B"] h4').textContent).toBe('Building 1B (South)');
      expect(host.querySelector('.flight-place #flight-jump-place,.flight-place #flight-look-place,.flight-place .flight-locator')).toBeNull();
      expect(useFlightIdentification.getState().picked).toEqual({plot:'1',building:'1B'});
      expect(useAppStore.getState().selectedPlot).toBe(explorer.selectedPlot);
      expect(useAppStore.getState().selectedBuildingCode).toBe(explorer.selectedBuildingCode);
      key('Escape');expect(flight().active).toBe(true);expect(useFlightIdentification.getState().picked).toBeNull();
      down();up();click('#flight-inspect-place');expect(inspect).toHaveBeenCalledWith('1','1B');
      act(()=>flight().setPaused(false));down();up();act(()=>flight().exit());
      expect(useFlightIdentification.getState().picked).toBeNull();
    } finally { remove(); }
    expect(identifyFlightBuilding(20,20)).toBeNull();
  });
});
