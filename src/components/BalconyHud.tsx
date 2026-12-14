import { lazy,Suspense,useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Eye, Hand, Minus, Mountain, Plus, RotateCw, Waves, X } from 'lucide-react';
import type { ApartmentSlot, Language, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { balconyCopy } from '../i18n/balcony';
import { adjacentBalconySlot, balconyLocation } from '../lib/balcony';
import { BALCONY_LENS, magnifyBalcony } from '../lib/balconyLens';
import { LightingPill } from './LightingPill';
import { SeaViewReadout } from './SeaViewReadout';
import { DeckWaterStudy, FloorUpStudy } from './DeckWaterStudy';
import { deckGroup, useDeckStudy } from '../lib/apartmentViews';
import { seaCategory } from '../lib/seaCategory';
import { inferProjectForPlot } from '../lib/geo';
import { scenarioName, sevenOpen } from '../lib/deckReading';
import { useCloseRequest } from '../lib/useCloseRequest';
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

type Tool = 'down' | 'up' | 'sea' | 'reverse';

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
  const projectId = inferProjectForPlot(apt.plot);
  const view = deckGroup(useDeckStudy().index,projectId,plan)?.get(apt.id);
  const decks = !mobile && pair ? resolveSplit(pair, plan, plots) : null;
  const [managementHost, setManagementHost] = useState<HTMLDivElement | null>(null);
  const [managing, setManaging] = useState(false), [statusOpen,setStatusOpen] = useState(false);
  const statusRef = useRef<HTMLDetailsElement>(null);
  useCloseRequest(mobile && !managing && !statusOpen, () => exitBalcony(apt));
  const closeStatus = () => {
    statusRef.current?.querySelector('summary')?.focus({preventScroll:true});
    setStatusOpen(false);
  };
  useCloseRequest(mobile && !managing && statusOpen, closeStatus);
  useLayoutEffect(() => { if (pair && !decks) closeSplit(); }, [pair, decks]);
  useLayoutEffect(() => () => closeSplit(), []);
  const exitRef = useRef<HTMLButtonElement>(null);
  const [activeTool, setActiveTool] = useState<Tool>(west ? 'sea' : 'reverse');
  useEffect(() => { exitRef.current?.focus({ preventScroll: true }); }, []);

  const lower = adjacentBalconySlot(plot.apartments, apt, -1);
  const upper = adjacentBalconySlot(plot.apartments, apt, 1);
  const tabStop = (activeTool === 'up' && (mobile || !upper)) || (activeTool === 'down' && (mobile || !lower))
    ? (west ? 'sea' : 'reverse') : activeTool;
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
  const wingName = {N:copy.north,S:copy.south,C:copy.center,full:copy.fullWing}[apt.wing];
  const identity = `${copy.standingAt} · ${projectId} · ${t(lang,'plotWord')} ${plot.plot} · ${t(lang,'buildingWord')} ${apt.building} · ${t(lang,'floorWord')} ${apt.floor} · ${apt.wing === 'full' ? wingName : `${copy.wing}: ${wingName}`} · ${scenarioName(plot.plot,plan,lang)}`;
  const location = <><strong>{t(lang, 'plotWord')} <bdi dir="ltr">{plot.plot}</bdi></strong>
    <span>{t(lang,'buildingWord')} <bdi dir="ltr">{apt.building}</bdi></span>
    <span className="balcony-floor" title={lang === 'he' ? apt.label_he : apt.label_en}>
      <span className="balcony-floor-full">{t(lang, 'floorWord')} </span>
      <span className="balcony-floor-short" aria-hidden="true">{copy.shortFloor}</span>
      <bdi dir="ltr">{apt.floor}</bdi>
    </span>{apt.wing !== 'full' && <span>{wingName}</span>}</>;
  const elevation = <span className="balcony-eye" title={eyeLabel}>
    <Eye aria-hidden="true"/><span className="sr-only">{t(lang, 'eyeElevation')} </span>
    <bdi dir="ltr">{eye}</bdi> {t(lang, 'aslShort')}</span>;
  const sea = rays && proposed ? <SeaViewReadout lang={lang} result={rays} frame={frame}/> :
    <span className="balcony-rays">{proposed ? copy.noEstimate : t(lang,'seaExisting')}</span>;
  const scores = ([60,500] as const).map(distance => {
    const clear = view ? sevenOpen(view,distance) : null;
    return {distance, label:`${distance} ${t(lang,'metersShort')}`, ratio:clear===null?null:`${clear}/7`,
      verdict:clear===null?'unavailable':seaCategory(clear)};
  });
  const seaLabel = `${copy.waterPastShore}: ${scores.map(s=>`${s.label}: ${s.ratio??copy.noEstimate}`).join('; ')}`;
  const ExitIcon = !mobile ? X : lang === 'he' ? ArrowRight : ArrowLeft;
  const exitLabel = mobile ? copy.backFromBalcony : t(lang,'exitBalcony');

  return <div className="balcony-hud" data-mobile={mobile} dir={lang === 'he' ? 'rtl' : 'ltr'}>
      {decks && <Suspense fallback={null}><BalconySplitOverlay decks={decks} lang={lang}/></Suspense>}
      <div className="balcony-status-wrap">
        <button type="button" ref={exitRef} className="balcony-exit glass-panel" onClick={() => exitBalcony(apt)}
          title={exitLabel} aria-label={exitLabel} aria-keyshortcuts="Escape">
          <ExitIcon aria-hidden="true" /><span>{mobile ? copy.back : copy.exit}</span>
        </button>
        <details ref={statusRef} open={statusOpen}
          className={`${mobile ? 'balcony-mobile-status' : 'balcony-desktop-status'} glass-panel`}
          onKeyDown={e=>{if(statusOpen && e.key==='Escape' && !e.defaultPrevented){e.preventDefault();e.stopPropagation();closeStatus();}}}>
          <summary aria-expanded={statusOpen} aria-label={`${identity} · ${eyeLabel} · ${seaLabel}`} onClick={e=>{e.preventDefault();setStatusOpen(v=>!v);}}>
            <span><bdi dir="ltr">#{projectId}</bdi>{location}<small>{plan === 'base_2019' ? '2019' : '2026'}</small></span>
            <span className="balcony-sea-summary" title={seaLabel}>{scores.map(s=>
              <span className="balcony-sea-band" key={s.distance} data-water-distance={s.distance}>
                <i aria-hidden="true" data-verdict={s.verdict}/><span><bdi>{s.label}</bdi>:</span> <bdi dir="ltr">{s.ratio??'—'}</bdi>
              </span>)}</span>
            <ChevronDown aria-hidden="true"/>
          </summary>
          <div className="balcony-mobile-evidence glass-panel">
            <p>{identity}</p>{elevation}
            {decks && <small>{lang === 'he' ? 'המבט לשיתוף ולחזרה' : 'Share / return view'}</small>}
            <DeckWaterStudy plot={apt.plot} aptId={apt.id} compact/>
            <FloorUpStudy apt={apt} plots={plots}/>
            {!decks && <details><summary>{copy.whatIf}</summary>{sea}</details>}
            <button type="button" className="scene-control" onClick={()=>setCameraPreset('carmel_outlook')}>
              <Mountain size={16} aria-hidden="true"/>{copy.aerialCarmel}</button>
          </div>
        </details>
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
              <button type="button" {...toolProps('reverse')} aria-pressed={!west} aria-label={copy.reverseAspect} title={copy.reverseAspect}
                onClick={() => setCameraPreset('balcony_east')}><RotateCw aria-hidden="true" /><span>{copy.reverse}</span></button>
            </div>
          </div>
          <LightingPill compact />
          <BalconyComparison plots={plots} apt={apt} balcony mobile={mobile} managementHost={managementHost} onManaging={setManaging}/>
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
