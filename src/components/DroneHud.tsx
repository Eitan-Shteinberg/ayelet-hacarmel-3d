import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleHelp, Compass, Home, OctagonPause, Pause, Play, RotateCcw, RotateCw, X } from 'lucide-react';
import { useCloseRequest } from '../lib/useCloseRequest';
import { useSceneIssues } from '../lib/sceneIssues';
import { useDrone } from '../store/drone';
import { useAppStore } from '../store/useAppStore';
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
type Contact = { id: number; el: HTMLElement; x: number; y: number; radius: number };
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
  return active && !paused && !document.hidden;
};

// Keep held inputs outside React's render cycle; a pad owns only its own pointer and source.
class PilotInputs {
  private keys = new Set<string>();
  private contacts = new Map<Slot, Contact>();

  key(code: string, down: boolean) {
    if (down) {
      if (!canFly() || this.keys.has(code)) return;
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

  start(slot: Slot, e: PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!canFly() || this.contacts.has(slot)) return;
    const el = e.currentTarget, rect = el.getBoundingClientRect();
    const radius = Math.min(rect.width, rect.height) / 2;
    if (slot !== 'surface' && radius <= 0) return;
    try { el.setPointerCapture?.(e.pointerId); } catch { return; }
    el.closest<HTMLElement>('.drone-hud')?.focus({ preventScroll: true });
    this.contacts.set(slot, { id: e.pointerId, el, radius,
      x: slot === 'surface' ? e.clientX : rect.left + rect.width / 2,
      y: slot === 'surface' ? e.clientY : rect.top + rect.height / 2 });
    el.dataset.engaged = 'true';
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
      useDrone.getState().addLook(dx * 0.004, -dy * 0.004);
      contact.x = e.clientX; contact.y = e.clientY;
    } else {
      const length = Math.hypot(dx, dy), fraction = Math.min(1, length / contact.radius);
      const x = dx / (length || 1), y = -dy / (length || 1);
      const response = Math.max(0, (fraction - 0.14) / 0.86);
      useDrone.getState().setInput(slot, slot === 'move'
        ? { forward: y * response, right: x * response } : { turn: x * response, lift: y * response });
      contact.el.style.setProperty('--stick-x', `${x * fraction * contact.radius * 0.61}px`);
      contact.el.style.setProperty('--stick-y', `${-y * fraction * contact.radius * 0.61}px`);
    }
  }

  private release(slot: Slot, clearSource = true) {
    const contact = this.contacts.get(slot);
    if (!contact) return;
    this.contacts.delete(slot);
    const { el, id } = contact;
    delete el.dataset.engaged;
    el.style.removeProperty('--stick-x'); el.style.removeProperty('--stick-y');
    if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    if (slot !== 'surface' && clearSource) useDrone.getState().setInput(slot, {});
  }

  end = (e: { pointerId: number }) => {
    for (const [slot, contact] of this.contacts) if (contact.id === e.pointerId) this.release(slot);
  };
  bindings(slot: Slot) {
    const lost = (e: PointerEvent<HTMLElement>) => {
      if (this.contacts.get(slot)?.id === e.pointerId) this.release(slot);
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => this.start(slot, e),
      onPointerMove: (e: PointerEvent<HTMLElement>) => this.move(slot, e),
      onLostPointerCapture: lost,
      onPointerLeave: (e: PointerEvent<HTMLElement>) => { if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) lost(e); },
    };
  }
  reset = () => {
    this.keys.clear();
    for (const slot of this.contacts.keys()) this.release(slot, false);
    useDrone.getState().clearInput();
  };
}

function FlightInstruments({ text, paused }: { text: Copy; paused: boolean }) {
  const values = useDrone(s => s.telemetry);
  const metrics = [['height', text.height], ['speed', text.speed], ['heading', text.heading], ['distance', text.distance]];
  const readings = values.status === 'loading' || values.height === null ? null : [
    `${Math.round(values.height)} ${text.m}`, `${values.speed.toFixed(1)} ${text.mps}`,
    `${((Math.round(values.heading) % 360 + 360) % 360).toString().padStart(3, '0')}°`, `${Math.round(values.distance)} ${text.m}`,
  ];
  return <>
    <div className="drone-identity drone-panel">
      <Compass aria-hidden="true"/>
      <div><h2 id="drone-flight-title">{text.title}</h2>
        <span className="drone-status" role="status" data-status={values.status}>{text[values.status]}{paused && ` · ${text.paused}`}</span>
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

function Stick({ slot, text, controls }: { slot: 'move' | 'look'; text: Copy; controls: PilotInputs }) {
  const travel = slot === 'move', Left = travel ? ArrowLeft : RotateCcw, Right = travel ? ArrowRight : RotateCw;
  return <div className="drone-stick-wrap">
    <div className="drone-stick" role="group" aria-label={travel ? text.padMove : text.padLook}
      aria-description={travel ? text.moveHint : text.lookHint} {...controls.bindings(slot)}>
      <ArrowUp className="drone-up" aria-hidden="true"/><Right className="drone-right" aria-hidden="true"/>
      <ArrowDown className="drone-down" aria-hidden="true"/><Left className="drone-left" aria-hidden="true"/>
      <i className="drone-thumb" aria-hidden="true"/>
    </div>
    <span className="drone-stick-label" dir="auto">{travel ? text.move : text.look}</span>
  </div>;
}

function ActiveHud({ isMobile }: { isMobile: boolean }) {
  const lang = useAppStore(s => s.lang), text = copy[lang], paused = useDrone(s => s.paused);
  const [controls] = useState(() => new PilotInputs());
  const [help, setHelp] = useState(false);
  const root = useRef<HTMLDivElement>(null), helpButton = useRef<HTMLButtonElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const pausedBeforeHelp = useRef(false), returnFromHelp = useRef(false);

  useLayoutEffect(() => {
    const hud = root.current!;
    hud.focus({ preventScroll: true });
    const stop = () => {controls.reset();useDrone.getState().brake();};
    const visibility = () => { if (document.hidden) stop(); };
    const blockWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !(e.target instanceof Element && e.target.closest('.drone-guide'))) e.preventDefault();
      e.stopPropagation();
    };
    const blockGesture = (e: Event) => e.preventDefault();
    hud.addEventListener('wheel', blockWheel, { passive: false });
    hud.addEventListener('gesturestart', blockGesture, { passive: false });
    hud.addEventListener('gesturechange', blockGesture, { passive: false });
    window.addEventListener('blur', stop);
    window.addEventListener('pointerup', controls.end, true);
    window.addEventListener('pointercancel', controls.end, true);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      hud.removeEventListener('wheel', blockWheel);
      hud.removeEventListener('gesturestart', blockGesture); hud.removeEventListener('gesturechange', blockGesture);
      window.removeEventListener('blur', stop);
      window.removeEventListener('pointerup', controls.end, true); window.removeEventListener('pointercancel', controls.end, true);
      document.removeEventListener('visibilitychange', visibility);
      controls.reset();
    };
  }, [controls]);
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
    if (help || document.hidden) return;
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
        <FlightLayerRecovery text={text} reset={controls.reset}/>
      </header>
      <div className="drone-pads" dir="ltr" aria-disabled={paused}>
        <Stick slot="move" text={text} controls={controls}/><Stick slot="look" text={text} controls={controls}/>
      </div>
      <div className="drone-tools">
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

export function DroneHud({ isMobile }: { isMobile: boolean }) {
  return useDrone(s => s.active) ? <ActiveHud isMobile={isMobile}/> : null;
}
