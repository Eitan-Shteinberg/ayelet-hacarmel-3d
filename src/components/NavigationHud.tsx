import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowDownFromLine, ArrowLeft, ArrowRight, ArrowUp, ArrowUpFromLine, Compass, Footprints, Gamepad2, Hand, HelpCircle, Home, Minus, Orbit, Plane, Plus, RotateCcw, RotateCw, X, type LucideIcon } from 'lucide-react';
import { presetForProject, useAppStore } from '../store/useAppStore';
import type { Language, NavigationAction } from '../types';
import { isStreetPreset, NAV_BINDINGS, NAV_HOLD_MS } from '../lib/navigation';
import { MapScale } from './MapScale';

const PAD: ReadonlyArray<[NavigationAction, LucideIcon, string, string]> = [
  ['rotateLeft', RotateCcw, 'Rotate left', 'סיבוב שמאלה'],
  ['forward', ArrowUp, 'Forward', 'קדימה'],
  ['rotateRight', RotateCw, 'Rotate right', 'סיבוב ימינה'],
  ['altitudeUp', ArrowUpFromLine, 'Altitude Up', 'הגבהת גובה'],
  ['left', ArrowLeft, 'Move left', 'תנועה שמאלה'],
  ['back', ArrowDown, 'Back', 'אחורה'],
  ['right', ArrowRight, 'Move right', 'תנועה ימינה'],
  ['altitudeDown', ArrowDownFromLine, 'Altitude Down', 'הנמכת גובה'],
];

function outsideButton(e: PointerEvent<HTMLButtonElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

function NavigationPad({ lang, label, showKeys, northUp }: { lang: Language; label: string; showKeys: boolean; northUp:boolean }) {
  const presses = useRef(new Map<NavigationAction, { pointer: number; timer: number; held: boolean }>());
  const setHeld = useAppStore(s => s.setNavigationHeld);
  const step = useAppStore(s => s.triggerCameraAction);
  const stop = useAppStore(s => s.stopPadMotion);

  function release(action: NavigationAction, pointer: number, cancel: boolean) {
    const active = presses.current.get(action);
    if (!active || active.pointer !== pointer) return;
    window.clearTimeout(active.timer);
    presses.current.delete(action);
    if (active.held) setHeld(action, false);
    else if (!cancel) step(action);
  }
  const cancelAll = useCallback(() => {
    for (const press of presses.current.values()) window.clearTimeout(press.timer);
    presses.current.clear();
    stop();
  }, [stop]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancelAll(); };
    window.addEventListener('blur', cancelAll);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      cancelAll();
      window.removeEventListener('blur', cancelAll);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [cancelAll]);

  return <div role="group" id="camera-navigation-pad" aria-label={label} dir="ltr"
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) cancelAll(); }}
    className="glass-panel grid grid-cols-4 gap-0.5 p-1 rounded-2xl shadow-xl touch-none select-none">
    {PAD.map(([action, Icon, en, he]) => {
      const { key } = NAV_BINDINGS[action];
      const title = `${lang === 'he' ? he : en} (${key})`;
      const locked=northUp&&action.startsWith('rotate');
      return <button key={action} type="button" aria-label={title} title={locked?(lang==='he'?'צפון תמיד למעלה במפה':'North stays up in Top Map'):title}
        disabled={locked} aria-keyshortcuts={key}
        className={`scene-control relative size-10 touch-none select-none rounded-xl ${action.startsWith('altitude') ? 'border-s border-current/20' : ''}`}
        onContextMenu={e => e.preventDefault()}
        onPointerDown={e => {
          if (e.button !== 0 || presses.current.has(action)) return;
          const pointer = e.pointerId;
          e.currentTarget.setPointerCapture?.(pointer);
          const timer = window.setTimeout(() => {
            const active = presses.current.get(action);
            if (active?.pointer === pointer) { active.held = true; setHeld(action, true); }
          }, NAV_HOLD_MS);
          presses.current.set(action, { pointer, timer, held: false });
        }}
        onPointerUp={e => release(action, e.pointerId, outsideButton(e))}
        onPointerMove={e => {
          if (presses.current.get(action)?.pointer !== e.pointerId) return;
          if (outsideButton(e)) release(action, e.pointerId, true);
        }}
        onPointerLeave={e => release(action, e.pointerId, true)}
        onPointerCancel={e => release(action, e.pointerId, true)}
        onLostPointerCapture={e => release(action, e.pointerId, true)}
        onClick={e => {
          // Pointer taps already stepped on release, including a second thumb.
          if (e.detail === 0) step(action);
        }}
      ><Icon aria-hidden="true" size={16}/>
        {showKeys && <kbd aria-hidden="true" className="absolute top-0.5 end-0.5 rounded-sm border border-current/25 px-0.5 text-[9px] leading-none text-slate-300">{key}</kbd>}
      </button>;
    })}
  </div>;
}

