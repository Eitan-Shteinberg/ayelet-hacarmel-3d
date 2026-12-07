import { lazy,Suspense,useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Eye, Hand, Minus, Mountain, Plus, Waves, X } from 'lucide-react';
import type { ApartmentSlot, Language, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { balconyCopy } from '../i18n/balcony';
import { adjacentBalconySlot, balconyLocation } from '../lib/balcony';
import { BALCONY_LENS, magnifyBalcony } from '../lib/balconyLens';
import { LightingPill } from './LightingPill';
import { SeaViewReadout } from './SeaViewReadout';
import { BalconyComparison } from './BalconyComparison';
import { CopyViewAction } from './CopyViewAction';
import { closeSplit, resolveSplit, useBalconySplit } from '../store/balconySplit';
import './balconyExplorer.css';
import './balconyHud.css';
const BalconySplitOverlay=lazy(()=>import('./BalconySplitOverlay').then(m=>({default:m.BalconySplitOverlay})));
const BalconyGyroButton=lazy(()=>import('./BalconyGyroButton').then(m=>({default:m.BalconyGyroButton})));

function BalconyHint({ seen, lang }: { seen: RefObject<boolean>; lang: Language }) {
  const [visible, setVisible] = useState(() => !seen.current);
  useEffect(() => {
    if (!visible) return;
    seen.current = true;
    const timer = window.setTimeout(() => setVisible(false), 3000);
    const onDrag = (e: PointerEvent) => {
      if (e.buttons > 0 || e.pointerType === 'touch') setVisible(false);
    };
    window.addEventListener('pointermove', onDrag, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', onDrag, true);
    };
  }, [seen, visible]);
  return visible ? <p role="status" className="balcony-hint"><Hand aria-hidden="true" />{balconyCopy[lang].hint}</p> : null;
}

type Tool = 'down' | 'up' | 'sea' | 'carmel';

function BalconyControls({ plots, plot, apt, west, hintSeen, mobile }: {
  plots: Plot1961[]; plot: Plot1961; apt: ApartmentSlot; west: boolean; hintSeen: RefObject<boolean>; mobile: boolean;
}) {
  const lang = useAppStore((s) => s.lang);
  const copy = balconyCopy[lang];
  const selectApt = useAppStore((s) => s.selectApt);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const exitBalcony = useAppStore(s => s.exitBalcony);
  const fov = useAppStore(s => s.balconyFov);
  const setFov = useAppStore(s => s.setBalconyFov);
  const sightline = useAppStore((s) => s.sightline);
  const frame = useAppStore(s => s.sightlineFrame);
  const proposed = useAppStore(s => s.terrainMode === 'proposed');
  const pair = useBalconySplit(s => s.pair), plan = useAppStore(s => s.planMode);
  const decks = !mobile && pair ? resolveSplit(pair, plan, plots) : null;
  const [managementHost, setManagementHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => { if (pair && !decks) closeSplit(); }, [pair, decks]);
  useLayoutEffect(() => () => closeSplit(), []);
  const exitRef = useRef<HTMLButtonElement>(null);
  const [activeTool, setActiveTool] = useState<Tool>(west ? 'sea' : 'carmel');
  useEffect(() => { exitRef.current?.focus({ preventScroll: true }); }, []);

  const lower = adjacentBalconySlot(plot.apartments, apt, -1);
  const upper = adjacentBalconySlot(plot.apartments, apt, 1);
  const tabStop = (activeTool === 'up' && (mobile || !upper)) || (activeTool === 'down' && (mobile || !lower))
    ? (west ? 'sea' : 'carmel') : activeTool;
  const toolProps = (tool: Tool) => ({ tabIndex: tabStop === tool ? 0 : -1, onFocus: () => setActiveTool(tool) });

  const navigateToolbar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const index = items.indexOf(e.target as HTMLButtonElement);
    if (index < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const dir = (e.key === 'ArrowRight' ? 1 : -1) * (lang === 'he' ? -1 : 1);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + dir + items.length) % items.length;
    items[next].focus();
  };
  const rays = sightline?.aptId === apt.id ? sightline : null;
  const eye = apt.eye_height_asl_m.toFixed(1);
  const eyeLabel = `${t(lang, 'eyeElevation')}: ${eye} ${t(lang, 'aslShort')}`;
  const floorButtons = ([{ tool: 'up', slot: upper, label: t(lang, 'floorUp'), Icon: ArrowUp, shortcut: 'PageUp' },
    { tool: 'down', slot: lower, label: t(lang, 'floorDown'), Icon: ArrowDown, shortcut: 'PageDown' }] as const)
    .map(({ tool, slot, Icon, shortcut, label }) => <button key={tool} type="button" className="balcony-step"
      {...(!mobile && toolProps(tool))} disabled={!slot} onClick={() => slot && selectApt(slot.id, false)}
      title={label} aria-label={label} aria-keyshortcuts={shortcut}><Icon aria-hidden="true" /></button>);
  const location = <><strong>{t(lang, 'plotWord')} <bdi dir="ltr">{plot.plot}</bdi></strong>
    <span className="balcony-floor" title={lang === 'he' ? apt.label_he : apt.label_en}>
      <span className="balcony-floor-full">{t(lang, 'floorWord')} </span>
      <span className="balcony-floor-short" aria-hidden="true">{copy.shortFloor}</span>
      <bdi dir="ltr">{apt.floor}</bdi>
    </span></>;
  const elevation = <span className="balcony-eye" title={eyeLabel}>
    <Eye aria-hidden="true"/><span className="sr-only">{t(lang, 'eyeElevation')} </span>
    <bdi dir="ltr">{eye}</bdi> {t(lang, 'aslShort')}</span>;
  const sea = rays && proposed ? <SeaViewReadout lang={lang} result={rays} frame={frame}/> :
    <span className="balcony-rays">{proposed ? copy.noEstimate : t(lang,'seaExisting')}</span>;
  const estimate = proposed && rays && rays.totalRays > 0 ? rays : null;
  const ratio = estimate ? `${estimate.clearRays}/${estimate.totalRays}` : null;
  const seaLabel = ratio ? `${ratio} ${t(lang,'seaSector')}` : copy.noEstimate;
  const ExitIcon = !mobile ? X : lang === 'he' ? ArrowRight : ArrowLeft;
  const exitLabel = mobile ? copy.backFromBalcony : t(lang,'exitBalcony');

  return <div className="balcony-hud" data-mobile={mobile} dir={lang === 'he' ? 'rtl' : 'ltr'}>
      {decks && <Suspense fallback={null}><BalconySplitOverlay decks={decks} lang={lang}/></Suspense>}
      <div className="balcony-status-wrap">
        <button type="button" ref={exitRef} className="balcony-exit glass-panel" onClick={() => exitBalcony(apt)}
          title={exitLabel} aria-label={exitLabel} aria-keyshortcuts="Escape">
          <ExitIcon aria-hidden="true" /><span>{mobile ? copy.back : copy.exit}</span>
        </button>
        {mobile ? <details className="balcony-mobile-status glass-panel">
          <summary aria-label={`${copy.balcony} · ${lang === 'he' ? apt.label_he : apt.label_en} · ${eyeLabel} · ${seaLabel}`}>
            <span>{location}</span>
            <span className="balcony-sea-summary" title={seaLabel}><i aria-hidden="true" data-verdict={estimate?.verdict ?? 'unavailable'}/>
              {ratio ? <bdi dir="ltr">{ratio}</bdi> : copy.noEstimate}</span>
            <ChevronDown aria-hidden="true"/>
          </summary>
          <div className="balcony-mobile-evidence glass-panel">{elevation}{sea}</div>
        </details> : <div className="balcony-status-strip">
          <div className="balcony-status-info" role="status" aria-live="polite" aria-atomic="true">
            <span className="balcony-mode">{decks ? (lang === 'he' ? 'המבט לשיתוף ולחזרה' : 'Share / return view') : copy.balcony}</span>
            {location}{elevation}{!decks && sea}
          </div>
        </div>}
        <div className="balcony-head-actions glass-panel">
          <CopyViewAction className="balcony-share"/><div ref={setManagementHost}/>
        </div>
      </div>
      {mobile && <div className="balcony-elevator balcony-navigation glass-panel" role="group" aria-label={t(lang, 'floorWord')}>{floorButtons}</div>}
      <div className="balcony-optics balcony-navigation glass-panel" role="group" aria-label={copy.zoom}>
        <button type="button" aria-label={copy.zoomIn} title={copy.zoomIn} disabled={fov <= BALCONY_LENS.min}
          onClick={() => setFov(magnifyBalcony(fov,1.15))}><Plus aria-hidden="true"/></button>
        <button type="button" aria-label={copy.resetZoom} title={copy.resetZoom} onClick={() => setFov(BALCONY_LENS.normal)}><bdi dir="ltr">1×</bdi></button>
        <button type="button" aria-label={copy.zoomOut} title={copy.zoomOut} disabled={fov >= BALCONY_LENS.max}
          onClick={() => setFov(magnifyBalcony(fov,1/1.15))}><Minus aria-hidden="true"/></button>
      </div>
      <div className="balcony-dock-wrap ab-dock-stack">
        <BalconyHint seen={hintSeen} lang={lang} />
        <div className="balcony-dock">
          <div role="toolbar" aria-label={copy.controls} aria-orientation="horizontal"
            className="balcony-navigation" onKeyDown={navigateToolbar}>
            {!mobile && floorButtons}
            <div className="balcony-aspects">
              <button type="button" {...toolProps('sea')} aria-pressed={west} aria-label={copy.seaAspect} title={copy.seaAspect}
                onClick={() => setCameraPreset('balcony_west')}><Waves aria-hidden="true" /><span>{copy.sea}</span></button>
              <button type="button" {...toolProps('carmel')} aria-pressed={!west} aria-label={copy.carmelAspect} title={copy.carmelAspect}
                onClick={() => setCameraPreset('balcony_east')}><Mountain aria-hidden="true" /><span>{copy.carmel}</span></button>
            </div>
          </div>
          <LightingPill compact />
          <BalconyComparison plots={plots} apt={apt} balcony mobile={mobile} managementHost={managementHost}/>
          {mobile && <Suspense fallback={null}><BalconyGyroButton lang={lang}/></Suspense>}
        </div>
      </div>
    </div>;
}

export function BalconyHud({ p1961, isMobile = false }: { p1961: Project1961Data; isMobile?: boolean }) {
  const preset = useAppStore((s) => s.cameraPreset);
  const plotId = useAppStore((s) => s.selectedPlot);
  const aptId = useAppStore((s) => s.selectedAptId);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const hintSeen = useRef(false);
  if (chooserOpen || (preset !== 'balcony_west' && preset !== 'balcony_east')) return null;

  const { plot, apt } = balconyLocation(p1961, plotId, aptId);
  return plot && apt ? <BalconyControls plots={p1961.plots} plot={plot} apt={apt} west={preset === 'balcony_west'}
    hintSeen={hintSeen} mobile={isMobile}/> : null;
}
