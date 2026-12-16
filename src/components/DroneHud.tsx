import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronUp, CircleHelp, Compass, Home, OctagonPause, Pause, Play, RotateCcw, RotateCw, X } from 'lucide-react';
import { canJumpToPlace, type ExplorePlace } from '../lib/explorePlaces';
import { clearFlightIdentification, identifyFlightBuilding, useFlightIdentification } from '../lib/flightIdentification';
import { useCloseRequest } from '../lib/useCloseRequest';
import { useSceneIssues } from '../lib/sceneIssues';
import { useDrone } from '../store/drone';
import {pageIsAway,stopInterruptedFlight,watchPageActivity} from '../lib/flightLifecycle';
import {FlightSpeed,handleSpeedKey} from './FlightSpeed';
import {SatelliteControl} from './SatelliteControl';
import {ESRI_WORLD_IMAGERY} from '../lib/geo';
import { useFlightGuide, type GuideAction, type StopId } from '../store/flightGuide';
import { useAppStore } from '../store/useAppStore';
import { FlightDiscovery, FlightLocator, flightLimitText, followingStop, stopById, type DiscoveryPanel, type DiscoveryProps } from './FlightDiscovery';
import './droneHud.css';

const copy = {
  en: {
    title: 'Drone flight', exit: 'Exit flight', exitShort: 'Exit', telemetry: 'Flight instruments',
    height: 'Height AGL', speed: 'Speed', heading: 'Heading', distance: 'From takeoff', m: 'm', mps: 'm/s',
    loading: 'Loading', flying: 'Flying', limited: 'Movement limited', blocked: 'Blocked',
    unavailable: 'Flight layers unavailable', retry: 'Retry layers',
    brake: 'Brake', home: 'Home', homeTitle: 'Return to takeoff', pause: 'Pause', resume: 'Resume', paused: 'Paused',
    help: 'Help', guide: 'Flight guide', close: 'Close guide', move: 'Travel', look: 'Turn / altitude',
    surface: 'Drag to look around', padMove: 'Travel pad', padLook: 'Turn and altitude pad',
    moveHint: 'Push up or down to fly forward or backward; push sideways to strafe.',
    lookHint: 'Push sideways to turn; push up to climb or down to descend.',
    desktopHint: 'WASD to fly · Drag to look', mobileHint: 'Use both pads together · Drag the view to look',
    guideHint: 'Drag the map to look around. Release a pad to let go, or brake to stop immediately.',
    bounds: 'Height is measured above the ground. Flight stays inside modeled terrain: coverage or clearance may limit movement, and an unsafe path or launch is blocked.',
    travelKeys: 'Forward, backward and sideways', turnKeys: 'Turn left / right', liftKeys: 'Climb / descend', boostKeys: 'Hold to fly faster',
  },
  he: {
    title: 'טיסת רחפן', exit: 'יציאה מטיסה', exitShort: 'יציאה', telemetry: 'נתוני טיסה',
    height: 'מעל הקרקע', speed: 'מהירות', heading: 'כיוון', distance: 'מרחק מהמוצא', m: 'מ׳', mps: 'מ׳/ש׳',
    loading: 'בטעינה', flying: 'בטיסה', limited: 'התנועה מוגבלת', blocked: 'התנועה חסומה',
    unavailable: 'שכבות הטיסה אינן זמינות', retry: 'טעינת השכבות מחדש',
    brake: 'בלימה', home: 'למוצא', homeTitle: 'חזרה לנקודת ההמראה', pause: 'השהיה', resume: 'המשך', paused: 'מושהה',
    help: 'עזרה', guide: 'מדריך טיסה', close: 'סגירת המדריך', move: 'תנועה', look: 'סיבוב / גובה',
    surface: 'גרירה כדי להביט סביב', padMove: 'משטח תנועה', padLook: 'משטח סיבוב וגובה',
    moveHint: 'דחיפה למעלה או למטה מניעה קדימה או אחורה. דחיפה הצידה מניעה לצדדים.',
    lookHint: 'דחיפה לצדדים מסובבת את הרחפן. דחיפה למעלה מגביהה אותו ולמטה מנמיכה אותו.',
    desktopHint: 'טיסה עם WASD · גרירה כדי להביט סביב', mobileHint: 'אפשר להפעיל את שני המשטחים יחד · גרירה למבט סביב',
    guideHint: 'גרירה על המפה משנה את כיוון המבט. שחרור המשטח מפסיק את הקלט; בלימה עוצרת מיד.',
    bounds: 'הגובה נמדד מעל הקרקע. הטיסה נשארת בתחום השטח הממודל: הכיסוי והמרווח ממכשולים עשויים להגביל תנועה. נתיב או המראה שאינם בטוחים נחסמים.',
    travelKeys: 'קדימה, אחורה ולצדדים', turnKeys: 'סיבוב שמאלה / ימינה', liftKeys: 'עלייה / ירידה', boostKeys: 'לחיצה רצופה לטיסה מהירה',
  },
};
type Copy = typeof copy.en;
type Slot = 'move' | 'look' | 'surface';
type Contact = { id: number; el: HTMLElement; x: number; y: number; radius: number; assisted: boolean };
const motionKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'ShiftLeft', 'ShiftRight']);
function keyCode(e: KeyboardEvent) {
  if (e.code && e.code !== 'Unidentified') return e.code;
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`;
  if (e.key === ' ') return 'Space';
  return e.key === 'Shift' ? (e.location === 2 ? 'ShiftRight' : 'ShiftLeft') : e.key;
}
const canFly = () => {
  const { active, paused } = useDrone.getState();
  return active && !paused && !pageIsAway();
};
function interruptGuidance() {
  const g = useFlightGuide.getState();
  // Don't replace a pending stationary entry or erase the engine's recovery stop.
  if (g.fix && !g.reason) g.send({kind:'pause'});
  useDrone.getState().setPaused(true);
}

// Keep held inputs outside React's render cycle; a pad owns only its own pointer and source.
class PilotInputs {
  private keys = new Set<string>();
  private contacts = new Map<Slot, Contact>();
  private down = new Set<number>();
  private tap?: {id:number; x:number; y:number; time:number; slop:number};
  constructor(private readonly identify?: (x:number,y:number)=>void) {}
  observeDown = (e: globalThis.PointerEvent) => {
    if (!this.identify) return;
    if (this.down.size) this.tap = undefined;
    this.down.add(e.pointerId);
  };

  key(code: string, down: boolean) {
    if (down) {
      if (!canFly() || this.keys.has(code)) return;
      this.tap = undefined;
      this.keys.add(code);
    } else if (!this.keys.delete(code)) return;
    const held = (...codes: string[]) => Number(codes.some(key => this.keys.has(key)));
    useDrone.getState().setInput('keys', {
      forward: held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'),
      right: held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
      turn: held('KeyE') - held('KeyQ'), lift: held('KeyR') - held('KeyF'),
      boost: !!held('ShiftLeft', 'ShiftRight'),
    });
  }

  start(slot: Slot, e: PointerEvent<HTMLElement>, assisted: boolean) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!canFly() || this.contacts.has(slot)) return;
    const el = e.currentTarget, rect = el.getBoundingClientRect();
    const radius = Math.min(rect.width, rect.height) / 2;
    if (slot !== 'surface' && radius <= 0) return;
    try { el.setPointerCapture?.(e.pointerId); } catch { return; }
    el.closest<HTMLElement>('.drone-hud')?.focus({ preventScroll: true });
    this.contacts.set(slot, { id: e.pointerId, el, radius, assisted,
      x: slot === 'surface' ? e.clientX : rect.left + rect.width / 2,
      y: slot === 'surface' ? e.clientY : rect.top + rect.height / 2 });
    el.dataset.engaged = 'true';
    const g = useFlightGuide.getState();
    if (slot === 'surface' && this.identify && this.down.size === 1 && !this.keys.size && e.isPrimary &&
      !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && g.fix && (g.mode === 'manual' || g.mode === 'still'))
      this.tap = {id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,slop:e.pointerType === 'touch' ? 8 : 4};
    if (slot !== 'surface') this.move(slot, e);
  }

  move(slot: Slot, e: PointerEvent<HTMLElement>) {
    const contact = this.contacts.get(slot);
    if (!contact || contact.id !== e.pointerId) return;
    if (!canFly() || (e.pointerType === 'mouse' && !(e.buttons & 1))) {
      this.release(slot);
      return;
    }
    const dx = e.clientX - contact.x, dy = e.clientY - contact.y;
    if (slot === 'surface') {
      if (this.tap) {
        if (Math.hypot(e.clientX-this.tap.x,e.clientY-this.tap.y) <= this.tap.slop) return;
        this.tap = undefined;
      }
      useDrone.getState().addLook(dx * 0.004, -dy * 0.004);
      contact.x = e.clientX; contact.y = e.clientY;
    } else {
      const length = Math.hypot(dx, dy), fraction = Math.min(1, length / contact.radius);
      const x = dx / (length || 1), y = -dy / (length || 1);
      const response = Math.max(0, (fraction - 0.14) / 0.86);
      useDrone.getState().setInput(slot, slot === 'move'
        ? { forward: y * response, [contact.assisted ? 'turn' : 'right']: x * response }
        : { turn: x * response, lift: y * response });
      contact.el.style.setProperty('--stick-x', `${x * fraction * contact.radius * 0.61}px`);
      contact.el.style.setProperty('--stick-y', `${-y * fraction * contact.radius * 0.61}px`);
    }
  }

  private release(slot: Slot, clearSource = true) {
    const contact = this.contacts.get(slot);
    if (!contact) return;
    this.contacts.delete(slot);
    if (slot === 'surface') this.tap = undefined;
    const { el, id } = contact;
    delete el.dataset.engaged;
    el.style.removeProperty('--stick-x'); el.style.removeProperty('--stick-y');
    if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    if (slot !== 'surface' && clearSource) useDrone.getState().setInput(slot, {});
  }

  end = (e: globalThis.PointerEvent) => {
    const tap = this.tap, surface = this.contacts.get('surface')?.el;
    const identify = tap?.id === e.pointerId && this.down.size === 1 && e.type === 'pointerup' && e.button === 0 &&
      !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.timeStamp-tap.time <= 450 &&
      Math.hypot(e.clientX-tap.x,e.clientY-tap.y) <= tap.slop && canFly() &&
      (!document.elementFromPoint || document.elementFromPoint(e.clientX,e.clientY) === surface);
    this.down.delete(e.pointerId);
    for (const [slot, contact] of this.contacts) if (contact.id === e.pointerId) this.release(slot);
    if (identify) this.identify?.(e.clientX,e.clientY);
  };
  owns(id: number) { return [...this.contacts.values()].some(contact => contact.id === id); }
  bindings(slot: Slot, assisted = false) {
    const lost = (e: PointerEvent<HTMLElement>) => {
      if (this.contacts.get(slot)?.id === e.pointerId) this.release(slot);
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => this.start(slot, e, assisted),
      onPointerMove: (e: PointerEvent<HTMLElement>) => this.move(slot, e),
      onLostPointerCapture: lost,
      onPointerLeave: (e: PointerEvent<HTMLElement>) => { if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) lost(e); },
    };
  }
  reset = () => {
    this.down.clear(); this.tap = undefined;
    this.keys.clear();
    for (const slot of this.contacts.keys()) this.release(slot, false);
    useDrone.getState().clearInput();
  };
}

function FlightInstruments({ text, paused, reason, place }: { text: Copy; paused: boolean; reason?: string | null; place?: string }) {
  const values = useDrone(s => s.telemetry);
  const metrics = [['height', text.height], ['speed', text.speed], ['heading', text.heading], ['distance', text.distance]];
  const readings = values.status === 'loading' || values.height === null ? null : [
    `${Math.round(values.height)} ${text.m}`, `${values.speed.toFixed(1)} ${text.mps}`,
    `${((Math.round(values.heading) % 360 + 360) % 360).toString().padStart(3, '0')}°`, `${Math.round(values.distance)} ${text.m}`,
  ];
  return <>
    <div className="drone-identity drone-panel">
      <Compass aria-hidden="true"/>
      <div><h2 id="drone-flight-title">{place ? <><span className="sr-only">{text.title} · </span>{place}</> : text.title}</h2>
        <span className="drone-status" role="status" data-status={values.status}>{reason ?? text[values.status]}{paused && ` · ${text.paused}`}</span>
      </div>
    </div>
    <dl className="drone-telemetry drone-panel" aria-label={text.telemetry}>
      {metrics.map(([name, label], i) => <div key={name}>
        <dt id={`drone-metric-${name}`}>{label}</dt>
        <dd><output name={name} aria-labelledby={`drone-metric-${name}`} aria-live="off"><bdi dir="ltr">{readings?.[i] ?? '—'}</bdi></output></dd>
      </div>)}
    </dl>
  </>;
}

function FlightLayerRecovery({ text, reset }: { text: Copy; reset: () => void }) {
  const layers = useSceneIssues(s => s.layers);
  const waiting = useDrone(s => s.telemetry.status === 'loading' || s.telemetry.status === 'blocked');
  if (!waiting || !layers.size) return null;
  return <div className="drone-recovery drone-panel">
    <span role="alert">{text.unavailable}</span>
    <button type="button" onClick={e => {
      // Retrying can immediately remove this button. Keep Escape and piloting in the HUD.
      e.currentTarget.closest<HTMLElement>('.drone-hud')?.focus({ preventScroll: true });
      reset();
      for (const retry of new Set(useSceneIssues.getState().layers.values())) retry();
    }}>{text.retry}</button>
  </div>;
}
function FlightMapControl(){
  const credit=useAppStore(s=>s.aerialVisible&&s.satelliteOverlay&&s.visualStyle==='concept');
  return <div className="flight-map-control"><SatelliteControl/>{credit&&<a className="flight-map-credit" href={ESRI_WORLD_IMAGERY}
    dir="ltr" target="_blank" rel="noreferrer">© Esri World Imagery · Vantor</a>}</div>;
}

function Stick({ slot, text, controls, assisted }: { slot: 'move' | 'look'; text: Copy; controls: PilotInputs; assisted?: {name:string;hint:string} }) {
  const travel = slot === 'move', Left = travel && !assisted ? ArrowLeft : RotateCcw, Right = travel && !assisted ? ArrowRight : RotateCw;
  return <div className="drone-stick-wrap">
    <div className="drone-stick" role="group" aria-label={assisted?.name ?? (travel ? text.padMove : text.padLook)}
      aria-description={assisted?.hint ?? (travel ? text.moveHint : text.lookHint)} {...controls.bindings(slot, !!assisted)}>
      <ArrowUp className="drone-up" aria-hidden="true"/><Right className="drone-right" aria-hidden="true"/>
      <ArrowDown className="drone-down" aria-hidden="true"/><Left className="drone-left" aria-hidden="true"/>
      <i className="drone-thumb" aria-hidden="true"/>
    </div>
    <span className="drone-stick-label" dir="auto">{assisted?.name ?? (travel ? text.move : text.look)}</span>
  </div>;
}

function usePilotLifecycle(root: RefObject<HTMLDivElement | null>, controls: PilotInputs, onInterrupt?: (next:StopId)=>void) {
  const guided = !!onInterrupt;
  useLayoutEffect(() => {
    const hud = root.current!;
    hud.focus({ preventScroll: true });
    const stop = () => {
      controls.reset();
      const g=useFlightGuide.getState();
      if(g.mode==='tour'&&g.next)onInterrupt?.(g.next);
    };
    const park=()=>{stop();stopInterruptedFlight();};
    const unwatch=watchPageActivity(event=>{if(event!=='back')stop();});
    const loseFocus = (e: FocusEvent) => { if (e.relatedTarget instanceof Node && !hud.contains(e.relatedTarget)) park(); };
    const blockWheel = (e: WheelEvent) => {
      if (guided ? !e.ctrlKey && !(e.target instanceof Element && e.target.closest('.flight-sheet')) :
        e.ctrlKey || !(e.target instanceof Element && e.target.closest('.drone-guide'))) e.preventDefault();
      e.stopPropagation();
    };
    const blockGesture = (e: Event) => { if (!guided) e.preventDefault(); };
    hud.addEventListener('wheel', blockWheel, { passive: false });
    hud.addEventListener('gesturestart', blockGesture, { passive: false });
    hud.addEventListener('gesturechange', blockGesture, { passive: false });
    if (guided) hud.addEventListener('focusout', loseFocus);
    window.addEventListener('pointerdown', controls.observeDown, true);
    window.addEventListener('pointerup', controls.end, true);
    const cancel = guided ? (e: globalThis.PointerEvent) => {if (controls.owns(e.pointerId)) park(); else controls.end(e);} : controls.end;
    window.addEventListener('pointercancel', cancel, true);
    return () => {
      hud.removeEventListener('wheel', blockWheel);
      hud.removeEventListener('gesturestart', blockGesture); hud.removeEventListener('gesturechange', blockGesture);
      unwatch();hud.removeEventListener('focusout', loseFocus);
      window.removeEventListener('pointerdown', controls.observeDown, true);
      window.removeEventListener('pointerup', controls.end, true); window.removeEventListener('pointercancel', cancel, true);
      controls.reset();
    };
  }, [controls, root, guided, onInterrupt]);
}

function ActiveHud({ isMobile }: { isMobile: boolean }) {
  const lang = useAppStore(s => s.lang), text = copy[lang], paused = useDrone(s => s.paused);
  const [controls] = useState(() => new PilotInputs());
  const [help, setHelp] = useState(false);
  const root = useRef<HTMLDivElement>(null), helpButton = useRef<HTMLButtonElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const pausedBeforeHelp = useRef(false), returnFromHelp = useRef(false);

  usePilotLifecycle(root, controls);
  useLayoutEffect(() => { if (paused) controls.reset(); }, [controls, paused]);
  useLayoutEffect(() => {
    if (help) closeButton.current?.focus({ preventScroll: true });
    else if (returnFromHelp.current) {
      helpButton.current?.focus({ preventScroll: true }); returnFromHelp.current = false;
    }
  }, [help]);

  function showHelp(open: boolean) {
    controls.reset();
    const state = useDrone.getState();
    if (open) pausedBeforeHelp.current = state.paused;
    returnFromHelp.current = true;
    state.setPaused(open || pausedBeforeHelp.current);
    setHelp(open);
  }
  function command(name: 'exit' | 'home' | 'brake' | 'pause') {
    controls.reset();
    const state = useDrone.getState();
    if (name === 'pause') state.setPaused(!state.paused);
    else state[name]();
  }
  useCloseRequest(isMobile && !help, () => command('exit'));
  useCloseRequest(isMobile && help, () => showHelp(false));
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    const code = keyCode(e);
    if (code === 'Tab') {
      const region = help ? e.currentTarget.querySelector('.drone-guide')! : e.currentTarget;
      const buttons = Array.from(region.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const next = e.shiftKey ? buttons.at(-1) : buttons[0];
      if (next && (e.target === e.currentTarget || e.target === (e.shiftKey ? buttons[0] : buttons.at(-1)))) {
        e.preventDefault(); next.focus();
      }
      return;
    }
    if (code === 'Escape' || code === 'KeyH' || e.key === '?') {
      e.preventDefault();
      if (!e.repeat) {
        if (help || code !== 'Escape') showHelp(!help); else command('exit');
      }
      return;
    }
    // Buttons keep native Space/Enter activation when reached by Tab.
    if ((code === 'Space' || e.key === ' ') && (e.target as Element).closest('button')) return;
    if (help || pageIsAway()) return;
    if(handleSpeedKey(e))return;
    if (motionKeys.has(code)) {
      e.preventDefault();
      if (!e.repeat && canFly()) {
        if (!code.startsWith('Shift')) root.current?.focus({ preventScroll: true });
        controls.key(code, true);
      }
    } else if (code === 'Space' || code === 'Home' || code === 'KeyP') {
      e.preventDefault();
      if (!e.repeat) command(code === 'Space' ? 'brake' : code === 'Home' ? 'home' : 'pause');
    }
  }

  return <div className="drone-hud" lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'} ref={root}
    role="dialog" aria-modal="true" aria-labelledby="drone-flight-title" aria-describedby="drone-flight-hint" tabIndex={-1}
    onKeyDown={keyDown} onKeyUp={e => { e.stopPropagation(); controls.key(keyCode(e), false); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) controls.reset(); }}
    onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()}
    onClick={e => e.stopPropagation()} onDoubleClick={e => { e.preventDefault(); e.stopPropagation(); }}>
    <div className="drone-deck" inert={help}>
      <div className="drone-look-surface" role="group" aria-label={text.surface} {...controls.bindings('surface')}/>
      <header className="drone-header">
        <FlightInstruments text={text} paused={paused}/>
        <button className="drone-exit drone-panel" type="button" aria-label={text.exit} aria-keyshortcuts="Escape" onClick={() => command('exit')}>
          <X aria-hidden="true"/>{text.exitShort}</button>
        <FlightMapControl/>
        <FlightLayerRecovery text={text} reset={controls.reset}/>
      </header>
      <div className="drone-pads" dir="ltr" aria-disabled={paused}>
        <Stick slot="move" text={text} controls={controls}/><Stick slot="look" text={text} controls={controls}/>
      </div>
      <div className="drone-tools">
        <FlightSpeed/>
        <p id="drone-flight-hint">{isMobile ? text.mobileHint : text.desktopHint}</p>
        <div className="drone-actions drone-panel">
          <button type="button" aria-label={text.homeTitle} title={text.homeTitle} aria-keyshortcuts="Home" onClick={() => command('home')}><Home aria-hidden="true"/>{text.home}</button>
          <button type="button" aria-keyshortcuts="Space" onClick={() => command('brake')}><OctagonPause aria-hidden="true"/>{text.brake}</button>
          <button type="button" aria-keyshortcuts="P" onClick={() => command('pause')}>{paused ? <Play aria-hidden="true"/> : <Pause aria-hidden="true"/>}{paused ? text.resume : text.pause}</button>
          <button type="button" ref={helpButton} aria-haspopup="dialog" aria-expanded={help} aria-keyshortcuts="H" onClick={() => showHelp(true)}><CircleHelp aria-hidden="true"/>{text.help}</button>
        </div>
      </div>
    </div>
    {help && <div className="drone-guide-layer">
      <section className="drone-guide drone-panel" aria-modal="true" role="dialog" aria-labelledby="drone-guide-title">
        <div className="drone-guide-heading"><h3 id="drone-guide-title">{text.guide}</h3>
          <button type="button" ref={closeButton} aria-label={text.close} onClick={() => showHelp(false)}><X aria-hidden="true"/></button></div>
        <p>{text.guideHint}</p>
        <p><strong>{text.padMove}: </strong>{text.moveHint}</p>
        <p><strong>{text.padLook}: </strong>{text.lookHint}</p>
        <dl>{[['WASD / ↑↓←→', text.travelKeys], ['Q / E', text.turnKeys], ['R / F', text.liftKeys],
          ['Shift', text.boostKeys], ['Space', text.brake], ['Home', text.homeTitle], ['Esc', text.exit]].map(([key, action]) =>
          <div key={key}><dt dir="ltr"><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}</dl>
        <p>{text.bounds}</p>
      </section>
    </div>}
  </div>;
}

const guideCopy = {
  en: {
    nav: 'Navigate', mode: 'Pilot controls',
    pads: 'Two pads', assist: 'One thumb', steps: 'Tap to step', show: 'Show on-screen controls',
    assisted: 'Travel / turn', assistHint: 'Push up or down to travel, sideways to turn. Tap the height controls to climb or descend.',
    stepHint: 'Tap once for one checked movement. Arrows are relative to the aircraft.',
    dismiss: 'Dismiss flight hint', hints: 'Show pilot hint', reset: 'Reset to launch', keys: 'Keyboard & free look',
    recovery: 'Choose a stop', take: 'Take control', next: 'Continue tour', rejoin: 'Resume tour', orbit: 'Pause orbit', pause: 'Pause tour',
    fwd: 'Forward', back: 'Backward', left: 'Move left', right: 'Move right', ccw: 'Turn left', cw: 'Turn right', up: 'Climb', down: 'Descend',
    hint: 'Tap a project building in free flight, or use Navigate to find places.',
  },
  he: {
    nav: 'ניווט', mode: 'פקדי הטיסה',
    pads: 'שני משטחים', assist: 'אגודל אחד', steps: 'תנועה בהקשה', show: 'הצגת פקדים על המסך',
    assisted: 'תנועה / סיבוב', assistHint: 'דחיפה למעלה או למטה לתנועה, ולצדדים לסיבוב. לשינוי גובה מקישים על פקדי הגובה.',
    stepHint: 'כל הקשה מבצעת צעד בדוק אחד. הכיוונים יחסיים לרחפן.',
    dismiss: 'הסתרת רמז הטיסה', hints: 'הצגת רמז טיסה', reset: 'איפוס לנקודת ההמראה', keys: 'מקלדת ומבט חופשי',
    recovery: 'בחירת תחנה', take: 'שליטה ידנית', next: 'המשך הסיור', rejoin: 'חזרה לסיור', orbit: 'השהיית הקפה', pause: 'השהיית הסיור',
    fwd: 'קדימה', back: 'אחורה', left: 'תנועה שמאלה', right: 'תנועה ימינה', ccw: 'סיבוב שמאלה', cw: 'סיבוב ימינה', up: 'עלייה', down: 'ירידה',
    hint: 'בטיסה חופשית אפשר להקיש על בניין בפרויקט, או למצוא מקומות דרך הניווט.',
  },
};
type PilotMode = 'pads' | 'assist' | 'steps';
type Step = Extract<GuideAction,{kind:'step'}>;
const steps = [
  ['left','right',-1,ArrowLeft], ['fwd','forward',1,ArrowUp], ['back','forward',-1,ArrowDown], ['right','right',1,ArrowRight],
  ['ccw','turn',-1,RotateCcw], ['up','lift',1,ChevronUp], ['down','lift',-1,ChevronDown], ['cw','turn',1,RotateCw],
] as const;
function StepKeys({text, heightOnly, step}: {text:typeof guideCopy.en; heightOnly?:boolean; step:(action:Step)=>void}) {
  return <div dir="ltr" className={`flight-step-keys${heightOnly ? ' height-only' : ''}`} role="group" aria-label={text.steps}>
    {steps.filter(([,axis]) => !heightOnly || axis === 'lift').map(([label,axis,sign,Icon]) =>
      <button key={label} type="button" className="drone-panel" data-flight-step={`${axis}:${sign}`} aria-label={text[label]}
        title={text[label]} onClick={() => step({kind:'step',axis,sign})}><Icon aria-hidden="true"/><span dir="auto">{text[label]}</span></button>)}
  </div>;
}
function GuidedHud({ isMobile, ...discovery }: DiscoveryProps & {isMobile:boolean}) {
  const lang = useAppStore(s => s.lang), text = copy[lang], t = guideCopy[lang];
  const paused = useDrone(s => s.paused), mode = useFlightGuide(s => s.mode), stop = useFlightGuide(s => s.stop);
  const next = useFlightGuide(s => s.next), reason = useFlightGuide(s => s.reason);
  const midChapter=useFlightGuide(s=>s.mode==='still'&&s.remaining>0&&!s.stop&&!!s.next);
  const ready = useFlightGuide(s => !!s.fix);
  const root = useRef<HTMLDivElement>(null), opener = useRef<HTMLElement | null>(null);
  const previous = useRef<DiscoveryPanel | null>(null);
  const resumeManual = useRef(false);
  const onIdentify = useRef<(x:number,y:number)=>void>(()=>{});
  const [controls] = useState(() => new PilotInputs((x,y)=>onIdentify.current(x,y)));
  const identified = useFlightIdentification(s=>s.picked);
  const [panel,setPanel] = useState<DiscoveryPanel | null>(null), [selected,select] = useState<ExplorePlace | null>(null);
  const [lastTarget,remember] = useState<StopId | null>(null);
  const [pilot,setPilot] = useState<PilotMode>('pads'), [pads,setPads] = useState(isMobile), [hint,setHint] = useState(true);
  // Keep the intended chapter while paused or after manual takeover, but not after arrival.
  const target = next ?? (lastTarget !== stop ? lastTarget : null) ?? followingStop(stop);
  const destination = selected && canJumpToPlace(selected) ? selected : stopById(target) ?? stopById(stop);
  const moving = mode === 'tour' || mode === 'orbit';
  const rejoining = !!target && (lastTarget === target || reason === 'connection'||midChapter);
  usePilotLifecycle(root, controls, remember);
  useLayoutEffect(() => clearFlightIdentification, []);
  useLayoutEffect(() => { if (panel !== 'place') clearFlightIdentification(); },[panel]);
  useLayoutEffect(() => { if (paused) controls.reset(); }, [controls, paused]);
  useLayoutEffect(() => {
    const hud = root.current!, prev = previous.current; previous.current = panel;
    if (panel === 'place') hud.querySelector<HTMLElement>('.flight-place h4')?.focus();
    else if (panel === 'places') {
      const result = prev === 'place' && selected ? Array.from(hud.querySelectorAll<HTMLElement>('[data-explore-place]'))
        .find(el => el.dataset.explorePlace === selected.id) : null;
      (result ?? hud.querySelector<HTMLElement>('[data-flight-search]'))?.focus({preventScroll:true});
    } else if (panel) hud.querySelector<HTMLElement>(prev ? `#flight-tab-${panel}` : '#flight-close-navigation')?.focus({preventScroll:true});
    else if (prev && (hud.contains(document.activeElement) || document.activeElement === document.body))
      (opener.current?.isConnected ? opener.current : hud).focus({preventScroll:true});
    if (panel && prev !== panel) hud.querySelector<HTMLElement>('.flight-sheet-body')?.scrollTo?.(0,0);
  }, [panel,selected]);

  function pauseFlight() {
    controls.reset();
    const g = useFlightGuide.getState();
    if (g.mode === 'tour' && g.next) remember(g.next);
    if (g.mode === 'manual') remember(null);
    interruptGuidance();
  }
  function openPanel(where: DiscoveryPanel, trigger?: HTMLElement) {
    opener.current = trigger ?? root.current?.querySelector('#flight-navigate') ?? null;
    resumeManual.current = !useDrone.getState().paused;
    pauseFlight(); setPanel(where);
  }
  onIdentify.current = (x,y) => {
    if (panel || !ready || !discovery.project || (mode !== 'still' && mode !== 'manual')) return;
    const hit = identifyFlightBuilding(x,y);
    if (!hit || !discovery.project.plots.find(p=>p.plot===hit.plot)?.buildings.some(b=>b.code===hit.building)) return;
    useFlightIdentification.setState({picked:hit});
    openPanel('place');
  };
  function closePanel() {
    // The guide was stopped, not suspended: leaving search never restarts a chapter.
    if (resumeManual.current) useDrone.getState().setPaused(false);
    resumeManual.current = false;
    setPanel(null);
  }
  function closeTop() {
    if (panel === 'place' && !identified) setPanel('places');
    else if (panel) closePanel();
    else { controls.reset(); useDrone.getState().exit(); }
  }
  function act(action: GuideAction) {
    controls.reset();
    if (action.kind === 'resume') { remember(action.stop); select(null); }
    if (action.kind === 'stop' || action.kind === 'jump') remember(null);
    if (action.kind === 'stop' || action.kind === 'orbit') select(null);
    if (action.kind === 'takeover' && next) remember(next);
    if (useDrone.getState().paused) useDrone.getState().setPaused(false);
    opener.current = root.current; resumeManual.current = false;
    useFlightGuide.getState().send(action); setPanel(null);
    root.current?.focus({preventScroll:true});
  }
  function brake() {
    controls.reset();
    const g = useFlightGuide.getState();
    if (g.mode === 'tour' && g.next) remember(g.next);
    if (g.fix && !g.reason) g.send({kind:'pause'});
    // Brake ends the chapter and zeros momentum. A new manual input can fly immediately.
    useDrone.getState().brake();
  }
  function home() {
    controls.reset(); select(null); remember(null);
    useFlightGuide.getState().send({kind:'pause'}); useDrone.getState().setPaused(false); useDrone.getState().home();
    opener.current = root.current; resumeManual.current = false;
    setPanel(null); root.current?.focus({preventScroll:true});
  }
  const intent = reason === 'connection' ? 'recover' : moving && !paused ? 'pause' :
    paused ? target && rejoining ? 'tour' : 'manual' :
    mode === 'still' ? target && (stop || rejoining) ? 'tour' : 'manual' : 'pause';
  const primaryLabel = intent === 'recover' ? t.recovery : intent === 'manual' ? (paused ? text.resume : t.take) :
    intent === 'tour' ? (rejoining ? t.rejoin : t.next) : mode === 'orbit' ? t.orbit : mode === 'tour' ? t.pause : text.pause;
  function primary() {
    if (intent === 'recover') openPanel('tour', root.current?.querySelector('#flight-primary') ?? undefined);
    else if (intent === 'tour' && target) act({kind:'resume',stop:target});
    else if (intent === 'manual') act({kind:'takeover'});
    else pauseFlight();
  }
  const release = (callback: () => void) => { pauseFlight(); resumeManual.current = false; setPanel(null); callback(); };
  useCloseRequest(isMobile && !panel, closeTop);
  useCloseRequest(isMobile && !!panel && panel !== 'place', closeTop);
  useCloseRequest(isMobile && panel === 'place', closeTop);
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    const code = keyCode(e);
    if (code === 'Escape') {
      if (panel === 'controls' && root.current?.querySelector('details[open]')) {
        e.preventDefault(); if (!e.repeat) { const el = root.current.querySelector('details')!; el.open = false; el.querySelector('summary')?.focus(); }
      } else { e.preventDefault(); if (!e.repeat) closeTop(); }
      return;
    }
    if (code === 'Tab') {
      const region = panel ? root.current?.querySelector('.flight-sheet') : root.current;
      const all = Array.from(region?.querySelectorAll<HTMLElement>('button:not(:disabled),input,summary') ?? [])
        .filter(el => !el.closest('[hidden],[inert]'));
      const first = all[0], last = all.at(-1), active = document.activeElement;
      if (first && last && (active === root.current || !region?.contains(active) || (e.shiftKey ? active === first : active === last))) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (panel || (e.target as Element).closest('input,textarea,select,[contenteditable=true]') || pageIsAway()) return;
    if ((code === 'Space' || e.key === ' ') && (e.target as Element).closest('button')) return;
    if(handleSpeedKey(e))return;
    if (code === 'KeyH' || e.key === '?') { e.preventDefault(); if (!e.repeat) openPanel('controls'); }
    else if (motionKeys.has(code)) {
      e.preventDefault();
      if (!e.repeat && canFly()) { if (!code.startsWith('Shift')) root.current?.focus({preventScroll:true}); controls.key(code,true); }
    } else if (code === 'Space' || code === 'Home' || code === 'KeyP') {
      e.preventDefault(); if (!e.repeat) { if (code === 'Space') brake(); else if (code === 'Home') home(); else primary(); }
    }
  }
  return <div ref={root} tabIndex={-1} className="drone-hud guided-hud" lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'}
    role="dialog" aria-modal="true" aria-labelledby="drone-flight-title" data-guide-mode={mode}
    onKeyDown={keyDown} onKeyUp={e => { e.stopPropagation(); controls.key(keyCode(e),false); }}
    onContextMenu={e => e.preventDefault()} onDragStart={e => e.preventDefault()} onClick={e => e.stopPropagation()}>
    <div className="drone-deck guided-deck" inert={!!panel}>
      <div className="drone-look-surface" id="flight-look-surface" role="group" aria-label={text.surface}
        aria-description={lang === 'he' ? 'הקשה על בניין פרויקט גלוי מציגה את שמו. גרירה משנה את המבט.' :
          'Tap a visible project building to identify it. Drag to look around.'} {...controls.bindings('surface')}/>
      <header className="drone-header">
        <FlightInstruments text={text} paused={paused} reason={flightLimitText(reason,lang)} place={stopById(stop)?.name[lang]}/>
        <button id="flight-exit" className="drone-exit drone-panel" type="button" aria-keyshortcuts="Escape" aria-label={text.exit}
          onClick={closeTop}><X aria-hidden="true"/>{text.exitShort}</button>
        <div className="flight-hud-locator drone-panel">
          <FlightLocator lang={lang} directory={discovery.directory} crestBounds={discovery.crestBounds} destination={destination}/>
        </div>
        <FlightMapControl/>
        <FlightLayerRecovery text={text} reset={controls.reset}/>
      </header>
      {pads && <div className={`drone-pads flight-pilot-${pilot}`} dir="ltr" aria-disabled={paused && pilot !== 'steps'}>
        {pilot === 'steps' ? <StepKeys text={t} step={act}/> : <>
          <Stick slot="move" text={text} controls={controls} assisted={pilot === 'assist' ? {name:t.assisted,hint:t.assistHint} : undefined}/>
          {pilot === 'pads' ? <Stick slot="look" text={text} controls={controls}/> : <StepKeys text={t} step={act} heightOnly/>}
        </>}
      </div>}
      <div className="drone-tools">
        <FlightSpeed/>
        {hint && <div className="flight-pilot-hint drone-panel"><p id="guided-flight-hint">{t.hint}</p>
          <button type="button" aria-label={t.dismiss} onClick={() => {setHint(false); root.current?.querySelector<HTMLElement>('#flight-navigate')?.focus();}}><X aria-hidden="true"/></button></div>}
        <div className="drone-actions drone-panel">
          <button type="button" id="flight-navigate" aria-haspopup="dialog" aria-expanded={!!panel} onClick={e => openPanel('tour',e.currentTarget)}>
            <Compass aria-hidden="true"/>{t.nav}</button>
          <button type="button" id="flight-brake" aria-keyshortcuts="Space" onClick={brake}><OctagonPause aria-hidden="true"/>{text.brake}</button>
          <button type="button" id="flight-primary" aria-keyshortcuts="P" disabled={!ready && !paused} onClick={primary}>
            {intent === 'pause' ? <Pause aria-hidden="true"/> : <Play aria-hidden="true"/>}{primaryLabel}</button>
        </div>
      </div>
    </div>
    {panel && <FlightDiscovery {...discovery} lang={lang} panel={panel} setPanel={setPanel} close={closePanel}
      selected={selected} identified={identified} choose={p => {clearFlightIdentification();select(p);setPanel('place');}}
      target={target} resumeLabel={rejoining} destination={destination}
      act={act} external={release} controls={<section className="flight-pilot-settings">
        <h4>{t.mode}</h4>
        <div className="flight-choices">{(['pads','assist','steps'] as const).map(opt => <button key={opt} type="button"
          data-flight-control={opt} aria-pressed={opt === pilot} onClick={() => {controls.reset();setPilot(opt);setPads(true);}}>{t[opt]}</button>)}</div>
        <p>{pilot === 'pads' ? `${text.moveHint} ${text.lookHint}` : pilot === 'assist' ? t.assistHint : t.stepHint}</p>
        <div className="flight-setting-list">
          <button id="flight-show-pads" type="button" role="switch" aria-checked={pads} onClick={() => {controls.reset();setPads(!pads);}}>
            {t.show}<i aria-hidden="true"/></button>
          <button type="button" role="switch" aria-checked={hint} onClick={() => setHint(!hint)}>{t.hints}<i aria-hidden="true"/></button>
        </div>
        <details><summary>{t.keys}</summary><p>{text.guideHint}</p>
          <dl>{[['WASD / ↑↓←→',text.travelKeys],['Q / E',text.turnKeys],['R / F',text.liftKeys],['Shift',text.boostKeys],
            ['Space',text.brake],['Home',t.reset],['Esc',text.exit]].map(([key,action]) => <div key={key}><dt dir="ltr"><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}</dl>
          <p>{text.bounds}</p>
        </details>
        <button type="button" id="flight-home" onClick={home}><Home aria-hidden="true"/>{t.reset}</button>
      </section>}/>}
  </div>;
}

export function DroneHud(props: DiscoveryProps & { isMobile: boolean }) {
  const active = useDrone(s => s.active), guided = useFlightGuide(s => s.enabled);
  return active ? guided ? <GuidedHud {...props}/> : <ActiveHud isMobile={props.isMobile}/> : null;
}
