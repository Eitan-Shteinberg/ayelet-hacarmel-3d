import { useEffect, useRef } from 'react';
import { ArrowDownFromLine, ArrowUpFromLine, Compass, HelpCircle, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { Language } from '../types';
import { ALTITUDE_HOLD_MS } from '../lib/terrainCollision';

function AltitudeControls({ lang }: { lang: Language }) {
  const press = useRef<{ pointer: number; timer: number; held: boolean } | null>(null);
  const skipClick = useRef(false);
  const setHold = useAppStore(s => s.setAltitudeHold);
  const step = useAppStore(s => s.triggerCameraAction);

  function release(cancel: boolean, pointer?: number) {
    const active = press.current;
    if (!active || (pointer !== undefined && active.pointer !== pointer)) return;
    window.clearTimeout(active.timer);
    skipClick.current = cancel || active.held;
    press.current = null;
    setHold(0);
  }
  useEffect(() => {
    const stop = () => release(true);
    const hidden = () => { if (document.hidden) stop(); };
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  return <div role="group" aria-label={lang === 'he' ? 'גובה המצלמה' : 'Camera altitude'} className="flex flex-col">
    {([1, -1] as const).map(direction => {
      const up = direction === 1;
      const label = lang === 'he' ? (up ? 'הגבהת גובה (R)' : 'הנמכת גובה (F)') : (up ? 'Altitude Up (R)' : 'Altitude Down (F)');
      const Icon = up ? ArrowUpFromLine : ArrowDownFromLine;
      return <button key={direction} type="button" aria-label={label} title={label} aria-keyshortcuts={up ? 'R' : 'F'}
        className="flex size-10 touch-none select-none items-center justify-center rounded-xl text-sky-200 hover:bg-slate-700/70 active:bg-sky-800 focus-visible:outline-2 cursor-pointer"
        onContextMenu={e => e.preventDefault()}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary || press.current) return;
          skipClick.current = false;
          const timer = window.setTimeout(() => {
            if (press.current) { press.current.held = true; setHold(direction); }
          }, ALTITUDE_HOLD_MS);
          press.current = { pointer: e.pointerId, timer, held: false };
        }}
        onPointerUp={e => release(false, e.pointerId)}
        onPointerMove={e => {
          // Touch/pen may implicitly capture the pointer and suppress pointerleave.
          if (e.pointerType === 'mouse' || press.current?.pointer !== e.pointerId) return;
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) release(true, e.pointerId);
        }}
        onPointerLeave={e => release(true, e.pointerId)}
        onPointerCancel={e => release(true, e.pointerId)}
        onLostPointerCapture={e => release(true, e.pointerId)}
        onBlur={() => release(true)}
        onClick={e => {
          // Keyboard/assistive clicks have no preceding pointer gesture.
          if (!skipClick.current || e.detail === 0) step(up ? 'altitudeUp' : 'altitudeDown');
          skipClick.current = false;
        }}
      ><Icon aria-hidden="true" size={16}/></button>;
    })}
  </div>;
}

