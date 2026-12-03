import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';

interface PlotQuickBarProps {
  p1961: Project1961Data;
  p1960: Project1961Data;
  isMobile: boolean;
}

export function PlotQuickBar({ p1961, p1960, isMobile }: PlotQuickBarProps) {
  const lang = useAppStore((s) => s.lang);
  const activeProject = useAppStore((s) => s.activeProject);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);

  // Hide quick bar on first-visit chooser or inside pure Balcony POV
  if (chooserOpen || cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
    return null;
  }

  const isHe = lang === 'he';
  const isSheves = planMode === 'sheves_2026';
  const show1961 = activeProject === '1961' || activeProject === 'both';
  const show1960 = activeProject === '1960' || activeProject === 'both';

  const scenarioLabel =
    activeProject === '1960'
      ? isSheves
        ? isHe
          ? 'רישום מקדמי • 190'
          : 'Preliminary • 190'
        : isHe
          ? 'תב״ע 160'
          : 'Base 160'
      : activeProject === '1961'
        ? isSheves
          ? isHe
            ? 'שבס ~107'
            : 'Sheves ~107'
          : isHe
            ? 'תב״ע 90'
            : 'Base 90'
        : isSheves
          ? isHe
            ? '2026 • ~297'
            : '2026 • ~297'
          : isHe
            ? '2019 • 250'
            : '2019 • 250';

  return (
    <div className="fixed bottom-3 inset-x-0 z-20 pointer-events-none flex justify-center px-2.5 safe-bottom">
      <div className="glass-panel pointer-events-auto rounded-full px-2 py-1.5 shadow-2xl flex items-center gap-1 max-w-[97vw] overflow-x-auto no-scrollbar">
        {/* Project 1961 Plot Buttons */}
        {show1961 && (
          <>
            {!isMobile && (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-blue-300 px-1.5 whitespace-nowrap shrink-0">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                {activeProject === 'both' ? '1961' : isHe ? 'מגרשי 1961:' : '1961 Plots:'}
              </span>
            )}
            {p1961.plots.map((p) => {
              const active = selectedPlot === p.plot;
              return (
                <button
                  key={p.plot}
                  type="button"
                  onClick={() => selectPlot(active ? null : p.plot)}
                  className={`min-w-[30px] h-7 px-1.5 sm:px-2 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/40 ring-1 ring-sky-300'
                      : activeProject === 'both'
                        ? 'bg-blue-950/75 text-blue-100 border border-blue-400/25 hover:bg-blue-800/80'
                        : 'bg-slate-800/85 text-slate-100 hover:bg-slate-700'
                  }`}
                  title={`${isHe ? 'מגרש' : 'Plot'} ${p.plot} (#1961 · ${isSheves ? '~' : ''}${p.apartments.length} ${isHe ? 'יח״ד' : 'units'})`}
                >
                  {p.plot}
                </button>
              );
            })}
          </>
        )}

        {/* Clean Divider when Both Projects are Active */}
        {activeProject === 'both' && <div className="w-px h-5 bg-slate-600/75 mx-1 shrink-0" />}

        {/* Project 1960 Plot Buttons */}
        {show1960 && (
          <>
            {!isMobile && (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-300 px-1.5 whitespace-nowrap shrink-0">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                {activeProject === 'both' ? '1960' : isHe ? 'מגרשי 1960:' : '1960 Plots:'}
              </span>
            )}
            {p1960.plots.map((p) => {
              const active = selectedPlot === p.plot;
              return (
                <button
                  key={p.plot}
                  type="button"
                  onClick={() => selectPlot(active ? null : p.plot)}
                  className={`min-w-[29px] h-7 px-1.5 sm:px-2 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
                    active
                      ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/40 ring-1 ring-amber-200'
                      : activeProject === 'both'
                        ? 'bg-amber-950/70 text-amber-100 border border-amber-400/25 hover:bg-amber-800/75'
                        : 'bg-slate-800/85 text-slate-100 hover:bg-slate-700'
                  }`}
                  title={`${isHe ? 'מגרש' : 'Plot'} ${p.plot} (#1960 · ${isSheves ? '~' : ''}${p.apartments.length} ${isHe ? 'יח״ד' : 'units'})`}
                >
                  {p.plot}
                </button>
              );
            })}
          </>
        )}

        {/* Desktop Scenario Toggle Pill (on Mobile this sits cleanly in TopBar Row 2 so all 9 plots fit without scrolling!) */}
        {!isMobile && (
          <button
            type="button"
            onClick={() => setPlanMode(isSheves ? 'base_2019' : 'sheves_2026')}
            className={`ms-1 h-7 px-2.5 rounded-full text-[11px] font-bold transition-all cursor-pointer shrink-0 whitespace-nowrap border ${
              isSheves
                ? activeProject === '1961'
                  ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md shadow-amber-500/30'
                  : 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md shadow-emerald-500/30'
                : 'bg-slate-900/80 text-slate-300 border-slate-600/80 hover:border-emerald-400/70 hover:text-white'
            }`}
            title={
              isHe
                ? 'לחץ להחלפה בין תב״ע 2019 לבין עדכון 2026 (תקן 5281 / שבס)'
                : 'Click to toggle between 2019 Base Taba and 2026 SI 5281 / Sheves'
            }
          >
            {scenarioLabel}
          </button>
        )}
      </div>
    </div>
  );
}
