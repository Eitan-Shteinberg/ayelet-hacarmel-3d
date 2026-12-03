import { AlertTriangle, Building2, Eye, Mountain, Sparkles, Waves } from 'lucide-react';
import type { ApartmentSlot, Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { ConfidenceBadge } from './ConfidenceBadge';

interface ExplorerTabProps {
  p1961: Project1961Data;
}

function SlotTypeLabel({ type, lang }: { type: ApartmentSlot['slot_type']; lang: 'he' | 'en' }) {
  const key =
    type === 'garden'
      ? 'slotGarden'
      : type === 'small_20pct'
        ? 'slotSmall'
        : type === 'penthouse'
          ? 'slotPenthouse'
          : 'slotTerraced';
  return <span>{t(lang, key)}</span>;
}

function FloorStackPicker({ plot }: { plot: Plot1961 }) {
  const lang = useAppStore((s) => s.lang);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const selectedBuildingCode = useAppStore((s) => s.selectedBuildingCode);
  const selectBuildingCode = useAppStore((s) => s.selectBuildingCode);
  const selectApt = useAppStore((s) => s.selectApt);
  const setHoveredApt = useAppStore((s) => s.setHoveredApt);

  const activeBldg =
    plot.buildings.find((b) => b.code === selectedBuildingCode) ?? plot.buildings[0];
  const bldgApts = plot.apartments.filter((a) => a.building === activeBldg.code);

  // Group apartments by floor descending (top penthouse at top of stack!)
  const floorNums = Array.from(new Set(bldgApts.map((a) => a.floor))).sort((a, b) => b - a);
  const isTwinWing = bldgApts.some((a) => a.wing === 'N' || a.wing === 'S');

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-200">{t(lang, 'floorStackHeading')}</h3>
        <ConfidenceBadge tier="scenario_estimate" lang={lang} />
      </div>

      {/* Building switcher for Plot 1 (Twin Buildings 1A & 1B) */}
      {plot.buildings.length > 1 && (
        <div className="grid grid-cols-2 gap-1.5">
          {plot.buildings.map((b) => {
            const active = b.code === activeBldg.code;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => selectBuildingCode(b.code)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600/30 border-blue-400 text-white'
                    : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {lang === 'he' ? b.name_he : b.name_en}
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive vertical floor stack */}
      <div className="rounded-xl bg-slate-900/75 border border-slate-700/70 p-2 space-y-1">
        {floorNums.map((fNum) => {
          const rowApts = bldgApts.filter((a) => a.floor === fNum);
          const elev = rowApts[0]?.elevation_asl_m ?? 0;
          const nearStreet = Math.abs(elev - activeBldg.street_asl_m) < 2.2;

          return (
            <div key={fNum}>
              <div className="flex items-center gap-1.5">
                <div className="w-14 shrink-0 text-[10px] text-slate-400 leading-tight text-center">
                  <div className="font-bold text-slate-200">
                    {t(lang, 'floorWord')} {fNum}
                  </div>
                  <div>{Math.round(elev)}m</div>
                </div>

                <div className={`flex-1 grid gap-1 ${isTwinWing ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {rowApts.map((apt) => {
                    const active = apt.id === selectedAptId;
                    const badgeDot =
                      apt.slot_type === 'penthouse'
                        ? 'bg-amber-400'
                        : apt.slot_type === 'garden'
                          ? 'bg-emerald-400'
                          : apt.slot_type === 'small_20pct'
                            ? 'bg-violet-400'
                            : 'bg-sky-400';

                    return (
                      <button
                        key={apt.id}
                        type="button"
                        onClick={() => selectApt(apt.id, false)}
                        onMouseEnter={() => setHoveredApt(apt.id)}
                        onMouseLeave={() => setHoveredApt(null)}
                        className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-all flex items-center justify-between gap-1 cursor-pointer ${
                          active
                            ? 'bg-sky-500 text-slate-950 border-white font-bold shadow-md shadow-sky-500/30'
                            : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:border-sky-400/70 hover:bg-slate-700/80'
                        }`}
                      >
                        <span className="flex items-center gap-1 truncate">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-slate-950' : badgeDot}`} />
                          <span className="truncate">
                            {apt.wing === 'N'
                              ? lang === 'he'
                                ? 'צפון'
                                : 'North'
                              : apt.wing === 'S'
                                ? lang === 'he'
                                  ? 'דרום'
                                  : 'South'
                                : lang === 'he'
                                  ? `דירה ${fNum}`
                                  : `Unit ${fNum}`}
                          </span>
                        </span>
                        <span className={`text-[10px] shrink-0 ${active ? 'text-slate-900' : 'text-slate-400'}`}>
                          {apt.est_rooms} {lang === 'he' ? 'ח׳' : 'rm'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {nearStreet && (
                <div className="my-1 flex items-center gap-1.5 text-[10px] text-amber-300/90">
                  <div className="h-px flex-1 bg-amber-400/40" />
                  <span>
                    {t(lang, 'streetLevel')} (~{Math.round(activeBldg.street_asl_m)}m)
                  </span>
                  <div className="h-px flex-1 bg-amber-400/40" />
                </div>
              )}
            </div>
          );
        })}

        {/* Legend dots */}
        <div className="pt-1.5 mt-1 border-t border-slate-800 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            {lang === 'he' ? 'גג/פנטהאוז' : 'Penthouse'}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-sky-400" />
            {lang === 'he' ? 'מדורגת' : 'Terraced'}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-violet-400" />
            {lang === 'he' ? 'קטנה (20%)' : 'Small 20%'}
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            {lang === 'he' ? 'גן תחתון' : 'Garden'}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ExplorerTab({ p1961 }: ExplorerTabProps) {
  const lang = useAppStore((s) => s.lang);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sightline = useAppStore((s) => s.sightline);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);

  const plot = p1961.plots.find((p) => p.plot === selectedPlot) ?? p1961.plots[3];
  const selectedApt = plot.apartments.find((a) => a.id === selectedAptId) ?? null;
  const bldg0 = plot.buildings[0];

  return (
    <div className="space-y-4">
      {/* Permit status notice */}
      <div className="rounded-xl bg-amber-500/12 border border-amber-400/30 px-3 py-2 flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
        <div className="text-[11px] text-amber-100/95 leading-snug">
          <div className="font-semibold">{t(lang, 'permitBadge')}</div>
          <div className="opacity-85 mt-0.5">
            {lang === 'he' ? p1961.developer : p1961.developer_en}
          </div>
        </div>
      </div>

      {/* 8-Plot Selector Grid */}
      <div className="space-y-1.5">
        <h2 className="text-xs font-semibold text-slate-300">{t(lang, 'selectPlotHeading')}</h2>
        <div className="grid grid-cols-4 gap-1.5">
          {p1961.plots.map((p) => {
            const active = p.plot === plot.plot;
            return (
              <button
                key={p.plot}
                type="button"
                onClick={() => selectPlot(p.plot)}
                className={`p-2 rounded-xl border text-center transition-all cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white border-sky-300 shadow-lg shadow-blue-600/30'
                    : 'bg-slate-800/75 text-slate-200 border-slate-700/80 hover:border-blue-400/60 hover:bg-slate-800'
                }`}
              >
                <div className="text-sm font-bold leading-none">
                  {t(lang, 'plotWord')} {p.plot}
                </div>
                <div className={`text-[10px] mt-1 ${active ? 'text-sky-100' : 'text-slate-400'}`}>
                  {p.statutory.units} {t(lang, 'unitsShort')}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Apartment Details & Balcony POV CTA */}
      {selectedApt && (
        <div className="rounded-2xl bg-gradient-to-br from-sky-950/90 to-slate-900/95 border border-sky-400/45 p-3 space-y-2.5 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-white">
                {lang === 'he' ? selectedApt.label_he : selectedApt.label_en}
              </div>
              <div className="text-[11px] text-sky-300 flex items-center gap-1 mt-0.5">
                <Sparkles className="w-3 h-3" />
                <SlotTypeLabel type={selectedApt.slot_type} lang={lang} />
              </div>
            </div>
            <ConfidenceBadge tier="scenario_estimate" lang={lang} />
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded-lg bg-slate-900/70 px-2 py-1.5">
              <div className="text-slate-400 text-[10px]">{t(lang, 'floorElevation')}</div>
              <div className="font-semibold text-white">
                {selectedApt.elevation_asl_m.toFixed(1)} {t(lang, 'aslShort')}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1.5">
              <div className="text-slate-400 text-[10px]">{t(lang, 'relStreet')}</div>
              <div className="font-semibold text-white">
                {Math.abs(selectedApt.rel_street_floors) < 0.4
                  ? t(lang, 'atStreet')
                  : selectedApt.rel_street_floors > 0
                    ? `+${selectedApt.rel_street_floors} ${t(lang, 'aboveStreet')}`
                    : `${selectedApt.rel_street_floors} ${t(lang, 'belowStreet')}`}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1.5">
              <div className="text-slate-400 text-[10px]">{t(lang, 'estRooms')}</div>
              <div className="font-semibold text-white">
                {selectedApt.est_rooms} ({selectedApt.est_net_sqm_band} {t(lang, 'sqmShort')})
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1.5">
              <div className="text-slate-400 text-[10px]">{t(lang, 'terraceDepth')}</div>
              <div className="font-semibold text-white">
                ~{selectedApt.terrace_depth_m} {t(lang, 'metersShort')} ({selectedApt.primary_aspect})
              </div>
            </div>
          </div>

          {/* Live 3D Raycast Sea-View Sightline Verdict */}
          {sightline && sightline.aptId === selectedApt.id && (
            <div
              className={`rounded-xl px-2.5 py-2 border text-[11px] space-y-1 ${
                sightline.verdict === 'clear'
                  ? 'bg-sky-500/15 border-sky-400/40 text-sky-100'
                  : sightline.verdict === 'partial'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-100'
                    : 'bg-slate-800/90 border-slate-600 text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span className="flex items-center gap-1.5">
                  <Waves className="w-3.5 h-3.5 text-sky-300" />
                  {sightline.verdict === 'clear'
                    ? t(lang, 'sightClear')
                    : sightline.verdict === 'partial'
                      ? t(lang, 'sightPartial')
                      : t(lang, 'sightBlocked')}
                </span>
                <span className="text-[10px] opacity-85">
                  {sightline.clearRays}/{sightline.totalRays} {t(lang, 'sightRaysFmt')}
                </span>
              </div>
              <p className="text-[10px] opacity-80 leading-snug">{t(lang, 'sightDistNote')}</p>
            </div>
          )}

          {/* Balcony POV buttons */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setCameraPreset('balcony_west')}
              className="py-2 px-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{t(lang, 'stepOntoBalconyWest')}</span>
            </button>
            <button
              type="button"
              onClick={() => setCameraPreset('balcony_east')}
              className="py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-xs border border-slate-600 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Mountain className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t(lang, 'lookEastCarmel')}</span>
            </button>
          </div>

          <p className="text-[10px] text-slate-400 leading-relaxed">{t(lang, 'aptCaveat')}</p>
        </div>
      )}

      {/* Interactive Floor Stack Picker */}
      <FloorStackPicker plot={plot} />

      {/* Binding Statutory Rights Card */}
      <div className="rounded-xl bg-slate-900/65 border border-slate-700/70 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Building2 className="w-3.5 h-3.5 text-sky-400" />
            <span>
              {t(lang, 'plotWord')} {plot.plot} — {t(lang, 'statutorySection')}
            </span>
          </div>
          <ConfidenceBadge tier="statutory_verified" lang={lang} />
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'landArea')}</span>
            <span className="font-semibold text-slate-100">
              {Math.round(plot.area_m2).toLocaleString()} {t(lang, 'sqmShort')}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'primaryArea')}</span>
            <span className="font-semibold text-slate-100">
              {plot.statutory.primary_sqm.toLocaleString()} {t(lang, 'sqmShort')}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'totalRights')}</span>
            <span className="font-semibold text-slate-100">
              {plot.statutory.total_sqm.toLocaleString()} {t(lang, 'sqmShort')}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'maxHeightFloors')}</span>
            <span className="font-semibold text-slate-100">
              {plot.statutory.max_height_m}m / {plot.statutory.max_floors}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'smallUnitsRule')}</span>
            <span className="font-semibold text-slate-100">
              ≥{plot.statutory.small_units_min_20pct} {t(lang, 'unitsShort')}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{t(lang, 'terracedRule')}</span>
            <span className="font-semibold text-slate-100">
              ≥{plot.statutory.terraced_units_min_60pct} {t(lang, 'unitsShort')}
            </span>
          </div>
        </div>
      </div>

      {/* 2019 Guiding Appendix Summary Card */}
      <div className="rounded-xl bg-slate-900/65 border border-slate-700/70 p-3 space-y-1.5 text-[11px]">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-xs font-semibold text-white">{t(lang, 'appendixSection')}</span>
          <ConfidenceBadge tier="planning_appendix_2019" lang={lang} />
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">{t(lang, 'prototypeLabel')}</span>
          <span className="font-mono font-semibold text-amber-200">{plot.appendix_2019.prototype}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">{t(lang, 'parkingAccess')}</span>
          <span className="font-medium text-slate-100">
            {lang === 'he' ? plot.appendix_2019.parking_access_he : plot.appendix_2019.parking_access_en}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">{t(lang, 'datumLevel')}</span>
          <span className="font-medium text-slate-100">
            ~{bldg0.datum_00_asl_m.toFixed(1)} {t(lang, 'aslShort')}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-400">{t(lang, 'roofPeak')}</span>
          <span className="font-medium text-slate-100">
            ~{bldg0.roof_peak_asl_m.toFixed(1)} {t(lang, 'aslShort')}
          </span>
        </div>
      </div>
    </div>
  );
}
