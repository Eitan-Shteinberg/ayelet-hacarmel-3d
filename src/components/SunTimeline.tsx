import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { formatHour, MIN_SOLAR_HOUR, MAX_SOLAR_HOUR, selectedMood } from '../lib/solar';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';

export function SunTimeline() {
  const open=useAppStore(s=>s.timelineOpen), lang=useAppStore(s=>s.lang), he=lang==='he';
  const season=useAppStore(s=>s.season), hour=useAppStore(s=>s.sunHour), balcony=useAppStore(s=>s.cameraPreset.startsWith('balcony'));
  const pane=useAppStore(s=>s.toolsOpen||s.nearbyPanelOpen), get=useAppStore.getState;
  const knob=useRef<HTMLInputElement>(null);
  useLayoutEffect(()=>{if(open)knob.current?.focus({preventScroll:true});},[open]);
  if(!open)return null;
  function close(){get().setTimelineOpen(false);document.querySelector<HTMLButtonElement>('.lighting-pill button[aria-haspopup="dialog"]')?.focus();}
  return <section className="sun-timeline ux-surface" data-nearby-reserve="" data-balcony={balcony} data-panel={pane&&!balcony} aria-label={he?'ציר זמן השמש':'Sun timeline'}
    onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();}}}>
    <div className="timeline-heading"><strong>{he?'ציר זמן השמש':'Sun timeline'}</strong><output dir="ltr">{formatHour(hour)}</output>
      <button type="button" onClick={close} aria-label={he?'סגירת ציר הזמן':'Close timeline'}><X size={16} aria-hidden="true"/></button></div>
    <div className="timeline-choices"><div role="group" aria-label={he?'עונה':'Season'} className="segmented">
      {(['summer','equinox','winter'] as const).map((s,i)=><button type="button" key={s} aria-pressed={season===s} onClick={()=>get().setSeason(s)}>
        {(he?['קיץ','אביב/סתיו','חורף']:['Summer','Equinox','Winter'])[i]}</button>)}</div>
      <div role="group" aria-label={t(lang,'lightingTitle')} className="segmented">{(['morning','day','sunset','dusk'] as const).map((m,i)=>
        <button type="button" key={m} aria-pressed={selectedMood(season,hour)===m} onClick={()=>get().setLightingMood(m)}>
          {t(lang,(['moodMorning','moodDay','moodSunset','moodDusk'] as const)[i])}</button>)}</div></div>
    <input ref={knob} type="range" dir="ltr" min={MIN_SOLAR_HOUR} max={MAX_SOLAR_HOUR} step={1/60} value={hour} aria-label={t(lang,'timeOfDay')}
      aria-valuetext={formatHour(hour)} onChange={e=>get().setSunHour(Number(e.target.value))}/>
  </section>;
}
