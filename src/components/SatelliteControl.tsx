import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {RefreshCw, Satellite} from 'lucide-react';
import {t} from '../i18n/translations';
import {useAppStore} from '../store/useAppStore';
import {useConstrainedConnection} from '../lib/devicePreferences';
import {useCloseRequest} from '../lib/useCloseRequest';
import './satelliteControl.css';

function useSatelliteView() {
  const lang = useAppStore(s => s.lang), he = lang === 'he';
  const on = useAppStore(s => s.satelliteOverlay), origin = useAppStore(s => s.aerialOrigin);
  const zoning = useAppStore(s => s.visualStyle === 'zoning'), proposed = useAppStore(s => s.terrainMode === 'proposed');
  const status = useAppStore(s => s.aerialStatus), retryable = useAppStore(s => s.aerialRetryable);
  const visible = useAppStore(s => s.aerialVisible);
  const limited = useConstrainedConnection();
  const blocked = zoning || status === 'reference';
  const state = blocked || !on ? 'off' : status === 'ready' ? 'on' : status === 'off' ? 'loading' : status;
  const name = he ? 'תצלום לוויין' : 'Satellite imagery';
  const label = {
    off:!blocked && origin === 'link' ? (he ? 'כבוי בקישור' : 'Off · link') : he ? 'כבוי' : 'Off',
    on:he ? 'פעיל' : 'On', loading:he ? 'בטעינה' : 'Loading',
    preview:he ? 'תצוגה מקדימה' : 'Preview', fallback:he ? 'מפת גיבוי' : 'Fallback',
  }[state];
  const note = status === 'reference' ? (he ? 'בתצוגת הייחוס ההיסטורית לא מוצג תצלום עדכני.' : 'Historical reference views do not show modern satellite imagery.')
    : zoning ? t(lang,'aerialZoning')
    : !on ? origin === 'link' ? (he ? 'הקישור הזה מכבה תצלומי לוויין (sat=0). ניתן להפעיל אותם כאן.' : 'This link turns satellite imagery off (sat=0). You can turn it on here.')
      : origin === 'saved' ? (he ? 'נשמרה ההעדפה להציג את מפת הקרקע המקומית.' : 'Your saved preference is to show the offline ground map.')
      : t(lang,'aerialDataSaver')
    : state === 'fallback' ? visible ? t(lang,'aerialFallback') :
      (he ? 'תצלומי הלוויין אינם זמינים. מוצגת הקרקע המקומית.' : 'No satellite imagery is visible. The viewer is using the local terrain.')
    : state === 'preview' && limited ? (he ? 'מוצג תצלום אזורי חסכוני בנתונים; פרטי תקריב אינם נטענים בחיבור זה.' : 'A regional overview is visible. Close-up downloads are paused on this connection.')
    : state === 'preview' ? t(lang,'aerialPreview') : state === 'on' ? t(lang,proposed ? 'aerialProposed' : 'aerialExisting') : t(lang,'aerialLoading');
  return {lang, he, on, blocked, state, name, label, note, retryable:!blocked && on && retryable};
}

