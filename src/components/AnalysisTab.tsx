import { Scissors, Sun } from 'lucide-react';
import type { SceneMetadata, SeasonId, SectionProfile } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { solarAngles, formatHour, MIN_SOLAR_HOUR, MAX_SOLAR_HOUR } from '../lib/solar';
import { TerrainSunControls } from './TerrainSunControls';

interface AnalysisTabProps {
  meta: Pick<SceneMetadata, 'sections'>;
}

function SectionProfileChart({ section, lang }: { section: SectionProfile; lang: 'he' | 'en' }) {
  const W = 290;
  const H = 128;
  const padL = 28;
  const padR = 8;
  const padT = 12;
  const padB = 22;

  const xs = section.samples.map((s) => s[0]);
  const zsAll = section.samples.flatMap((s) => [s[1], s[2]]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.floor(Math.min(...zsAll) / 10) * 10 - 5;
  const maxZ = Math.ceil(Math.max(...zsAll) / 10) * 10 + 10;

  const mapX = (x: number) => padL + ((x - minX) / (maxX - minX)) * (W - padL - padR);
  const mapY = (z: number) => H - padB - ((z - minZ) / (maxZ - minZ)) * (H - padT - padB);

  const propPath = section.samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'}${mapX(s[0]).toFixed(1)},${mapY(s[1]).toFixed(1)}`)
    .join(' ');
  const existPath = section.samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'}${mapX(s[0]).toFixed(1)},${mapY(s[2]).toFixed(1)}`)
    .join(' ');
  const fillPath = `${propPath} L${mapX(maxX).toFixed(1)},${(H - padB).toFixed(1)} L${mapX(minX).toFixed(1)},${(H - padB).toFixed(1)} Z`;

  const yTicks = [minZ + 5, Math.round((minZ + maxZ) / 2), maxZ - 5];

  return (
    <div className="rounded-xl bg-slate-950/90 border border-slate-700/80 p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={section.label_en}>
        {/* Horizontal elevation gridlines */}
        {yTicks.map((zt) => (
          <g key={zt}>
            <line
              x1={padL}
              y1={mapY(zt)}
              x2={W - padR}
              y2={mapY(zt)}
              stroke="#334155"
              strokeWidth="0.6"
              strokeDasharray="2 2"
            />
            <text x={padL - 4} y={mapY(zt) + 3} fontSize="7.5" fill="#94a3b8" textAnchor="end">
              {zt}m
            </text>
          </g>
        ))}

        {/* Proposed terrain fill & curves */}
        <path d={fillPath} fill="rgba(56, 189, 248, 0.14)" />
        <path d={existPath} fill="none" stroke="#f59e0b" strokeWidth="1.2" strokeDasharray="3 2" />
        <path d={propPath} fill="none" stroke="#38bdf8" strokeWidth="1.8" />

        {/* Plot markers */}
        {section.markers.map((m) => {
          const cx = mapX(m.x);
          const cy = mapY(m.z);
          const col =
            m.group === 'lottery_1961'
              ? '#38bdf8'
              : m.group === 'lottery_1960'
                ? '#f59e0b'
                : '#2dd4bf';
          return (
            <g key={m.plot}>
              <line x1={cx} y1={padT} x2={cx} y2={H - padB} stroke={col} strokeWidth="0.7" strokeOpacity="0.45" />
              <circle cx={cx} cy={cy} r="3" fill={col} stroke="#0f172a" strokeWidth="1" />
              <text x={cx} y={Math.max(padT + 7, cy - 6)} fontSize="8" fontWeight="bold" fill={col} textAnchor="middle">
                {m.plot}
              </text>
            </g>
          );
        })}

        {/* West -> East labels */}
        <text x={padL + 2} y={H - 6} fontSize="8" fill="#cbd5e1" textAnchor="start">
          {lang === 'he' ? '← מערב (לים)' : '← West (Sea)'}
        </text>
        <text x={W - padR - 2} y={H - 6} fontSize="8" fill="#cbd5e1" textAnchor="end">
          {lang === 'he' ? 'מזרח (הכרמל) →' : 'East (Carmel) →'}
        </text>
      </svg>

      <div className="flex items-center justify-center gap-4 text-[10px] text-slate-300 mt-1">
        <span className="flex items-center gap-1">
          <span className="w-3 h-0.5 bg-sky-400 inline-block" />
          {t(lang, 'sectionProposedLine')}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-0.5 border-t border-dashed border-amber-400 inline-block" />
          {t(lang, 'sectionExistingLine')}
        </span>
      </div>
    </div>
  );
}

export function AnalysisTab({ meta }: AnalysisTabProps) {
  const lang = useAppStore((s) => s.lang);
  const season = useAppStore((s) => s.season);
  const sunHour = useAppStore((s) => s.sunHour);
  const setSeason = useAppStore((s) => s.setSeason);
  const setSunHour = useAppStore((s) => s.setSunHour);
  const sectionEnabled = useAppStore((s) => s.sectionEnabled);
  const sectionId = useAppStore((s) => s.sectionId);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const setSectionEnabled = useAppStore((s) => s.setSectionEnabled);
  const selectSection = useAppStore((s) => s.selectSection);
  const setSectionZ = useAppStore((s) => s.setSectionZ);

  const solar = solarAngles(season, sunHour);
  const activeSection = meta.sections.find((s) => s.id === sectionId) ?? meta.sections[0];

  const seasons: { id: SeasonId; key: 'seasonSummer' | 'seasonEquinox' | 'seasonWinter' }[] = [
    { id: 'summer', key: 'seasonSummer' },
    { id: 'equinox', key: 'seasonEquinox' },
    { id: 'winter', key: 'seasonWinter' },
  ];

  return (
    <div className="space-y-5">
      {/* Sun & Shadow Study */}
      <div className="rounded-xl bg-slate-900/75 border border-slate-700/75 p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Sun className="w-4 h-4 text-amber-400" />
            <span>{t(lang, 'sunHeading')}</span>
          </span>
          <bdi dir="ltr" className="text-xs font-mono font-bold text-amber-300">{formatHour(sunHour)}</bdi>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {seasons.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSeason(s.id)}
              className={`py-1.5 px-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                season === s.id
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t(lang, s.key)}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          <input
            type="range"
            min={MIN_SOLAR_HOUR}
            max={MAX_SOLAR_HOUR}
            step={1/60}
            dir="ltr"
            value={sunHour}
            onChange={(e) => setSunHour(Number(e.target.value))}
            aria-label={t(lang, 'timeOfDay')}
            className="w-full accent-amber-400 cursor-pointer"
          />
          <div dir="ltr" className="flex justify-between text-[10px] text-slate-400 font-mono">
            <span>{formatHour(MIN_SOLAR_HOUR)}</span>
            <span>{formatHour(MAX_SOLAR_HOUR)}</span>
          </div>
        </div>

        <div className="flex justify-between text-[11px] text-slate-300 bg-slate-950/70 rounded-lg px-2.5 py-1.5">
          <span>{t(lang, 'sunAltAz')}</span>
          <bdi dir="ltr" className="font-mono text-amber-200">
            {solar.altitudeDeg.toFixed(1)}° / {solar.azimuthCompassDeg.toFixed(1)}°
          </bdi>
        </div>
        <TerrainSunControls sun={solar} expanded />
      </div>

      {/* Hillside Section Slicer */}
      <div className="rounded-xl bg-slate-900/75 border border-slate-700/75 p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Scissors className="w-4 h-4 text-sky-400" />
            <span>{t(lang, 'sectionHeading')}</span>
          </span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={sectionEnabled}
              onChange={(e) => setSectionEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer"
            />
          </label>
        </div>

        <div className="space-y-1">
          {meta.sections.map((sec) => {
            const active = sectionEnabled && sectionId === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => selectSection(sec.id, sec.z_3js)}
                className={`w-full text-start px-2.5 py-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                    : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {lang === 'he' ? sec.label_he : sec.label_en}
              </button>
            );
          })}
        </div>

        {sectionEnabled && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-300">
              <span>{t(lang, 'sectionSlicePos')}</span>
              <span className="font-mono text-sky-300">N {Math.round(-sectionZ)}m</span>
            </div>
            <input
              type="range"
              min={-220}
              max={370}
              step={4}
              value={sectionZ}
              onChange={(e) => setSectionZ(Number(e.target.value))}
              className="w-full accent-sky-400 cursor-pointer"
            />
          </div>
        )}

        {activeSection && (!sectionEnabled || Math.abs(sectionZ - activeSection.z_3js) < 0.01)
          ? <SectionProfileChart section={activeSection} lang={lang} />
          : <p className="text-xs text-slate-400">{lang === 'he' ? 'חתך חופשי. בחרו חתך מסומן להצגת פרופיל הגובה שלו.' : 'Custom cut. Select a marked section to see its elevation profile.'}</p>}
      </div>
    </div>
  );
}
