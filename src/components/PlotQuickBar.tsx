import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';

export function PlotQuickBar({ p1961 }: { p1961: Project1961Data }) {
  const lang = useAppStore((s) => s.lang);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);

  // Hide quick bar when user is standing inside Balcony POV for 100% pure view
  if (cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
    return null;
  }

  const isSheves = planMode === 'sheves_2026';

  return (
    <div className="fixed bottom-3 inset-x-0 z-20 pointer-events-none flex justify-center px-3 safe-bottom">
      <div className="glass-panel pointer-events-auto rounded-full px-2.5 py-1.5 shadow-2xl flex items-center gap-1 max-w-[96vw] overflow-x-auto">
        <span className="text-[11px] font-semibold text-slate-300 px-1.5 whitespace-nowrap shrink-0">
          {lang === 'he' ? 'מגרשי 1961:' : '1961 Plots:'}
        </span>
        {p1961.plots.map((p) => {
          const active = selectedPlot === p.plot;
          return (
            <button
              key={p.plot}
              type="button"
              onClick={() => selectPlot(active ? null : p.plot)}
              className={`min-w-[30px] h-7 px-2 rounded-full text-xs font-bold transition-all cursor-pointer shrink-0 ${
                active
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/40 ring-1 ring-sky-300'
                  : 'bg-slate-800/80 text-slate-200 hover:bg-slate-700'
              }`}
              title={`${lang === 'he' ? 'מגרש' : 'Plot'} ${p.plot} (${p.statutory.units} ${lang === 'he' ? 'יח״ד' : 'units'})`}
            >
              {p.plot}
            </button>
          );
        })}
        {p1961.sheves_scenario && (
          <button
            type="button"
            onClick={() => setPlanMode(isSheves ? 'base_2019' : 'sheves_2026')}
            className={`ms-1 h-7 px-2.5 rounded-full text-[11px] font-bold transition-all cursor-pointer shrink-0 whitespace-nowrap border ${
              isSheves
                ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md shadow-amber-500/30'
                : 'bg-slate-900/80 text-slate-300 border-slate-600/80 hover:border-amber-400/70 hover:text-amber-200'
            }`}
            title={
              isSheves
                ? lang === 'he'
                  ? 'תרחיש שבס פעיל (~107 יח״ד) — לחץ לחזרה לתב״ע 2019 (90)'
                  : 'Sheves +19% active (~107 units) — click to switch back to 2019 Base (90)'
                : lang === 'he'
                  ? 'תב״ע 2019 (90 יח״ד) — לחץ להשוואה לתרחיש שבס (+19%, ~107 יח״ד)'
                  : '2019 Base (90 units) — click to preview Sheves +19% (~107 units)'
            }
          >
            {isSheves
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
