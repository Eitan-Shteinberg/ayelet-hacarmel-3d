import { formatHour, type SolarPosition3D } from '../lib/solar';
import { morningTerrainStatus, sunStudyReference } from '../lib/terrainHorizon';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { DeckSunTimeline } from './DeckSunTimeline';

const places = {
  site: 'sunAtPreset', plot: 'sunAtPlot', balcony: 'sunAtBalcony', section: 'sunAtSection',
  street3_eye: 'sunAtStreet3', street5_eye: 'sunAtStreet5',
} as const;

export function TerrainSunControls({ sun, expanded = false }: {
  sun: Pick<SolarPosition3D, 'altitudeDeg' | 'azimuthCompassDeg'>; expanded?: boolean;
}) {
  const lang = useAppStore(s => s.lang);
  const plot=useAppStore(s=>s.selectedPlot),aptId=useAppStore(s=>s.selectedAptId);
  const current = useAppStore(s => s.terrainSunStudy?.reference === sunStudyReference(s) ? s.terrainSunStudy : null);
  const visibility = useAppStore(s => s.visibilityMode), setVisibility = useAppStore(s => s.setVisibilityMode);
  const status = current && morningTerrainStatus(current.profile, sun.altitudeDeg, sun.azimuthCompassDeg);
  return <div className="space-y-1.5 text-[11px] text-slate-300">
    <div role="group" aria-label={t(lang,'airVisibility')} className="flex items-center justify-between gap-2">
      <span>{t(lang, 'airVisibility')}</span>
      <div className="inline-flex gap-1">{(['clear','hazy'] as const).map(mode => <button key={mode} type="button"
        aria-pressed={visibility === mode} onClick={() => setVisibility(mode)}
        className="scene-control">{t(lang,mode === 'clear' ? 'airClear' : 'airHazy')}</button>)}</div>
    </div>
    <p>
      {current && <><strong>{t(lang, places[current.receiver.kind])} {current.receiver.plot && <bdi>{current.receiver.plot}</bdi>}</strong>{' · '}</>}
      {current?.firstHour != null
        ? <>{t(lang, 'terrainFirstSun')} <bdi dir="ltr" className="tabular-nums">≈{formatHour(current.firstHour)}</bdi></>
        : t(lang, 'terrainSunUnknown')}
      {status && <> {t(lang, status === 'behind' ? 'terrainSunBehind' : 'terrainSunAbove')}</>}
    </p>
    {expanded && <p className="text-slate-400">{t(lang, 'terrainSunNote')}</p>}
    {plot&&aptId&&<DeckSunTimeline plot={plot} aptId={aptId}/>}
  </div>;
}
