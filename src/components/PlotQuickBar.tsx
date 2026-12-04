import type { KeyboardEvent } from 'react';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import './sceneNavigation.css';

interface PlotQuickBarProps {
  p1961: Project1961Data;
  p1960: Project1961Data;
  isMobile: boolean;
}

function stepAlongRail(event: KeyboardEvent<HTMLElement>, rtl: boolean) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const current = buttons.findIndex((button) => button === event.target);
  if (current < 0) return;
  event.preventDefault();
  event.stopPropagation(); // CameraRig also listens for these keys.
  const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : Math.max(0, Math.min(buttons.length - 1, current + step));
  buttons[next].focus();
}

export function PlotQuickBar({ p1961, p1960, isMobile }: PlotQuickBarProps) {
  const lang = useAppStore((s) => s.lang);
  const scope = useAppStore((s) => s.activeProject);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const nearbyOpen = useAppStore(s => s.nearbyPanelOpen);
  const setPlanMode = useAppStore((s) => s.setPlanMode);
  if (chooserOpen || cameraPreset.startsWith('balcony') || (isMobile && nearbyOpen)) return null;

  const he = lang === 'he';
  const expanded = planMode === 'sheves_2026';
  const baseKey = scope === '1960' ? 'planBase1960' : scope === '1961' ? 'planBase2019' : 'planBothBase';
  const expandedKey = scope === '1960' ? 'planSi5281_1960' : scope === '1961' ? 'planSheves2026' : 'planBothExpanded';
  const nextScenario = `${he ? 'מעבר אל' : 'Switch to'} ${t(lang, expanded ? baseKey : expandedKey)}`;
  const scenarioLabel = scope === 'both'
    ? (expanded ? '2026 · ~297' : '2019 · 250')
    : t(lang, expanded ? expandedKey : baseKey);
  const scenario = (
    <button type="button" className="plot-scenario scene-control" title={nextScenario}
      aria-label={`${scenarioLabel}. ${nextScenario}`} aria-pressed={expanded}
      onClick={() => setPlanMode(expanded ? 'base_2019' : 'sheves_2026')}>
      {scenarioLabel}
    </button>
  );
  const projects = [{ id: '1961', data: p1961 }, { id: '1960', data: p1960 }];

  return (
    <div className="plot-rail-dock fixed z-20 pointer-events-none">
      <nav className="plot-rail glass-panel custom-scroll pointer-events-auto"
        aria-label={he ? 'בחירת מגרש ותרחיש תכנון' : 'Plot and planning scenario selection'}
        onKeyDown={(event) => stepAlongRail(event, he)}>
        {isMobile && scenario}
        {projects.filter(({ id }) => scope === 'both' || scope === id).map(({ id, data }) => (
          <div key={id} role="group" aria-label={`${he ? 'מגרשי הגרלה' : 'Plots in project'} ${id}`}
            data-scope={id} className="plot-rail-group">
            {(!isMobile || scope === 'both') && <span className="plot-rail-caption" aria-hidden="true">{id}</span>}
            {data.plots.map((plot) => {
              const active = selectedPlot === plot.plot;
              const name = `${he ? 'מגרש' : 'Plot'} ${plot.plot} · ${id}`;
              return (
                <button key={plot.plot} type="button" className="scene-control plot-key" aria-label={name}
                  aria-pressed={active} onClick={() => selectPlot(active ? null : plot.plot)}
                  title={`${name} · ${expanded ? '~' : ''}${plot.apartments.length} ${he ? 'יח״ד' : 'units'}`}>
                  {plot.plot}
                </button>
              );
            })}
          </div>
        ))}
        {!isMobile && scenario}
      </nav>
    </div>
  );
}
