import type { MutableRefObject } from 'react';
import type { PlotBadge } from '../types';
import { useAppStore } from '../store/useAppStore';
import { availableLayer } from '../lib/comparison';

interface PlotBadgesOverlayProps {
  badges: PlotBadge[];
  elMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
}

export function PlotBadgesOverlay({ badges, elMapRef }: PlotBadgesOverlayProps) {
  const layers = useAppStore((s) => s.layers);
  const activeProject = useAppStore((s) => s.activeProject);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const showPlots = useAppStore(s => availableLayer('plotBadges', s.terrainMode, s.visualStyle));
  const selectPlot = useAppStore((s) => s.selectPlotFromScene);

  if (!showPlots || !layers.plotBadges || chooserOpen || cameraPreset.startsWith('balcony')) {
    return null;
  }

  const isSheves = planMode === 'sheves_2026';

  const visibleBadges = badges.filter((b) => {
    if (b.group === 'lottery_1961') {
      return layers.p1961 && (activeProject === '1961' || activeProject === 'both' || layers.contextBadges);
    }
    if (b.group === 'lottery_1960') {
      return layers.p1960 && (activeProject === '1960' || activeProject === 'both' || layers.contextBadges);
    }
    return (
      layers.contextBadges &&
      layers.publicSites &&
      (b.group === 'commercial_public' || b.group === 'public_institution')
    );
  });

  return (
    <div
      aria-label="3D plot labels"
      className="fixed inset-0 z-10 pointer-events-none overflow-hidden select-none"
    >
      {visibleBadges.map((b) => {
        const is1961 = b.group === 'lottery_1961';
        const is1960 = b.group === 'lottery_1960';
        const isInteractive = is1961 || is1960;
        const isSelected = isInteractive && selectedPlot === b.plot;

        // Consistent identity: Blue = ALWAYS Project 1961, Amber = ALWAYS Project 1960
        const cls = is1961
          ? isSelected
            ? 'bg-sky-500 text-white ring-2 ring-white shadow-lg shadow-sky-500/50'
            : isSheves
              ? 'bg-blue-600/95 text-white hover:bg-sky-500 shadow-md ring-1 ring-amber-300/90'
              : 'bg-blue-600/95 text-white hover:bg-sky-500 shadow-md border border-blue-300/70'
          : is1960
            ? isSelected
              ? 'bg-amber-400 text-slate-950 ring-2 ring-white shadow-lg shadow-amber-500/50'
              : isSheves
                ? 'bg-amber-600/95 text-white hover:bg-amber-500 shadow-md ring-1 ring-emerald-300/95'
                : 'bg-amber-600/95 text-white hover:bg-amber-500 shadow-md border border-amber-200/70'
            : 'bg-teal-700/90 text-white border border-teal-200/60 shadow';

        return (
          <div
            key={`badge-ov-${b.plot}`}
            ref={(el) => {
              if (el) elMapRef.current.set(b.plot, el);
              else elMapRef.current.delete(b.plot);
            }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              opacity: 0,
              willChange: 'transform',
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isInteractive) selectPlot(b.plot);
              }}
              disabled={!isInteractive}
              aria-pressed={isInteractive ? isSelected : undefined}
              className={`plot-hit ${
                isInteractive ? 'cursor-pointer pointer-events-auto' : 'cursor-default pointer-events-none opacity-85'
              }`}
              title={`${b.plot} (${b.prototype})`}
            >
              <span className={`plot-pill ${cls}`}><strong>{b.plot}</strong>
              {isInteractive && (
                <span dir="ltr" className="opacity-90 font-medium">
                  ({isInteractive && isSheves ? `~${b.units}` : b.units})
                </span>
              )}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
