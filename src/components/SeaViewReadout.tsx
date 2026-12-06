import { t } from '../i18n/translations';
import type { Language, SightlineResult } from '../types';

export function SeaViewReadout({ result, lang, frame = null }: { result: SightlineResult; lang: Language; frame?: number | null }) {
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
      aria-label={`${t(lang,'seaGaps')}: ${result.rays.slice().reverse().map(r => t(lang,r.clear ? 'rayClear' : 'rayBlocked')).join(', ')}`}>
      {result.rays.map((_, j) => {
        const i = result.rays.length - 1 - j, ray = result.rays[i];
        return <i key={i} aria-hidden="true" data-clear={ray.clear} data-in-frame={frame === null || !!(frame & (1 << i))}/>;
      })}
    </span>
    {frame !== null && subset.length !== result.totalRays &&
      <small>{subset.length ? <><bdi>{subset.filter(r => r.clear).length}/{subset.length}</bdi> {t(lang,'seaFrame')}</> : t(lang,'seaOutside')}</small>}
    {caveats.length > 0 && <small className="sea-caveat">{caveats.join(' · ')}</small>}
  </span>;
}
