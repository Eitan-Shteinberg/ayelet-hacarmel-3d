import { ArrowDown, ArrowUp, Mountain, Waves, X } from 'lucide-react';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';

interface BalconyHudProps {
  p1961: Project1961Data;
}

export function BalconyHud({ p1961 }: BalconyHudProps) {
  const lang = useAppStore((s) => s.lang);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sightline = useAppStore((s) => s.sightline);
  const selectApt = useAppStore((s) => s.selectApt);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);

  if (cameraPreset !== 'balcony_west' && cameraPreset !== 'balcony_east') {
    return null;
  }

  const plot = p1961.plots.find((p) => p.plot === selectedPlot) ?? p1961.plots[3];
  const apt = plot.apartments.find((a) => a.id === selectedAptId) ?? plot.apartments[plot.apartments.length - 1];
  if (!apt) return null;

  // Same building + wing apartments sorted by floor for smooth Floor Up / Floor Down stepping!
  const sameStack = plot.apartments
    .filter((a) => a.building === apt.building && a.wing === apt.wing)
    .sort((a, b) => a.floor - b.floor);
  const idx = sameStack.findIndex((a) => a.id === apt.id);
  const lowerApt = idx > 0 ? sameStack[idx - 1] : null;
  const upperApt = idx >= 0 && idx < sameStack.length - 1 ? sameStack[idx + 1] : null;

  const lookingWest = cameraPreset === 'balcony_west';

  return (
    <div className="fixed top-16 sm:top-20 inset-x-0 z-30 pointer-events-none px-3 flex justify-center">
      <div className="glass-panel pointer-events-auto rounded-2xl px-3 py-2 shadow-2xl border border-sky-400/45 flex flex-wrap items-center justify-center gap-2 max-w-[96vw]">
        <div className="flex items-center gap-2 pe-1">
          <span className="text-xs font-bold text-white">
            {lang === 'he' ? apt.label_he : apt.label_en}
          </span>
          <span className="text-[11px] font-mono text-sky-300 bg-sky-950/90 px-2 py-0.5 rounded-full border border-sky-500/40">
            {apt.eye_height_asl_m.toFixed(1)}m ASL
          </span>
          {sightline && sightline.aptId === apt.id && lookingWest && (
            <span
              title={`${t(lang, 'sightDistNote')} (~${sightline.coastDistanceKm.toFixed(1)} km)`}
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                sightline.verdict === 'clear'
                  ? 'bg-sky-500/25 text-sky-200'
                  : sightline.verdict === 'partial'
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'bg-slate-700 text-slate-200'
              }`}
            >
              {sightline.clearRays}/{sightline.totalRays} {t(lang, 'sightRaysFmt')}
            </span>
          )}
          {lookingWest && sightline?.aptId !== apt.id && <span className="text-[10px]">{t(lang, 'sightUnavailable')}</span>}
        </div>

        {/* Floor Up / Floor Down Stepper */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!upperApt}
            onClick={() => upperApt && selectApt(upperApt.id, true)}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
            title={t(lang, 'floorUp')}
          >
            <ArrowUp className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline">{t(lang, 'floorUp')}</span>
          </button>
          <button
            type="button"
            disabled={!lowerApt}
            onClick={() => lowerApt && selectApt(lowerApt.id, true)}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
            title={t(lang, 'floorDown')}
          >
            <ArrowDown className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline">{t(lang, 'floorDown')}</span>
          </button>
        </div>

        {/* Aspect Flip: West Sea vs East Carmel */}
        <button
          type="button"
          onClick={() => setCameraPreset(lookingWest ? 'balcony_east' : 'balcony_west')}
          className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
        >
          {lookingWest ? (
            <>
              <Mountain className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t(lang, 'lookEastCarmel')}</span>
            </>
          ) : (
            <>
              <Waves className="w-3.5 h-3.5 text-sky-300" />
              <span>{t(lang, 'stepOntoBalconyWest')}</span>
            </>
          )}
        </button>

        {/* Exit Balcony POV */}
        <button
          type="button"
          onClick={() => setCameraPreset('west_uphill')}
          className="px-2 py-1 rounded-lg bg-slate-700/80 hover:bg-slate-600 text-slate-100 text-xs font-semibold flex items-center gap-1 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>{t(lang, 'exitBalcony')}</span>
        </button>
      </div>
    </div>
  );
}