export function NavigationHud({ isMobile }: { isMobile: boolean }) {
  const lang = useAppStore((s) => s.lang);
  const compassDeg = useAppStore((s) => s.compassDeg);
  const helpOpen = useAppStore((s) => s.helpOpen);
  const setHelpOpen = useAppStore((s) => s.setHelpOpen);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const balcony = useAppStore((s) => s.cameraPreset.startsWith('balcony'));
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const triggerCameraAction = useAppStore((s) => s.triggerCameraAction);

  // Hide while first-visit chooser is open, or on mobile while an inspector/tools sheet occupies the lower half
  if (chooserOpen || balcony || (isMobile && (selectedPlot !== null || toolsOpen))) {
    return null;
  }

  return (
    <>
      {/* Compact bottom-end navigation cluster (like Google Earth / Apple Maps) */}
      <div
        className={`fixed z-20 end-3 flex flex-col gap-1.5 ${
          isMobile ? 'bottom-[74px]' : 'bottom-4'
        }`}
      >
        <div className="glass-panel rounded-2xl p-1 flex flex-col items-center gap-0.5 shadow-xl">
          {/* Live rotating North compass (click to align North) */}
          <button
            type="button"
            onClick={() => triggerCameraAction('alignNorth')}
            title={lang === 'he' ? 'יישור לצפון (צפון למעלה)' : 'Align North'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <div
              style={{ transform: `rotate(${-compassDeg}deg)` }}
              className="transition-transform duration-100 flex flex-col items-center"
            >
              <span className="text-[8px] font-black text-rose-400 leading-none">N</span>
              <Compass className="w-4 h-4 text-sky-300 -mt-0.5" />
            </div>
          </button>

          <div className="w-5 h-px bg-slate-700/80 my-0.5" />

          {/* Zoom In / Zoom Out */}
          <button
            type="button"
            onClick={() => triggerCameraAction('zoomIn')}
            title={lang === 'he' ? 'התקרב (+)' : 'Zoom In (+)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => triggerCameraAction('zoomOut')}
            title={lang === 'he' ? 'התרחק (-)' : 'Zoom Out (-)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-100 transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>

          <div className="w-5 h-px bg-slate-700/80 my-0.5" />

          {!isMobile && <>
            <AltitudeControls lang={lang} />
            <div className="w-5 h-px bg-slate-700/80 my-0.5" />
          </>}

          {/* Reset 3D View */}
          <button
            type="button"
            onClick={() => triggerCameraAction('resetView')}
            title={lang === 'he' ? 'איפוס מבט (Home)' : 'Reset 3D View (Home)'}
            className="w-9 h-9 rounded-xl hover:bg-slate-700/70 flex items-center justify-center text-slate-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Toggle Controls Guide */}
          <button
            type="button"
            onClick={() => setHelpOpen(!helpOpen)}
            title={lang === 'he' ? 'מדריך ניווט (עכבר ומקלדת)' : 'Navigation Guide (Mouse & Keyboard)'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              helpOpen ? 'bg-blue-600 text-white' : 'hover:bg-slate-700/70 text-sky-300'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Concise, clean Navigation Cheat-Sheet Popover */}
      {helpOpen && (
        <div
          className={`fixed z-30 end-16 w-72 glass-panel rounded-2xl p-3.5 shadow-2xl border border-slate-600/50 text-xs text-slate-200 space-y-2.5 ${
            isMobile ? 'bottom-[74px]' : 'bottom-4'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-700/70 pb-2">
            <span className="font-bold text-white">
              {lang === 'he' ? 'ניווט במודל' : 'Navigation Controls'}
            </span>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="p-1 rounded-lg hover:bg-slate-700/70 text-slate-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {!isMobile ? (
            <div className="space-y-2 text-[11px]">
              <div className="space-y-1">
                <div className="font-semibold text-sky-300">
                  {lang === 'he' ? 'עכבר' : 'Mouse'}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">{lang === 'he' ? 'גרירה שמאלית' : 'Left-drag'}</span>
                  <span>{lang === 'he' ? 'סיבוב והטיה' : 'Rotate & tilt'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">{lang === 'he' ? 'גרירה ימנית / Shift' : 'Right-drag / Shift'}</span>
                  <span>{lang === 'he' ? 'הזזה על הקרקע' : 'Glide / pan'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">{lang === 'he' ? 'גלגלת' : 'Scroll wheel'}</span>
                  <span>{lang === 'he' ? 'זום לכיוון הסמן' : 'Zoom to cursor'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">{lang === 'he' ? 'לחיצה כפולה' : 'Double-click'}</span>
                  <span>{lang === 'he' ? 'טיסה לנקודה' : 'Fly to spot'}</span>
                </div>
              </div>

              <div className="space-y-1 pt-1.5 border-t border-slate-700/60">
                <div className="font-semibold text-sky-300">
                  {lang === 'he' ? 'מקלדת (פועל גם בעברית)' : 'Keyboard'}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-300">W A S D / ↑↓←→</span>
                  <span>{lang === 'he' ? 'תנועה בשכונה' : 'Move / strafe'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-300">Q / E</span>
                  <span>{lang === 'he' ? 'סיבוב מבט' : 'Turn left / right'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <bdi dir="ltr" className="font-mono text-slate-300">R / F</bdi>
                  <span>{lang === 'he' ? 'עלייה / הנמכה · לחיצה רצופה לתנועה' : 'Altitude up / down · hold to glide'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-300">+ / −</span>
                  <span>{lang === 'he' ? 'זום פנימה / החוצה' : 'Zoom in / out'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-300">[ / ]</span>
                  <span>{lang === 'he' ? 'מעבר קומה' : 'Floor down / up'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-slate-300">Shift · Esc</span>
                  <span>{lang === 'he' ? 'מהיר · יציאה' : 'Fast · Close'}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">{lang === 'he' ? 'אצבע אחת' : '1 finger'}</span>
                <span>{lang === 'he' ? 'סיבוב / מבט במרפסת' : 'Orbit / look around'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">{lang === 'he' ? 'שתי אצבעות' : '2 fingers'}</span>
                <span>{lang === 'he' ? 'זום והזזה על הקרקע' : 'Pinch zoom & glide'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">{lang === 'he' ? 'הקשה על בניין' : 'Tap building'}</span>
                <span>{lang === 'he' ? 'בחירת מגרש וקומה' : 'Inspect plot & floor'}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
