import { ChevronDown, Eye, Mountain, Waves, X } from 'lucide-react';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { ConfidenceBadge } from './ConfidenceBadge';

interface PlotInspectorCardProps {
  p1961: Project1961Data;
  p1960: Project1961Data;
  isMobile: boolean;
}

export function PlotInspectorCard({ p1961, p1960, isMobile }: PlotInspectorCardProps) {
  const lang = useAppStore((s) => s.lang);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedBuildingCode = useAppStore((s) => s.selectedBuildingCode);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sightline = useAppStore((s) => s.sightline);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const selectBuildingCode = useAppStore((s) => s.selectBuildingCode);
  const selectApt = useAppStore((s) => s.selectApt);
  const setHoveredApt = useAppStore((s) => s.setHoveredApt);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const setProvenanceOpen = useAppStore((s) => s.setProvenanceOpen);

  if (!selectedPlot || cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
    return null;
  }

  const plot1960 = p1960.plots.find((p) => p.plot === selectedPlot);
  const plot = plot1960 ?? p1961.plots.find((p) => p.plot === selectedPlot);
  if (!plot) return null;
  const projectData = plot1960 ? p1960 : p1961;

  const activeBldg =
    plot.buildings.find((b) => b.code === selectedBuildingCode) ?? plot.buildings[0];
  const bldgApts = plot.apartments.filter((a) => a.building === activeBldg.code);
  const floorNums = Array.from(new Set(bldgApts.map((a) => a.floor))).sort((a, b) => b - a);
  const selectedApt = plot.apartments.find((a) => a.id === selectedAptId) ?? null;
  const is1960 = Boolean(plot1960);
  const isSheves = planMode === 'sheves_2026';
  const bonusDelta = plot.apartments.length - plot.statutory.units;

  return (
    <aside
      aria-label={`${t(lang, 'plotWord')} ${plot.plot}`}
      className={
        isMobile
          ? 'fixed bottom-[62px] inset-x-3 z-20 max-h-[46dvh] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
          : 'fixed top-[68px] start-3 z-20 w-[304px] max-h-[calc(100dvh-146px)] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
      }
    >
      {/* Subtle mobile bottom-sheet pill indicator */}
      {isMobile && (
        <div className="pt-1.5 flex justify-center shrink-0">
          <div className="w-9 h-1 rounded-full bg-slate-500/60" />
        </div>
      )}

      {/* Clean single-line Header */}
      <div className="px-3.5 py-2 border-b border-slate-700/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded-lg text-xs font-bold ${
              is1960 ? 'bg-amber-500 text-slate-950' : 'bg-blue-600 text-white'
            }`}
          >
            {t(lang, 'plotWord')} {plot.plot}
          </span>
          <span className="text-[10px] font-mono text-slate-400 shrink-0">#{projectData.lottery_id}</span>
          <span className="text-xs text-slate-200 font-medium truncate">
            {isSheves && '~'}{plot.apartments.length} {t(lang, 'unitsShort')}
            {isSheves && bonusDelta > 0 && (
              <span
                dir="ltr"
                className={`inline-block ms-1 ${is1960 ? 'text-emerald-300' : 'text-amber-300'}`}
              >
                (+{bonusDelta})
              </span>
            )}{' '}
            · {activeBldg.floors} {t(lang, 'floorsShort')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => selectPlot(null)}
          className="p-1 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          aria-label={t(lang, 'closeBtn')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto custom-scroll p-3 space-y-2.5">
        {/* Compact 2-Pill Plan Scenario Switch: Base 2019 vs. Sheves (1961) / Certified SI 5281 (1960) */}
        {projectData.sheves_scenario && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <button
                type="button"
                onClick={() => setPlanMode('base_2019')}
                className={`py-1 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  !isSheves
                    ? is1960
                      ? 'bg-amber-500 text-slate-950 font-bold shadow'
                      : 'bg-blue-600 text-white shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {t(lang, is1960 ? 'planBase1960' : 'planBase2019')}
              </button>
              <button
                type="button"
                onClick={() => setPlanMode('sheves_2026')}
                className={`py-1 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  isSheves
                    ? is1960
                      ? 'bg-emerald-500 text-slate-950 font-bold shadow'
                      : 'bg-amber-500 text-slate-950 font-bold shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {t(lang, is1960 ? 'planSi5281_1960' : 'planSheves2026')}
              </button>
            </div>
            {isSheves && (
              <p
                className={`text-[10px] leading-snug rounded-lg px-2 py-1.5 border ${
                  is1960
                    ? 'text-emerald-200/95 bg-emerald-950/55 border-emerald-400/35'
                    : 'text-amber-200/95 bg-amber-950/55 border-amber-400/35'
                }`}
              >
                {t(lang, is1960 ? 'plan1960FilingNote' : 'planShevesNote')}
              </p>
            )}
          </div>
        )}
        {/* Selected Floor Action Bar (compact & actionable) */}
        {selectedApt && (
          <div className="rounded-xl bg-sky-950/75 border border-sky-400/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-white truncate">
                {lang === 'he' ? selectedApt.label_he : selectedApt.label_en}
              </div>
              {sightline && sightline.aptId === selectedApt.id && (
                <span
                  title={`${t(lang, 'sightDistNote')} (~${sightline.coastDistanceKm.toFixed(1)} km)`}
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0 ${
                    sightline.verdict === 'clear'
                      ? 'bg-sky-500/25 text-sky-200'
                      : sightline.verdict === 'partial'
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  <Waves className="w-3 h-3" />
                  {sightline.clearRays}/{sightline.totalRays}
                </span>
              )}
            </div>

            <p className="text-[10px] text-slate-400">{t(lang, 'illustrativeSlot')} · {sightline?.aptId === selectedApt.id ? t(lang, 'sightDistNote') : t(lang, 'sightUnavailable')}</p>
            <div className="text-[11px] text-slate-300 flex flex-wrap gap-x-2.5 gap-y-0.5">
              <span>~{Math.round(selectedApt.elevation_asl_m)}m ASL</span>
              <span>·</span>
              <span>
                {selectedApt.est_rooms} {lang === 'he' ? 'חד׳' : 'rm'} ({selectedApt.est_net_sqm_band}m²)
              </span>
              <span>·</span>
              <span>
                {lang === 'he' ? 'מרפסת' : 'Terrace'} ~{selectedApt.terrace_depth_m}m
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setCameraPreset('balcony_west')}
                className="py-1.5 px-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{lang === 'he' ? 'מבט לים' : 'Sea View'}</span>
              </button>
              <button
                type="button"
                onClick={() => setCameraPreset('balcony_east')}
                className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-xs border border-slate-600 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Mountain className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t(lang, 'lookEastCarmel')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Building Switcher for Twin-Building Plot 1 */}
        {plot.buildings.length > 1 && (
          <div className="grid grid-cols-2 gap-1">
            {plot.buildings.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => selectBuildingCode(b.code)}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  b.code === activeBldg.code
                    ? 'bg-blue-600/35 border-blue-400 text-white'
                    : 'bg-slate-800/60 border-slate-700 text-slate-300'
                }`}
              >
                {lang === 'he' ? b.name_he : b.name_en}
              </button>
            ))}
          </div>
        )}

        {/* Clean Interactive Floor Selector */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
            <span>{lang === 'he' ? 'בחר קומה ודירה משוערת:' : 'Select floor / unit slot:'}</span>
            <ConfidenceBadge tier="scenario_estimate" lang={lang} />
          </div>

          <div className="space-y-1">
            {floorNums.map((fNum) => {
              const rowApts = bldgApts.filter((a) => a.floor === fNum);
              const elev = rowApts[0]?.elevation_asl_m ?? 0;
              const rowGridCls =
                rowApts.length >= 3
                  ? 'grid-cols-3'
                  : rowApts.length === 2
                    ? 'grid-cols-2'
                    : 'grid-cols-1';
              return (
                <div key={fNum} className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0 text-[11px] text-slate-300 font-semibold">
                    {lang === 'he' ? `ק׳ ${fNum}` : `F${fNum}`}{' '}
                    <span className="text-[10px] text-slate-400 font-normal">{Math.round(elev)}m</span>
                  </span>
                  <div className={`flex-1 grid gap-1 ${rowGridCls}`}>
                    {rowApts.map((apt) => {
                      const active = apt.id === selectedAptId;
                      return (
                        <button
                          key={apt.id}
                          type="button"
                          onClick={() => selectApt(apt.id, false)}
                          onMouseEnter={() => setHoveredApt(apt.id)}
                          onMouseLeave={() => setHoveredApt(null)}
                          className={`px-1.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors flex items-center justify-between gap-1 cursor-pointer ${
                            active
                              ? 'bg-sky-500 text-slate-950 border-white font-bold'
                              : 'bg-slate-800/80 text-slate-200 border-slate-700/80 hover:border-sky-400/70'
                          }`}
                        >
                          <span className="truncate">
                            {apt.wing === 'N'
                              ? lang === 'he'
                                ? 'צפון'
                                : 'North'
                              : apt.wing === 'C'
                                ? lang === 'he'
                                  ? 'מרכז'
                                  : 'Center'
                                : apt.wing === 'S'
                                  ? lang === 'he'
                                    ? 'דרום'
                                    : 'South'
                                  : lang === 'he'
                                    ? `דירה ${fNum}`
                                    : `Unit ${fNum}`}
                          </span>
                          <span className={`text-[10px] shrink-0 ${active ? 'text-slate-900' : 'text-slate-400'}`}>
                            {apt.est_rooms} {lang === 'he' ? 'ח׳' : 'rm'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Collapsible Statutory Details & Disclaimer (Zero Clutter by Default!) */}
        <details className="rounded-xl bg-slate-900/60 border border-slate-700/70 text-[11px] group">
          <summary className="px-2.5 py-2 cursor-pointer flex items-center justify-between text-slate-300 font-medium list-none">
            <span>{lang === 'he' ? 'נתוני תב״ע, דגם והיתר' : 'Statutory Rights & Permit Note'}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-800 space-y-1.5 text-slate-300">
            <div className="flex justify-between"><span>{t(lang, 'confStatutory')}</span><span>{plot.statutory.units} {t(lang, 'unitsShort')}</span></div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'landArea')}</span>
              <span>{Math.round(plot.area_m2).toLocaleString()} m²</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'totalRights')}</span>
              <span>{plot.statutory.total_sqm.toLocaleString()} m² ({plot.statutory.zone})</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'prototypeLabel')}</span>
              <span className="font-mono text-amber-200">{plot.appendix_2019.prototype}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'parkingAccess')}</span>
              <span>{lang === 'he' ? plot.appendix_2019.parking_access_he : plot.appendix_2019.parking_access_en}</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-snug pt-1">
              {t(lang, is1960 ? 'aptCaveat1960' : 'aptCaveat')}
            </p>
            <button
              type="button"
              onClick={() => setProvenanceOpen(true)}
              className="text-[11px] text-sky-400 hover:underline font-medium cursor-pointer"
            >
              {t(lang, 'sourcesBtn')} →
            </button>
          </div>
        </details>
      </div>
    </aside>
  );
}
