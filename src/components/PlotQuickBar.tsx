import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';

interface PlotQuickBarProps {
  p1961: Project1961Data;
  p1960: Project1961Data;
}

export function PlotQuickBar({ p1961, p1960 }: PlotQuickBarProps) {
  const lang = useAppStore((s) => s.lang);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);

  // Hide quick bar when user is standing inside Balcony POV for 100% pure view
  if (cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
    return null;
  }

  const is1960 = activeProject === '1960';
  const activeData = is1960 ? p1960 : p1961;
  const isSheves = planMode === 'sheves_2026';

  return (
    <div className="fixed bottom-3 inset-x-0 z-20 pointer-events-none flex justify-center px-3 safe-bottom">
      <div className="glass-panel pointer-events-auto rounded-full px-2 py-1.5 shadow-2xl flex items-center gap-1 max-w-[96vw] overflow-x-auto">
        {/* Compact Project Switcher: 1961 | 1960 */}
        <div className="flex items-center rounded-full bg-slate-900/90 p-0.5 border border-slate-700/80 shrink-0 me-1">
          <button
            type="button"
            onClick={() => setActiveProject('1961')}
            className={`h-6 px-2 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
              !is1960 ? 'bg-blue-600 text-white shadow' : 'text-slate-300 hover:text-white'
            }`}
            title={lang === 'he' ? 'הגרלה 1961 (מגרשים 1, 3–8, 16)' : 'Project 1961 (Plots 1, 3–8, 16)'}
          >
            1961
          </button>
          <button
            type="button"
            onClick={() => setActiveProject('1960')}
            className={`h-6 px-2 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
              is1960 ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
            }`}
            title={lang === 'he' ? 'הגרלה 1960 (מגרשים 29–37 • תקן 5281: 190 יח״ד)' : 'Project 1960 (Plots 29–37 • SI 5281: 190 units)'}
          >
            1960
          </button>
        </div>

        {/* Active Project Plot Pills */}
        {activeData.plots.map((p) => {
          const active = selectedPlot === p.plot;
          const activeCls = is1960
            ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/40 ring-1 ring-amber-200'
            : 'bg-blue-600 text-white shadow-md shadow-blue-600/40 ring-1 ring-sky-300';
          return (
            <button
              key={p.plot}
              type="button"
              onClick={() => selectPlot(active ? null : p.plot)}
              className={`min-w-[28px] h-7 px-2 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
                active ? activeCls : 'bg-slate-800/80 text-slate-200 hover:bg-slate-700'
              }`}
              title={`${lang === 'he' ? 'מגרש' : 'Plot'} ${p.plot} (${p.statutory.units} ${lang === 'he' ? 'יח״ד' : 'units'})`}
            >
              {p.plot}
            </button>
          );
        })}

        {/* Scenario Toggle Pill (Base 2019 vs. Sheves / Certified SI 5281) */}
        {activeData.sheves_scenario && (
          <button
            type="button"
            onClick={() => setPlanMode(isSheves ? 'base_2019' : 'sheves_2026')}
            className={`ms-1 h-7 px-2.5 rounded-full text-[11px] font-bold transition-all cursor-pointer shrink-0 whitespace-nowrap border ${
              isSheves
                ? is1960
                  ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md shadow-emerald-500/30'
                  : 'bg-amber-500 text-slate-950 border-amber-300 shadow-md shadow-amber-500/30'
                : 'bg-slate-900/80 text-slate-300 border-slate-600/80 hover:border-emerald-400/70 hover:text-white'
            }`}
            title={
              is1960
                ? isSheves
                  ? lang === 'he'
                    ? 'פרויקט 1960 בתקן 5281 (190 יח״ד, 9 קומות) — לחץ לחזרה לתב״ע 2019 (160)'
                    : 'Project 1960 SI 5281 (190 units, 9 floors) — click for 2019 Base (160)'
                  : lang === 'he'
                    ? 'תב״ע 2019 (160 יח״ד) — לחץ להצגת אישור תקן 5281 (190 יח״ד, 9 קומות)'
                    : '2019 Base (160 units) — click to show SI 5281 certified (190 units, 9 floors)'
                : isSheves
                  ? lang === 'he'
                    ? 'תרחיש שבס פעיל (~107 יח״ד) — לחץ לחזרה לתב״ע 2019 (90)'
                    : 'Sheves +19% active (~107 units) — click for 2019 Base (90)'
                  : lang === 'he'
                    ? 'תב״ע 2019 (90 יח״ד) — לחץ להשוואה לתרחיש שבס (+19%, ~107 יח״ד)'
                    : '2019 Base (90 units) — click to preview Sheves +19% (~107 units)'
            }
          >
            {is1960
              ? isSheves
                ? lang === 'he'
                  ? 'תקן 5281 • 190'
                  : 'SI 5281 • 190'
                : lang === 'he'
                  ? 'תב״ע 160'
                  : 'Base 160'
              : isSheves
                ? lang === 'he'
                  ? 'שבס ~107'
                  : 'Sheves ~107'
                : lang === 'he'
                  ? 'תב״ע 90'
                  : 'Base 90'}
          </button>
        )}
      </div>
    </div>
  );
}
