import { t } from '../i18n/translations';
import type { Language, SightlineResult } from '../types';
import { usePlanningRecords } from '../lib/approvedNearby';
import { useAppStore } from '../store/useAppStore';
import { FutureSightlineToggle } from './FutureSightlineToggle';

export function SeaViewReadout({ result, lang, frame = null }: { result: SightlineResult; lang: Language; frame?: number | null }) {
  const he = lang === 'he', enabled = useAppStore(s => s.futureSightlineRisk);
  const error = usePlanningRecords(s => enabled && s.error);
  const cells = usePlanningRecords(s => enabled ? s.data?.statutory : undefined);
  const risk = enabled ? result.futureRisk : null;
  const subset = result.rays.filter((_, i) => frame !== null && (frame & (1 << i)));
  const atlas = result.rays.some(ray => ray.heightSource === 'gba_lod1_ml');
  const statutory = result.rays.some(ray => ray.heightSource === 'xplan_statutory_max');
  const estimated = result.rays.some(ray => ray.estimatedHeight && ray.heightSource !== 'gba_lod1_ml' && ray.heightSource !== 'xplan_statutory_max');
  const floorCount = result.rays.some(r => r.heightSource === 'osm_levels' || r.heightSource === 'overture_floors');
  const unknown = result.rays.some(r => r.blockerKind === 'city' && !r.heightSource);
  const caveats = [statutory && t(lang,'statutoryCeiling'), atlas && t(lang,'gbaEstimate'), estimated && t(lang,'seaEstimate'), floorCount && t(lang,'seaStoreys'), unknown && t(lang,'seaUnknownHeight'),
    result.treesInClearRays > 0 && t(lang,'seaTrees'), !result.treesChecked && t(lang,'seaTreesUnchecked')].filter(Boolean);
  return <span className="sea-readout" title={`${t(lang,'sightDistNote')} (~${result.coastDistanceKm.toFixed(1)} km)`}>
    <span><bdi>{result.clearRays}/{result.totalRays}</bdi> {t(lang,'seaSector')}</span>
    <span className="sea-bars" dir="ltr" role="img"
      aria-label={`${t(lang,'seaGaps')}: ${result.rays.map((r,i) => risk?.plansByRay[i]?.length
        ? (he?'פתוח כיום, חוצה תכנית עתידית':'clear now, crosses a future plan')
        : t(lang,r.clear ? 'rayClear' : 'rayBlocked')).reverse().join(', ')}`}>
      {result.rays.map((_, j) => {
        const i = result.rays.length - 1 - j, ray = result.rays[i];
        return <i key={i} aria-hidden="true" data-clear={ray.clear} data-future={!!risk?.plansByRay[i]?.length}
          data-in-frame={frame === null || !!(frame & (1 << i))}/>;
      })}
    </span>
    {frame !== null && subset.length !== result.totalRays &&
      <small>{subset.length ? <><bdi>{subset.filter(r => r.clear).length}/{subset.length}</bdi> {t(lang,'seaFrame')}</> : t(lang,'seaOutside')}</small>}
    {caveats.length > 0 && <small className="sea-caveat">{caveats.join(' · ')}</small>}
    <small><FutureSightlineToggle lang={lang}/></small>
    {enabled && <small className="max-w-64" aria-live="polite">{risk ? <>
      <bdi>{risk.crossingClearRays}/{result.totalRays}</bdi>{' '}
      {he ? 'קווים פתוחים כיום חוצים דפנות של תאים מאושרים; זו אינה תחזית בנייה.' : 'rays are clear now and cross approved plan-cell sides; not a construction forecast.'}
      {risk.plans.length > 0 && <> {he ? 'תכניות' : 'Plans'}: {risk.plans.map((id,i) => <span key={id}>
        {i > 0 && '; '}{cells?.find(cell => cell.plan === id)?.name[lang]} <bdi dir="ltr">{id}</bdi></span>)}</>}
    </> : error
      ? (he ? 'בדיקת הסיכון אינה זמינה. מדידת המבט הנוכחי לא השתנתה.' : 'Future plan check unavailable. Current sea view unchanged.')
      : (he ? 'ממתינים לנתוני התכניות. מדידת המבט הנוכחי לא השתנתה.' : 'Future plan check pending. Current sea view unchanged.')}</small>}
  </span>;
}