function SatelliteDetails({view, prefix}:{view:ReturnType<typeof useSatelliteView>; prefix:string}) {
  const {he, lang, name, label, note, blocked, on, retryable} = view;
  const set = useAppStore(s => s.setSatelliteOverlay), retry = useAppStore(s => s.retryAerial);
  const after = useAppStore(s => s.aerialRetryAfter);
  const [, wake] = useState(0);
  useEffect(() => {
    const remaining = after-Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => wake(n=>n+1),remaining);
    return () => clearTimeout(timer);
  }, [after]);
  const cooling = Date.now() < after;
  const toggle = useRef<HTMLButtonElement>(null);
  return <>
    <p role="status" className="satellite-title">{name} · {label}</p>
    <p>{note}</p>
    {!blocked && <div className="satellite-actions">
      <button ref={toggle} type="button" id={`${prefix}-${on ? 'disable' : 'enable'}`} onClick={() => set(!on)}>
        {on ? he ? 'כיבוי התצלום' : 'Turn imagery off' : he ? 'הפעלת התצלום' : 'Turn imagery on'}
      </button>
      {retryable && <button type="button" id={`${prefix}-retry`} disabled={cooling}
        onClick={() => {retry(); toggle.current?.focus({preventScroll:true});}}>
        <RefreshCw size={14} aria-hidden="true"/>{he ? 'ניסיון נוסף' : 'Retry imagery'}
      </button>}
    </div>}
    {retryable && <p>{cooling ? (he ? 'אפשר לנסות שוב בעוד רגע.' : 'You can try again in a moment.') :
      he ? 'הניסיון החוזר מיועד רק לתמונות חסרות או תקועות. התמונות שכבר נטענו נשמרות.' :
      'Retry only missing or stalled images. Loaded maps stay in place.'}</p>}
    <small>{t(lang,'satelliteNote')}</small>
  </>;
}

export function SatelliteLayerSettings() {
  const view = useSatelliteView();
  return <section className="satellite-settings" lang={view.lang} dir={view.he ? 'rtl' : 'ltr'}
    data-satellite-state={view.state} data-satellite-retryable={view.retryable} aria-label={view.name}>
    <SatelliteDetails view={view} prefix="layers-satellite"/>
  </section>;
}

export function SatelliteControl() {
  const view = useSatelliteView();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const retryHint = view.retryable ? (view.he ? ' ניתן לנסות שוב.' : ' Retry available.') : '';
  function close() {setOpen(false); button.current?.focus({preventScroll:true});}
  useCloseRequest(open, close);
  useEffect(() => {
    if (!open) return;
    const outside = (e:Event) => {if (!root.current?.contains(e.target as Node)) setOpen(false);};
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside);
    return () => {document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside);};
  }, [open]);
  useLayoutEffect(() => {
    const trigger = button.current, menu = panel.current;
    if (!open || !trigger || !menu) return;
    const position = () => {
      const rect = trigger.getBoundingClientRect(), box = menu.getBoundingClientRect(), gap = 6, edge = 8;
      const x = view.he ? rect.right-box.width : rect.left;
      const below = rect.bottom+gap, above = rect.top-gap-box.height;
      menu.style.left = `${Math.max(edge,Math.min(x,innerWidth-edge-box.width))}px`;
      menu.style.top = `${Math.max(edge,Math.min(below+box.height <= innerHeight-edge ? below : above,innerHeight-edge-box.height))}px`;
    };
    position();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : null;
    observer?.observe(menu); observer?.observe(trigger);
    window.addEventListener('resize',position); window.addEventListener('scroll',position,true);
    return () => {observer?.disconnect();window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);};
  }, [open, view.he]);
  return <div ref={root} className="satellite-control" lang={view.lang} dir={view.he ? 'rtl' : 'ltr'}
    data-satellite-state={view.state} data-satellite-retryable={view.retryable}
    onKeyDown={e => {
      if (!open) return;
      if (e.key === 'Escape' || e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key !== 'Tab') e.stopPropagation();
    }}>
    <button ref={button} id="satellite-control" className="satellite-trigger" type="button" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-label={`${view.name}: ${view.label}. ${view.note}${retryHint}`}
      title={`${view.name} · ${view.label}${retryHint}`} onClick={e => {e.currentTarget.focus({preventScroll:true});setOpen(v=>!v);}}>
      <Satellite size={16} aria-hidden="true"/><span className="satellite-trigger-copy">
        <span>{view.he ? 'לוויין' : 'Satellite'}</span><small>{view.label}{view.retryable && <RefreshCw size={11} aria-hidden="true"/>}</small>
      </span>
    </button>
    {open && <div ref={panel} id={id} role="group" aria-label={view.name} className="satellite-popover">
      <SatelliteDetails view={view} prefix="satellite"/>
    </div>}
  </div>;
}
