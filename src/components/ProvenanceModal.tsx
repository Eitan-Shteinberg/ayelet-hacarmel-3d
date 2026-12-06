import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, ShieldCheck, X } from 'lucide-react';
import type { BuildingTruth, ElevationAudit, ElevationErrors, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { PERMIT_INQUIRY_TEMPLATE_HE, t } from '../i18n/translations';
import { ConfidenceBadge } from './ConfidenceBadge';
import { ESRI_WORLD_IMAGERY } from '../lib/geo';
import { CitySkylineEvidence } from './CitySkylineEvidence';

interface ProvenanceModalProps {
  meta: SceneMetadata;
}

const evidenceCard='rounded-xl border border-slate-700 p-3 space-y-2';
function ElevationEvidence({audit,he}:{audit:ElevationAudit;he:boolean}) {
  const {survey_cv:cv,atl08,road_controls:roads,summit}=audit;
  const num=(v:number|null) => v === null ? '—' : v.toLocaleString(he?'he':'en',{maximumFractionDigits:3});
  const row=(label:string, m:ElevationErrors) => <tr key={label}><th scope="row" className="text-start">{label}</th>
    {[m.n,m.mae_m,m.rmse_m,m.median_bias_m,m.p95_abs_m].map((x,i) => <td key={i}><bdi>{num(x)}</bdi></td>)}</tr>;
  const sites = {existing:he?'אתר':'Site',regional:he?'אזור':'Regional',crest:he?'רכס':'Crest'};
  return <details className={evidenceCard}>
    <summary className="cursor-pointer font-semibold">{he?'דיוק הגבהים: מדידת התכנית ולידאר מלוויין':'Elevation checks: plan survey and satellite lidar'}</summary>
    <p>{he ? `בכל אחד מ־${cv.folds} סבבים הושארו מחוץ להתאמה בלוקים בגודל ${cv.block_m} מ׳. כל ${cv.all.n} נקודות המדידה נבדקו פעם אחת; ${cv.supported.n} נכללו בתחום משולשי האימון התקפים.`
      : `Each of ${cv.folds} folds withheld whole ${cv.block_m} m blocks. All ${cv.all.n.toLocaleString()} survey spots were predicted once; ${cv.supported.n.toLocaleString()} were inside supported training triangles.`}</p>
    <p>{he?'כל השגיאות במטרים: מודל פחות מקור. העמודות מציגות שגיאה מוחלטת ממוצעת, שורש ממוצע ריבועי השגיאות, חציון חתום ואחוזון 95 של השגיאה המוחלטת.':
      'Errors in metres: model minus reference. Columns show mean absolute error, root mean square error, signed median bias and the 95th percentile of absolute error.'}</p>
    <div className="overflow-x-auto"><table className="w-full text-center text-[11px]"><thead><tr>
      {[he?'מדגם':'Sample','n','MAE','RMSE',he?'חציון':'Median','P95'].map(x=><th key={x} scope="col">{x}</th>)}
    </tr></thead><tbody>{row(he?'מדידה: כל הנקודות':'Survey: all',cv.all)}{row(he?'מדידה: בתחום התמיכה':'Survey: supported',cv.supported)}
      {(['existing','regional','crest'] as const).map(k=>row(sites[k]+' · ATL08',atl08.surfaces[k].all))}
    </tbody></table></div>
    <p><a href={atl08.doi} target="_blank" rel="noreferrer" className="underline">ICESat-2 ATL08 V007</a>{he
      ? `: ${atl08.bbox_segments} מקטעים מ־2026, מסלולים ${atl08.observed_rgts.join(', ')}. גובה הקרקע ב־EGM2008 חושב בהפחתת גובה הגאואיד של NGA מכל תצפית. הטבלה מסננת אי־ודאות מעל 3 מ׳ ומשווה למשולשי היבשה בלבד.`
      : `: ${atl08.bbox_segments} segments in 2026, tracks ${atl08.observed_rgts.join(', ')}. Each ground height subtracts its own NGA geoid undulation to obtain EGM2008. The table excludes offshore triangles and reported terrain uncertainties above 3 m.`}</p>
    <p>{he?'חציון הפרש לפי גובה צמרת שנמדד בלידאר (מ׳; מספר דגימות בסוגריים). r הוא מתאם פירסון בין גובה הצמרת להפרש. מקף מציין שאין מדגם.':
      'Median bias by lidar canopy height (metres; sample counts in parentheses). Pearson r relates canopy height to signed bias. A dash means no estimate.'}</p>
    <ul>{(['existing','regional','crest'] as const).map(k=>{
      const s=atl08.surfaces[k]; return <li key={k}>{sites[k]}: <bdi dir="ltr">&lt;2 m: {num(s.low_canopy.median_bias_m)} ({s.low_canopy.n}); ≥5 m: {num(s.forest.median_bias_m)} ({s.forest.n}); r={num(s.canopy_pearson.r)} ({s.canopy_pearson.n})</bdi></li>;
    })}</ul>
    <p>{he?'ללא סינון לפי אי־ודאות: מדגם, חציון הפרש ומתאם צמרת.':'Before filtering by uncertainty: sample count, median bias and canopy correlation.'}</p>
    <ul>{(['existing','regional','crest'] as const).map(k=>{
      const s=atl08.surfaces[k].before_uncertainty_screen; return <li key={k}>{sites[k]}: <bdi dir="ltr">n={s.all.n}, {num(s.all.median_bias_m)} m, r={num(s.canopy_pearson.r)} (n={s.canopy_pearson.n})</bdi></li>;
    })}</ul>
    <p>{he?'ברום כרמל':'Rom HaCarmel'} (<bdi>{[summit.lon_lat[1],summit.lon_lat[0]].join(', ')}</bdi>): <bdi>{num(summit.mesh_at_point_m)} m</bdi>{he?' במודל לעומת ':' on the mesh versus '}
      <a className="underline" href={summit.elevation_url} target="_blank" rel="noreferrer"><bdi>{summit.published_asl_m} m</bdi></a>{he?' בגובה הפסגה המפורסם.':' published for the summit.'}</p>
    <p><a className="underline" href={roads.url} target="_blank" rel="noreferrer">{he?'חתכי דרך 4_3':'Road sections 4_3'}</a>{he?' · כל שבע נקודות התכנון, כביש / חתך: מודל פחות תכנית (מ׳).':' · all seven design controls, road / section: mesh minus plan (m).'}</p>
    <p dir="ltr">{roads.rows.map(r=>`${r.cell === '501' ? '5':'3'} / ${r.section}–${r.section}: ${num(r.error_m)}`).join(' · ')}</p>
    <p>{he?'חתכי הדרך הם גבהי תכנון, לא ביקורת שטח עצמאית. לידאר מלוויין במקטעי 100 מ׳ אינו איזון קרקעי: שיפוע, עצים ומועדי צילום משפיעים על ההשוואה. לא התקבל בנצ׳מרק איזון נגיש ממפ״י או GovMap. אין הצדקה להזזה אחידה של המשטח.':
      'The road levels are design inputs, not independent ground checks. ATL08 uses 100 m spaceborne segments, not terrestrial leveling. Slope, canopy and different dates affect the comparison. No public MAPI/GovMap leveling benchmark was obtained. These samples do not justify shifting the entire terrain.'}</p>
  </details>;
}

function BuildingEvidence({audit,he}:{audit:BuildingTruth;he:boolean}) {
  const linked=audit.completed.filter(r=>r.osm_id != null);
  const o=audit.osm;
  return <details className={evidenceCard}>
    <summary className="cursor-pointer font-semibold">{he?'מבנים קיימים: הצלבת קומות ומעטפות':'Existing buildings: floors and footprint checks'}</summary>
    <p><a className="underline" target="_blank" rel="noreferrer" href={audit.source_url}>{he?'מרשם ת״י 5281, טירת כרמל':'Tirat Carmel SI 5281 registry'}</a>{he?
      `: ${audit.row_count} רשומות. רק ${audit.completed.length} בשלב ב נבדקו מול תכסיות; ${linked.length} התאימו לאחר בדיקת זהות, מיקום ושטח.`
      : `: ${audit.row_count} records. Only the ${audit.completed.length} Stage B records were eligible; ${linked.length} matched a mapped footprint after identity, position and area checks.`}</p>
    <p>{he?'קומות שדווחו במרשם כפול':'Registered floor counts ×'} <bdi>{audit.m_per_floor} m</bdi>{he?' הן אומדן, לא מדידת גג. לא הוחל גובה מרשומה כאשר זיהוי המבנה או שטח הקומה לא התאימו.':' estimate height, not roof elevation. Records with unresolved building identity or incompatible floor area do not supply heights.'}</p>
    <ul>{audit.completed.map(r=><li key={r.building_id}>
      <a className="underline" href={r.source_url} target="_blank" rel="noreferrer">{r.street
        ? <bdi>{r.street} {r.number}</bdi> : <>{he?'רשומת מבנה':'Building record'} <bdi>{r.building_id}</bdi></>}</a> · {r.floors} {he?'קומות':'floors'} · {r.osm_id==null
        ? (he?'לא הוחל גובה':'height withheld') : (he?'תכסית תואמת':'matched footprint')}
      {r.osm_id==null && r.parcel_matches_registry===false && (he?' · החלקה סותרת את המרשם':' · parcel conflicts with the registry')}
      {r.osm_id==null && (r.parcel_plausible_footprints??0)>1 && (he?' · יותר ממבנה אפשרי אחד בחלקה':' · multiple plausible footprints in the parcel')}
    </li>)}</ul>
    <p>{he?'שלב א: דוגמאות עם כתובת, לא הוכחה למבנה גמור.':'Stage A filings with recorded addresses, not evidence of finished buildings:'}</p>
    <ul>{audit.addressed_stage_a.map(r=><li key={r.source_url}><a className="underline" href={r.source_url} target="_blank" rel="noreferrer"><bdi>{r.street} {r.number}</bdi></a>
      {' · '}{r.floors} {he?'קומות מדווחות':'reported floors'}</li>)}</ul>
    <p>{he?`בבדיקת OSM: ${o.building_count} מבנים, ${o.height_count} תגי גובה, ${o.levels_count} תגי קומות, ${o.roof_shape_count} תגי צורת גג ו־${o.entrance_tag_count} תגי כניסה.`
      : `OSM snapshot: ${o.building_count.toLocaleString()} buildings, ${o.height_count} height tags, ${o.levels_count} floor counts, ${o.roof_shape_count} roof shapes and ${o.entrance_tag_count} entrance tags.`}{' '}
      <a className="underline" href={audit.plan.url} target="_blank" rel="noreferrer">{he?'הוראות התכנית':'Plan provisions'}</a>{he?' אינן מעידות על דלת או גג בנויים.':' do not verify an as-built door or roof.'}</p>
  </details>;
}

export function ProvenanceModal({ meta }: ProvenanceModalProps) {
  const lang = useAppStore((s) => s.lang);
  const open = useAppStore((s) => s.provenanceOpen);
  const setOpen = useAppStore((s) => s.setProvenanceOpen);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el=dialog.current;
    if (!open || !el) return;
    const opener=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!el.open) el.showModal();
    closeButton.current?.focus({preventScroll:true});
    return () => {
      if (el.open) el.close();
      (opener?.isConnected && opener !== document.body ? opener : document.getElementById('scene-tools-toggle'))?.focus({preventScroll:true});
    };
  }, [open]);

  if (!open) return null;
  const audit = meta.osm_city.top_sightline_blockers_scope;
  const cohorts = audit ? Object.values(audit.cohorts) : [];
  const samples = cohorts.reduce((sum,c) => sum+c.rays,0);
  const cityHits = cohorts.reduce((sum,c) => sum+c.city_first,0);
  const sourceNames: Record<string, string> = lang === 'he'
    ? { gba_lod1_ml:t(lang,'gbaEstimate'), class_prior:'אומדן לפי סוג ושטח', glo30_residual:'אומדן גובה ממודל פני שטח', osm_levels:'מספר קומות מ־OSM', osm_height:'תג גובה מ־OSM', overture_height:'גובה מ־Overture', overture_floors:'קומות מ־Overture' }
    : { gba_lod1_ml:t(lang,'gbaEstimate'), class_prior:'Type/area estimate', glo30_residual:'Terrain-model estimate', osm_levels:'OSM floor-count estimate', osm_height:'OSM height tag', overture_height:'Overture height', overture_floors:'Overture floor-count estimate' };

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
    <dialog ref={dialog} className="source-dialog"
      aria-labelledby="sources-title"
      onCancel={e => {e.preventDefault(); setOpen(false);}}
      onKeyDown={e => {e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }}}
      onClick={e => {if (e.target === e.currentTarget) setOpen(false);}}
    >
      <div
        className="glass-panel rounded-3xl max-w-2xl w-full max-h-[88dvh] flex flex-col shadow-2xl border border-slate-600/50 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-700/70 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0" />
            <h2 id="sources-title" className="text-sm sm:text-base font-bold text-white">{t(lang, 'provTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            ref={closeButton}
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
          <div className="rounded-xl border border-slate-700 p-3 space-y-1">
            <strong>{lang === 'he' ? 'תב״ע לעומת בקשה להיתר' : 'Statutory plan vs. building permit'}</strong>
            <p>{lang === 'he' ? 'התב״ע קובעת זכויות בנייה. לבדיקת כניסות חניה, חזיתות ותכניות דירה יש לעיין בתיק ההיתר ובגרמושקה. המודל אינו אישור היתר.'
              : 'The statutory plan establishes rights. Check the permit file and submitted drawings for garage access, façades and apartment layouts. The model is not a permit.'}</p>
            <a className="text-sky-400 underline" href="https://www.mordotcarmel.org/iturbakashot/" target="_blank" rel="noreferrer">
              {lang === 'he' ? 'איתור בקשות להיתר' : 'Search permit applications'}</a>{' · '}
            <a className="text-sky-400 underline" href="https://www.mordotcarmel.org/" target="_blank" rel="noreferrer">
              {lang === 'he' ? 'הוועדה המקומית מורדות הכרמל' : 'Mordot HaCarmel committee portal'}</a>
          </div>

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
                          {entry.certificate_date ? (lang === 'he' ? 'עדכון פרויקט:' : 'Project updated:') : (lang === 'he' ? 'עודכן:' : 'Updated:')} {entry.updated}
                          {entry.certificate_date && <><br/>{lang === 'he' ? 'תעודה:' : 'Certificate:'} {entry.certificate_date}</>}
                          {entry.building_updated && <><br/>{lang === 'he' ? 'עדכון מבנה:' : 'Building record:'} {entry.building_updated}</>}
                          {entry.designation_updated && <><br/>{lang === 'he' ? 'עדכון ייעוד:' : 'Designation record:'} {entry.designation_updated}</>}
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
            {meta.terrain.elevation_audit && <ElevationEvidence audit={meta.terrain.elevation_audit} he={lang==='he'}/>}
            {meta.osm_city.building_truth && <BuildingEvidence audit={meta.osm_city.building_truth} he={lang==='he'}/>}
            <CitySkylineEvidence city={meta.osm_city} he={lang==='he'}/>
            {(!meta.terrain.elevation_audit || !meta.osm_city.building_truth) && <p role="status">{lang==='he'
              ? 'נתוני המקור שנטענו אינם כוללים את כל הבדיקות העדכניות.' : 'The loaded metadata does not include all current evidence checks.'}</p>}
            {audit && meta.osm_city.top_sightline_blockers && <details className="rounded-xl bg-slate-900/70 border border-slate-800 p-3">
              <summary className="cursor-pointer font-semibold">{lang === 'he' ? 'מבני העיר שמסתירים את המים בתדירות הגבוהה ביותר במודל' : 'City buildings most often obscuring nearshore water'}</summary>
              <p className="my-2">{lang === 'he'
                ? `ב־${cityHits} מתוך ${samples} דגימות, מבנה עיר היה החסימה הראשונה במודל. הבדיקה כוללת תבליט ומסות בינוי, ללא עצים, פרטי חזית או מזג אוויר. כל תרחיש נספר בנפרד, ולא מדובר במספר דירות אמיתיות שונות.`
                : `A city building was the first modeled obstruction on ${cityHits.toLocaleString('en')} of ${samples.toLocaleString('en')} samples. The audit includes terrain and building massing, not trees, façade details or weather. Slots are counted per scenario, not as distinct real homes.`}</p>
              <ul className="space-y-1">{meta.osm_city.top_sightline_blockers.map(b => <li key={b.osm_id}>
                {b.osm_url ? <a href={b.osm_url} target="_blank" rel="noreferrer" className="text-sky-400 underline"><bdi>OSM {b.osm_id}</bdi></a> : <bdi>{b.osm_id}</bdi>}
                {' · '}<bdi>{b.height_m} m</bdi>{' · '}{b.height_source === 'xplan_statutory_max' ? t(lang,'statutoryCeiling') :
                  b.height_source === 'si5281_floors' ? (lang === 'he'?'אומדן מקומות ת״י 5281':'SI 5281 floor-count estimate') : sourceNames[b.height_source] ?? b.height_source}{' · '}
                <bdi>{b.blocked_rays}</bdi> {lang === 'he' ? 'קרניים' : 'rays'} / <bdi>{b.affected_apartments}</bdi> {lang === 'he' ? 'דירות לפי תרחיש' : 'scenario slots'}
              </li>)}</ul>
            </details>}
            <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 space-y-1.5">
              <span className="font-semibold text-white">{lang === 'he' ? 'רכס הכרמל ממזרח לאתר' : 'Carmel crest east of the site'}</span>
              <p>{lang === 'he'
                ? `המשטח הקרוב מסתיים 1.99 ק״מ ממזרח לראשית המודל ומגיע ל־${meta.terrain.carmel_peak_m.toFixed(1)} מ׳ מעל פני הים. ההרחבה ממשיכה את המשטח, ללא הגבהה מלאכותית.`
                : `The near-region mesh ends 1.99 km east of the model origin and peaks at ${meta.terrain.carmel_peak_m.toFixed(1)} m ASL. The extension adds terrain beyond it; it does not raise the existing hillside.`}</p>
              <p>{lang === 'he'
                ? `הגובה המרבי בשטח הממודל הוא ${meta.terrain.carmel_crest.peak_m.toFixed(1)} מ׳ בגבול המזרחי. נקודת שיא פנימית מגיעה ל־${meta.terrain.carmel_crest.interior_high_point.m.toFixed(1)} מ׳. הגבהים מבוססים על דגימות Copernicus GLO-30 במרווח 30 מ׳ ובקנה מידה אנכי 1:1, ביחס ל־EGM2008. זהו מודל פני שטח הכולל גם צמחייה ומבנים, ולא מדידת קרקע או מדידת פסגה. המודל אינו מתאר את השטח שמעבר לגבולותיו.`
                : `The modeled maximum is ${meta.terrain.carmel_crest.peak_m.toFixed(1)} m at the eastern edge; an interior high point reaches ${meta.terrain.carmel_crest.interior_high_point.m.toFixed(1)} m. Heights use 30 m Copernicus GLO-30 samples (EGM2008), at 1:1 vertical scale. The surface includes canopy and buildings: it is not a bare-earth or summit survey. Terrain beyond the tiles is unknown.`}</p>
              <a href="https://registry.opendata.aws/copernicus-dem/" target="_blank" rel="noreferrer" className="text-sky-400 underline">
                Copernicus GLO-30 · N32 E034 / E035</a>
              <p lang="en" dir="ltr" className="text-[10px] text-slate-400">{meta.terrain.carmel_crest.attribution}</p>
            </div>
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
                          {b.height_source === 'xplan_statutory_max' ? t(lang,'statutoryCeiling') :
                            b.height_source === 'si5281_floors' ? (lang==='he'?'קומות ת״י 5281 × 3.1 מ׳':'SI 5281 floors × 3.1 m') :
                            b.height_source === 'gba_lod1_ml' ? <>{t(lang,'gbaEstimate')} · <bdi>{b.gba_id}</bdi> · <bdi>var={b.gba_var}</bdi></> :
                            b.height_source === 'osm_height' ? (lang === 'he' ? '(תג גובה)' : '(height tag)') : (lang === 'he' ? '(אומדן)' : '(estimate)')}
                          {b.plan_rights&&<> · <a className="underline" href={`${b.plan_rights.pdf_url}#page=${b.plan_rights.page}`} target="_blank" rel="noreferrer">
                            <bdi>{b.plan_rights.plan}</bdi> · {lang==='he'?'תא':'cell'} {b.plan_rights.cell} · {lang==='he'?'עמ׳':'p.'} {b.plan_rights.page}</a></>}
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
    </dialog>
  );
}