function ShortcutList({ lang }: { lang: Language }) {
  const rows = [
    ['W A S D / ↑↓←→', 'Move / strafe', 'תנועה קדימה, אחורה ולצדדים'],
    ['Q / E', 'Turn left / right', 'סיבוב שמאלה / ימינה'],
    ['R / F · Space / C', 'Altitude up / down', 'הגבהה / הנמכה'],
    ['Space + drag', 'Pan with the primary mouse / trackpad button (desktop)', 'הזזה בגרירת הלחצן הראשי בעכבר או במשטח המגע (במחשב)'],
    ['PageUp / PageDown', 'Altitude; floors with a plot selected', 'גובה; קומות כשנבחר מגרש'],
    ['[ / ]', 'Floor down / up', 'קומה למטה / למעלה'],
    ['+ / −', 'Zoom in / out', 'התקרבות / התרחקות'],
    ['Shift', 'Hold to move faster', 'לחיצה רצופה לתנועה מהירה'],
    ['Home / 0', 'Reset view', 'איפוס המבט'],
    ['? / H', 'Show / hide guide', 'פתיחה / סגירה של המדריך'],
    ['Esc', 'Close / exit', 'סגירה / יציאה'],
  ];
  return <><dl className="space-y-1">
    {rows.map(([keys, en, he]) => <div key={keys} className="flex justify-between gap-2">
      <dt dir="ltr" className="shrink-0 font-mono text-slate-300">{keys}</dt>
      <dd className="text-end">{lang === 'he' ? he : en}</dd>
    </div>)}
  </dl><p className="pt-1 text-slate-400">{lang === 'he'
    ? 'הליכה: 1.8 מ׳ לשנייה (Shift:‏ 4.8); טיסה: המהירות גדלה עם הגובה. גובה: הקשה ל־16 מ׳, לחיצה רצופה לתנועה. מקש הרווח אינו משנה גובה כשהמיקוד על פקד.'
    : 'Walk: 1.8 m/s (Shift: 4.8). Fly speeds up with height. Altitude: tap for 16 m, hold to glide. Space keeps its usual action on focused controls.'}</p></>;
}

