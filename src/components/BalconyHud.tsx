import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowDown, ArrowUp, Eye, Hand, Mountain, Waves, X } from 'lucide-react';
import type { ApartmentSlot, Language, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { balconyCopy } from '../i18n/balcony';
import { adjacentBalconySlot } from '../lib/balcony';
import { LightingPill } from './LightingPill';
import './balconyExplorer.css';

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

function BalconyControls({ plot, apt, west, hintSeen }: {
  plot: Plot1961; apt: ApartmentSlot; west: boolean; hintSeen: RefObject<boolean>;
}) {
  const lang = useAppStore((s) => s.lang);
  const copy = balconyCopy[lang];
  const selectApt = useAppStore((s) => s.selectApt);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const sightline = useAppStore((s) => s.sightline);
  const exitRef = useRef<HTMLButtonElement>(null);
  const [activeTool, setActiveTool] = useState<Tool>(west ? 'sea' : 'carmel');
  useEffect(() => { exitRef.current?.focus({ preventScroll: true }); }, []);

  const lower = adjacentBalconySlot(plot.apartments, apt, -1);
  const upper = adjacentBalconySlot(plot.apartments, apt, 1);
  const tabStop = (activeTool === 'up' && !upper) || (activeTool === 'down' && !lower)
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
  const sightNote = t(lang, 'sightDistNote');
  const eye = apt.eye_height_asl_m.toFixed(1);
  const eyeLabel = `${t(lang, 'eyeElevation')}: ${eye} ${t(lang, 'aslShort')}`;

  return (
    <div className="balcony-hud" dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <div className="balcony-status-wrap">
        <div className="balcony-status-strip">
          <div className="balcony-status-info" role="status" aria-live="polite" aria-atomic="true">
            <span className="balcony-mode">{copy.balcony}</span>
            <strong>{t(lang, 'plotWord')} <bdi dir="ltr">{plot.plot}</bdi></strong>
            <span className="balcony-floor" title={lang === 'he' ? apt.label_he : apt.label_en}>
              <span className="balcony-floor-full">{t(lang, 'floorWord')} </span>
              <span className="balcony-floor-short" aria-hidden="true">{copy.shortFloor}</span>
              <bdi dir="ltr">{apt.floor}</bdi>
            </span>
            <span className="balcony-eye" title={eyeLabel}>
              <Eye aria-hidden="true" />
              <span className="sr-only">{t(lang, 'eyeElevation')} </span>
              <bdi dir="ltr">{eye}</bdi> {t(lang, 'aslShort')}
            </span>
            {west && (
              <span className="balcony-rays" data-verdict={rays?.verdict}
                title={rays ? `${sightNote} (~${rays.coastDistanceKm.toFixed(1)} km)` : t(lang, 'sightUnavailable')}>
                {rays ? <>
                  <bdi dir="ltr">{rays.clearRays}/{rays.totalRays}</bdi>{' '}
                  <span className="balcony-rays-full">{t(lang, 'sightRaysFmt')}</span>
                  <span className="balcony-rays-short" aria-hidden="true">{copy.modelClear}</span>
                </> : copy.noEstimate}
                <span className="sr-only">. {rays ? sightNote : t(lang, 'sightUnavailable')}</span>
              </span>
            )}
          </div>
          <button type="button" ref={exitRef} className="balcony-exit" onClick={() => setCameraPreset('west_uphill')}
            title={t(lang, 'exitBalcony')} aria-label={t(lang, 'exitBalcony')} aria-keyshortcuts="Escape">
            <X aria-hidden="true" /><span>{copy.exit}</span>
          </button>
        </div>
      </div>

      <div className="balcony-dock-wrap">
        <BalconyHint seen={hintSeen} lang={lang} />
        <div className="balcony-dock">
          <div role="toolbar" aria-label={copy.controls} aria-orientation="horizontal"
            className="balcony-navigation" onKeyDown={navigateToolbar}>
            {([{ tool: 'down', slot: lower, label: t(lang, 'floorDown'), Icon: ArrowDown, shortcut: 'PageDown' },
              { tool: 'up', slot: upper, label: t(lang, 'floorUp'), Icon: ArrowUp, shortcut: 'PageUp' }] as const).map(
              ({ tool, slot, Icon, shortcut, label }) => (
                <button key={tool} type="button" className="balcony-step" {...toolProps(tool)}
                  disabled={!slot} onClick={() => slot && selectApt(slot.id, false)}
                  title={label} aria-label={label} aria-keyshortcuts={shortcut}><Icon aria-hidden="true" /></button>
              )
            )}
            <div className="balcony-aspects">
              <button type="button" {...toolProps('sea')} aria-pressed={west} aria-label={copy.seaAspect} title={copy.seaAspect}
                onClick={() => setCameraPreset('balcony_west')}><Waves aria-hidden="true" /><span>{copy.sea}</span></button>
              <button type="button" {...toolProps('carmel')} aria-pressed={!west} aria-label={copy.carmelAspect} title={copy.carmelAspect}
                onClick={() => setCameraPreset('balcony_east')}><Mountain aria-hidden="true" /><span>{copy.carmel}</span></button>
            </div>
          </div>
          <LightingPill compact />
        </div>
      </div>
    </div>
  );
}

export function BalconyHud({ p1961 }: { p1961: Project1961Data }) {
  const preset = useAppStore((s) => s.cameraPreset);
  const plotId = useAppStore((s) => s.selectedPlot);
  const aptId = useAppStore((s) => s.selectedAptId);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const hintSeen = useRef(false);
  if (chooserOpen || (preset !== 'balcony_west' && preset !== 'balcony_east')) return null;

  // Match CameraRig's standing point even for an apartment-only or incomplete deep link.
  const plot = p1961.plots.find((p) => p.apartments.some((a) => a.id === aptId))
    ?? p1961.plots.find((p) => p.plot === plotId) ?? p1961.plots[3] ?? p1961.plots[0];
  const apt = plot?.apartments.find((a) => a.id === aptId) ?? plot?.apartments.at(-1);
  return plot && apt ? <BalconyControls plot={plot} apt={apt} west={preset === 'balcony_west'} hintSeen={hintSeen} /> : null;
}
