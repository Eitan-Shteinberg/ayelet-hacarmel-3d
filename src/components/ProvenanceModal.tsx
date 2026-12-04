import { useState } from 'react';
import { Check, Copy, ExternalLink, ShieldCheck, X } from 'lucide-react';
import type { SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { PERMIT_INQUIRY_TEMPLATE_HE, t } from '../i18n/translations';
import { ConfidenceBadge } from './ConfidenceBadge';
import { ESRI_WORLD_IMAGERY } from '../lib/geo';

interface ProvenanceModalProps {
  meta: SceneMetadata;
}

export function ProvenanceModal({ meta }: ProvenanceModalProps) {
  const lang = useAppStore((s) => s.lang);
  const open = useAppStore((s) => s.provenanceOpen);
  const setOpen = useAppStore((s) => s.setProvenanceOpen);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(PERMIT_INQUIRY_TEMPLATE_HE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored on restricted clipboard
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(lang, 'provTitle')}
        className="glass-panel rounded-3xl max-w-2xl w-full max-h-[88dvh] flex flex-col shadow-2xl border border-slate-600/50 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-700/70 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-white">{t(lang, 'provTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-xl text-slate-300 hover:bg-slate-800 cursor-pointer"
            aria-label={t(lang, 'closeBtn')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto custom-scroll space-y-5 text-xs text-slate-200">
          <p className="leading-relaxed bg-slate-900/75 border border-slate-700/70 rounded-xl p-3 text-slate-300">
            {t(lang, 'provDisclaimer')}
          </p>

          {/* Verified Live Permit & SI 5281 Registry Tracker (Dec 2026) */}
          {meta.permit_registry && meta.permit_registry.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-bold text-white text-xs">{t(lang, 'provPermitsHeading')}</h3>
              <div className="space-y-2">
                {meta.permit_registry.map((entry) => {
                  const base = entry.base_units;
                  const delta = base != null && entry.reported_units != null ? entry.reported_units - base : 0;
                  const deltaPct = delta > 0 && base
                    ? Math.round((delta / base) * 100)
                    : 0;
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-white">
                          {lang === 'he' ? entry.project_he : entry.project_en}
                        </span>
                        <ConfidenceBadge tier={entry.confidence} lang={lang} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
                        <span>{lang === 'he' ? entry.developer_he : entry.developer_en}</span>
                        {base == null && entry.reported_units != null && (
                          <span className="font-mono text-sky-300">
                            {entry.reported_units} {lang === 'he' ? 'יח״ד במצטבר' : 'units in aggregate'}
                          </span>
                        )}
                        {base != null && base > 0 && (
                          <span dir="ltr" className="inline-block font-mono text-sky-300">
                            {entry.base_units}
                            {entry.reported_units !== null
                              ? ` → ${entry.reported_units}`
                              : ` (~${entry.projected_sheves_units})`}
                            {delta > 0 && (
                              <span className="text-amber-300 ml-1">
                                (+{delta} / +{deltaPct}%)
                              </span>
                            )}
                          </span>
                        )}
                        <span className="text-emerald-300">
                          {lang === 'he'
                            ? entry.floors_above_ground
                            : entry.floors_above_ground_en}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-snug">
                        {lang === 'he' ? entry.status_he : entry.status_en}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span>
                          {lang === 'he' ? 'עודכן:' : 'Updated:'} {entry.updated}
                        </span>
                        <a
                          href={entry.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          <span>{lang === 'he' ? 'מקור ממשלתי' : 'Official Source'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Geodetic & Georeferencing Accuracy Metrics */}
          <div className="space-y-2">
            <h3 className="font-bold text-white text-xs">{t(lang, 'provMetricsHeading')}</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-2.5">
                <div className="text-[10px] text-slate-400">CRS / Origin</div>
                <div className="font-mono font-bold text-sky-300 mt-0.5">EPSG:2039</div>
                <div className="text-[10px] text-slate-400">198193 / 739794</div>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-2.5">
                <div className="text-[10px] text-slate-400">Survey Spots</div>
                <div className="font-mono font-bold text-emerald-300 mt-0.5">
                  {meta.georeferencing.clean_survey_spot_count.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-400">ILUM Datum</div>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-2.5">
                <div className="text-[10px] text-slate-400">Sheet Georef RMS</div>
                <div className="font-mono font-bold text-emerald-300 mt-0.5">
                  {(meta.georeferencing.sheet_1.rms_e_m * 100).toFixed(1)} cm
                </div>
                <div className="text-[10px] text-slate-400">1:1250 ITM ticks</div>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-2.5">
                <div className="text-[10px] text-slate-400">Vertical Scale</div>
                <div className="font-mono font-bold text-sky-300 mt-0.5">1:1 True</div>
                <div className="text-[10px] text-slate-400">0% exaggeration</div>
              </div>
            </div>
          </div>

          {/* Per-Layer Provenance Table */}
          <div className="space-y-2">
            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 space-y-1.5">
              <span className="font-semibold text-white">{t(lang, 'satelliteToggle')}</span>
              <p className="text-slate-300 leading-snug">{t(lang, 'aerialSource')}</p>
              <a href={ESRI_WORLD_IMAGERY} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline">
                © Esri World Imagery · Vantor <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            {meta.provenance.map((row, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {lang === 'he' ? row.layer_he : row.layer_en}
                  </span>
                  <ConfidenceBadge tier={row.confidence} lang={lang} />
                </div>
                <p className="text-slate-300 leading-snug">
                  {lang === 'he' ? row.notes_he : row.notes_en}
                </p>
                {row.url === meta.osm_city.overture.attribution_url && (
                  <details className="text-xs text-slate-300">
                    <summary className="cursor-pointer">{lang === 'he' ? 'מקור הגובה למבנים של 35 מ׳ ומעלה' : 'Height evidence for buildings 35 m and taller'}</summary>
                    <ul className="mt-1 space-y-1">
                      {meta.osm_city.tall_height_audit_at_least_35m.map(b => (
                        <li key={b.osm_id}>
                          {b.osm_url ? <a href={b.osm_url} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline">
                            OSM {b.osm_id}
                          </a> : String(b.osm_id)}: <bdi>{b.height_m} m</bdi>{' '}
                          {b.height_source === 'osm_height' ? (lang === 'he' ? '(תג גובה)' : '(height tag)') : (lang === 'he' ? '(אומדן)' : '(estimate)')}
                          {b.osm_tags?.['building:levels'] && b.floor_estimate_m_not_a_measurement !== undefined && (
                            <> · <bdi>{b.osm_tags['building:levels']} × 3.1 m = {b.floor_estimate_m_not_a_measurement} m</bdi> {lang === 'he' ? 'לפי מספר קומות, לא מדידה' : 'from floor count, not a measurement'}</>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <a
                  href={row.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                >
                  <span>{row.source}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                {row.license_url && (
                  <a href={row.license_url} target="_blank" rel="noreferrer" className="block text-[11px] text-sky-400 hover:underline">
                    CC BY 4.0
                  </a>
                )}
              </div>
            ))}
          </div>

          {/* Copyable Permit Inquiry Template */}
          <div className="rounded-xl bg-slate-900/80 border border-slate-700/70 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-white text-xs">{t(lang, 'provTemplateHeading')}</h3>
              <button
                type="button"
                onClick={handleCopy}
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? t(lang, 'copied') : t(lang, 'copyTemplate')}</span>
              </button>
            </div>
            <p dir="rtl" className="text-[11px] text-slate-300 bg-slate-950/70 rounded-lg p-2.5 leading-relaxed">
              {PERMIT_INQUIRY_TEMPLATE_HE}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
