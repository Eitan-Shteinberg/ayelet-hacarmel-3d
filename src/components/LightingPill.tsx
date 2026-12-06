import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, MoonStar, Pause, Play, Sun, Sunrise, Sunset } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { computeSolarPosition, formatHour, getSeasonSolarPresets, selectedMood, type LightingMood } from '../lib/solar';
import { t } from '../i18n/translations';
import { TerrainSunControls } from './TerrainSunControls';
import { useReducedMotion } from '../lib/devicePreferences';

const MOODS = [
  { id: 'morning', label: 'moodMorning', icon: Sunrise },
  { id: 'day', label: 'moodDay', icon: Sun },
  { id: 'sunset', label: 'moodSunset', icon: Sunset },
  { id: 'dusk', label: 'moodDusk', icon: MoonStar },
] as const;

/** Compact is the balcony split control: tap the sun directly, or open all lighting options. */
export function LightingPill({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion();
  const lang = useAppStore(s => s.lang), season = useAppStore(s => s.season);
  const hour = useAppStore(s => s.sunHour), playback = useAppStore(s => s.sunsetPlayback);
  const setMood = useAppStore(s => s.setLightingMood), togglePlayback = useAppStore(s => s.toggleSunsetPlayback);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const id = useId(), titleId = useId();
  const presets = getSeasonSolarPresets(season), active = selectedMood(season, hour);
  const sun = computeSolarPosition(season, hour);
  const { phase, azimuthCompassDeg } = sun;
  const west = azimuthCompassDeg > 180;
  const inferred: LightingMood = west && phase === 'twilight' ? 'dusk'
    : west && phase !== 'day' ? 'sunset' : hour < 11 ? 'morning' : 'day';
  const mood = MOODS.find(m => m.id === (active ?? inferred))!;
  const goToDay = mood.id === 'sunset' || mood.id === 'dusk';
  const ToggleIcon = goToDay ? Sun : Sunset;

  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const position = () => {
      if (!trigger.current || !panel.current) return;
      const box = trigger.current.getBoundingClientRect(), el = panel.current;
      const view = window.visualViewport;
      const vw = view?.width ?? window.innerWidth, vh = view?.height ?? window.innerHeight;
      const x0 = view?.offsetLeft ?? 0, y0 = view?.offsetTop ?? 0;
      const x = Math.min(x0+vw-el.offsetWidth-8, Math.max(x0+8, box.left+(box.width-el.offsetWidth)/2));
      const above = compact || box.bottom+el.offsetHeight+12 > y0+vh;
      el.style.left = `${Math.max(x0+8, x)}px`;
      el.style.top = `${Math.max(y0+8, above ? box.top-el.offsetHeight-6 : box.bottom+6)}px`;
    };
    position();
    const el = panel.current;
    (el.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? el.querySelector('button'))?.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    return () => { window.removeEventListener('resize', position); window.visualViewport?.removeEventListener('resize', position); };
  }, [open, compact]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !trigger.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  function choose(m: LightingMood) {
    setMood(m);
    if (!open) return;
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return <div className={`lighting-pill ${compact ? 'lighting-pill--dock' : 'glass-panel'}`}>
    {compact && <button type="button" className="lighting-trigger" onClick={() => choose(goToDay ? 'day' : 'sunset')}
      aria-label={t(lang, goToDay ? 'setDaylight' : 'setSunset')} title={t(lang, goToDay ? 'setDaylight' : 'setSunset')}>
      <ToggleIcon aria-hidden="true" size={18} />
    </button>}
    <button type="button" ref={trigger} className="lighting-trigger" onClick={() => setOpen(v => !v)}
      aria-label={`${t(lang, 'lightingTitle')}: ${t(lang, mood.label)}`} title={t(lang, 'lightingTitle')}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}>
      {compact ? <ChevronUp size={15} aria-hidden="true" /> : <>
        <mood.icon size={16} aria-hidden="true" /><span>{t(lang, mood.label)}</span><ChevronDown size={12} aria-hidden="true" />
      </>}
    </button>
    {open && createPortal(<div role="dialog" id={id} aria-labelledby={titleId} ref={panel}
      dir={lang === 'he' ? 'rtl' : 'ltr'} className="lighting-menu glass-panel"
      onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}>
      <div className="flex items-center justify-between gap-2">
        <strong id={titleId} className="text-sm">{t(lang, 'lightingTitle')}</strong>
        <bdi dir="ltr" className="text-xs tabular-nums text-amber-200">{formatHour(hour)}</bdi>
      </div>
      <div className="grid grid-cols-4 gap-1 my-2" role="group" aria-label={t(lang, 'lightingTitle')}>
        {MOODS.map(({ id: m, icon: Icon, label }) => <button key={m} type="button" onClick={() => choose(m)}
          title={m === 'sunset' ? t(lang, 'sunsetPresetNote') : undefined}
          aria-pressed={m === active} className="lighting-choice">
          <Icon size={16} aria-hidden="true"/><span>{t(lang, label)}</span><bdi dir="ltr">{formatHour(presets[m])}</bdi>
        </button>)}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-300">{t(lang, 'localSunset')} <bdi dir="ltr">{formatHour(presets.actualSunset)}</bdi></span>
        <button type="button" disabled={reduced} onClick={togglePlayback} className="lighting-play" aria-pressed={playback === 'playing'}>
          {playback === 'playing' ? <Pause size={14} /> : <Play size={14}/>}
          {t(lang, playback === 'playing' ? 'pauseSunset' : playback === 'paused' ? 'resumeSunset' : 'playSunset')}
        </button>
      </div>
      {reduced && <p className="text-[11px] text-slate-300">{lang === 'he' ? 'תנועה מופחתת פעילה. בחרו זמן קבוע במקום הנפשת שקיעה.' : 'Reduced motion is on. Choose a lighting preset instead of playing the sunset.'}</p>}
      <TerrainSunControls sun={sun} />
      <button type="button" className="timeline-launch panel-action" onClick={()=>{setOpen(false);useAppStore.getState().setTimelineOpen(true);}}>
        {lang==='he'?'פתיחת ציר הזמן':'Open sun timeline'}</button>
    </div>, document.body)}
  </div>;
}