export function NavigationHud({ isMobile }: { isMobile: boolean }) {
  const lang = useAppStore((s) => s.lang);
  const compassDeg = useAppStore((s) => s.compassDeg);
  const helpOpen = useAppStore((s) => s.helpOpen);
  const helpButton = useRef<HTMLButtonElement>(null), closeHelp = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (helpOpen && closeHelp.current) closeHelp.current.focus({preventScroll:true});
    else if (wasOpen.current) helpButton.current?.focus({preventScroll:true});
    wasOpen.current=helpOpen;
  }, [helpOpen]);
  const setHelpOpen = useAppStore((s) => s.setHelpOpen);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const preset = useAppStore(s => s.cameraPreset), dragMode=useAppStore(s=>s.dragMode);
  const balcony=preset.startsWith('balcony'), map=preset==='overview', pan=map||dragMode==='pan';
  const he=lang==='he', panLabel=he?'סיבוב / הזזה':'Orbit / Pan';
  const dragTitle=map?(he?'המפה נגררת להזזה. מעבר לסיבוב בתלת־ממד':'Map drags to pan. Switch to 3D orbit'):
    pan?(he?'מעבר לגרירה לסיבוב':'Switch to drag to orbit'):(he?'מעבר לגרירה להזזה':'Switch to drag to pan');
  const showTravel=!isMobile||isStreetPreset(preset);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const nearbyOpen = useAppStore(s => s.nearbyPanelOpen);
  const provenanceOpen = useAppStore(s => s.provenanceOpen);
  const triggerCameraAction = useAppStore((s) => s.triggerCameraAction);
  const pace = useAppStore(s => s.travelPace);
  const setPace = useAppStore(s => s.setTravelPace);
  const paceTitle = lang === 'he' ? 'קצב הליכה / טיסה' : 'Walk / fly pace';
  const [openByDevice, setOpenByDevice] = useState({ desktop: false, mobile: false });
  const device = isMobile ? 'mobile' : 'desktop';
  const padLabel = lang === 'he' ? 'לוח ניווט' : 'Navigation pad';
  const sheetOpen = isMobile && (toolsOpen || nearbyOpen);
  const padOpen = showTravel && openByDevice[device] && !helpOpen && !sheetOpen;

  // Hide while first-visit chooser is open, or on mobile while an inspector/tools sheet occupies the lower half
  if (chooserOpen || provenanceOpen || balcony) {
    return null;
  }
  if(sheetOpen)return map?<MapScale he={he}/>:null;

  return (
    <>
      {map&&<MapScale he={he}/>}
      {/* Compact bottom-end navigation cluster (like Google Earth / Apple Maps) */}
      <div
        className={`navigation-hud fixed z-20 end-3 flex flex-col gap-1.5 ${
          isMobile ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom))]' : 'bottom-4'
        }`}
      >
        {padOpen && <div className={`absolute end-full me-1.5 w-max ${isMobile ? 'bottom-0' : 'bottom-14'}`}>
          <NavigationPad key={device} lang={lang} label={padLabel} showKeys={!isMobile} northUp={map} />
        </div>}
        <div className="glass-panel rounded-2xl p-1 flex flex-col items-center gap-0.5 shadow-xl">
          {/* Live rotating North compass (click to align North) */}
          <button
            type="button"
            onClick={() => triggerCameraAction('alignNorth')}
            aria-label={lang === 'he' ? 'יישור לצפון' : 'Align North'}
            title={lang === 'he' ? 'יישור לצפון (צפון למעלה)' : 'Align North'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <div aria-hidden="true"
              style={{ transform: `rotate(${-compassDeg}deg)` }}
              className="transition-transform duration-100 flex flex-col items-center"
            >
              <span className="text-[8px] font-black text-rose-400 leading-none">N</span>
              <Compass className="w-4 h-4 text-sky-300 -mt-0.5" />
            </div>
          </button>

          <div className="w-5 h-px bg-slate-700/80 my-0.5" />

          <button type="button" className="scene-control size-10 flex-col !gap-0 rounded-xl"
            aria-label={panLabel} aria-pressed={pan} title={dragTitle} aria-description={dragTitle}
            onClick={()=>{
              const s=useAppStore.getState();
              s.setDragMode(pan?'orbit':'pan');
              if(map)s.setCameraPreset(presetForProject(s.activeProject));
            }}>
            {pan?<Hand aria-hidden="true" size={16}/>:<Orbit aria-hidden="true" size={16}/>}
            <span className="text-[9px]">{he?(pan?'הזזה':'סיבוב'):(pan?'Pan':'Orbit')}</span>
          </button>

          {/* Zoom In / Zoom Out */}
          <button
            type="button"
            onClick={() => triggerCameraAction('zoomIn')}
            aria-label={lang === 'he' ? 'התקרב' : 'Zoom in'}
            title={lang === 'he' ? 'התקרב (+)' : 'Zoom In (+)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <Plus aria-hidden="true" className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => triggerCameraAction('zoomOut')}
            aria-label={lang === 'he' ? 'התרחק' : 'Zoom out'}
            title={lang === 'he' ? 'התרחק (-)' : 'Zoom Out (-)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <Minus aria-hidden="true" className="w-4 h-4" />
          </button>

          <div className="w-5 h-px bg-slate-700/80 my-0.5" />

          {showTravel&&<button type="button" className="scene-control size-10 flex-col !gap-0 rounded-xl"
            title={paceTitle} aria-label={paceTitle} aria-pressed={pace === 'walk'}
            onClick={() => setPace(pace === 'walk' ? 'fly' : 'walk')}>
            {pace === 'walk' ? <Footprints aria-hidden="true" size={15}/> : <Plane aria-hidden="true" size={15}/>}
            <span className="text-[9px]">{lang === 'he' ? (pace === 'walk' ? 'הליכה' : 'טיסה') : (pace === 'walk' ? 'Walk' : 'Fly')}</span>
          </button>}
          {showTravel&&<button type="button" aria-label={padLabel} title={padLabel} aria-expanded={padOpen}
            aria-controls={padOpen ? 'camera-navigation-pad' : undefined}
            className="scene-control size-10 rounded-xl"
            onClick={() => {
              if (helpOpen) setHelpOpen(false);
              setOpenByDevice(prefs => ({ ...prefs, [device]: !padOpen }));
            }}><Gamepad2 aria-hidden="true" size={18}/></button>}

          {/* Reset 3D View */}
          <button
            type="button"
            onClick={() => triggerCameraAction('resetView')}
            aria-label={lang === 'he' ? 'איפוס מבט' : 'Reset view'}
            title={lang === 'he' ? 'איפוס מבט (Home)' : 'Reset 3D View (Home)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-200 transition-colors cursor-pointer"
          >
            <Home aria-hidden="true" className="w-4 h-4" />
          </button>

          {/* Toggle Controls Guide */}
          <button
            type="button"
            onClick={() => setHelpOpen(!helpOpen)}
            ref={helpButton} aria-label={lang === 'he' ? 'מדריך ניווט וקיצורי מקלדת' : 'Navigation guide and keyboard shortcuts'}
            title={lang === 'he' ? 'מדריך ניווט וקיצורי מקלדת (? / H)' : 'Navigation guide & keyboard shortcuts (? / H)'}
            aria-keyshortcuts="Shift+/ H" aria-expanded={helpOpen} aria-controls={helpOpen ? 'navigation-guide' : undefined}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              helpOpen ? 'bg-blue-600 text-white' : 'hover:bg-slate-700/70 text-sky-300'
            }`}
          >
            <HelpCircle aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Concise, clean Navigation Cheat-Sheet Popover */}
      {helpOpen && (
        <div id="navigation-guide" role="region" aria-labelledby="navigation-guide-title"
          onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setHelpOpen(false); } }}
          className={`fixed z-30 end-16 w-72 max-w-[calc(100vw-4.5rem)] max-h-[75dvh] overflow-y-auto glass-panel rounded-2xl p-3.5 shadow-2xl border border-slate-600/50 text-xs text-slate-200 space-y-2.5 ${
            isMobile ? 'bottom-[74px]' : 'bottom-4'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-700/70 pb-2">
            <span id="navigation-guide-title" className="font-bold text-white">
              {lang === 'he' ? 'ניווט במודל' : 'Navigation Controls'}
            </span>
            <button
              type="button"
              aria-label={lang === 'he' ? 'סגירת מדריך הניווט' : 'Close navigation guide'}
              ref={closeHelp}
              onClick={() => setHelpOpen(false)}
              className="p-1 rounded-lg hover:bg-slate-700/70 text-slate-400 cursor-pointer"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>

          <p>{he?'במפה, גרירה מזיזה את המפה. בתלת־ממד וברחוב, בחרו סיבוב / הזזה כדי לשנות את פעולת הגרירה.':
            'Drag the map to pan. In 3D or Street view, use Orbit / Pan to change what dragging does.'}</p>
          <p>{isMobile?(he?'צבטו לזום. הקישו על בניין בפרויקט לבחירת מגרש וקומה. במבט רחוב, לוח הניווט מאפשר גם ללכת או לטוס.':
            'Pinch to zoom. Tap a project building to inspect it. In Street view, the navigation pad also lets you walk or fly.'):
            (he?'גללו לזום לכיוון הסמן. לחצו על בניין בפרויקט לבחירת מגרש וקומה, או לחצו פעמיים על הקרקע כדי לטוס לנקודה.':
            'Scroll to zoom toward the pointer. Click a project building to inspect it, or double-click the ground to fly to a spot.')}</p>
          <p>{he?'במרפסת, גררו כדי להביט סביב. גלילה או צביטה משנה את הזום האופטי בלי להזיז את נקודת העמידה.':
            'On a balcony, drag to look around. Scroll or pinch for optical zoom without moving your standing point.'}</p>
          <p>{he?'בחרו ״רחפן״ בתצוגות כדי להטיס רחפן וירטואלי במפה. המצלמה עוקבת אחריו מאחור. כפתור היציאה מחזיר למבט הקודם.':
            'Choose Drone in the view controls to pilot a visible quadcopter with the camera following behind. Exit returns to your previous view.'}</p>
          <div className="flex flex-wrap gap-1">
            <button type="button" className="scene-control" onClick={()=>{
              const s=useAppStore.getState();s.setHelpOpen(false);
              s.setCameraPreset(map?'overview':presetForProject(s.activeProject));
            }}>{he?'התאמת המבט לבחירה':'Fit selection in view'}</button>
            <button type="button" className="scene-control" onClick={()=>{
              const s=useAppStore.getState();s.setHelpOpen(false);s.setCameraPreset('carmel_outlook');
            }}>{he?'תצפית אווירית לכרמל':'Carmel aerial outlook'}</button>
          </div>
          {isMobile?<details><summary>{he?'קיצורי מקלדת':'Keyboard shortcuts'}</summary><ShortcutList lang={lang}/></details>:
            <div className="pt-1.5 border-t border-slate-700/60"><strong>{he?'מקלדת':'Keyboard'}</strong><ShortcutList lang={lang}/></div>}
        </div>
      )}
    </>
  );
}
