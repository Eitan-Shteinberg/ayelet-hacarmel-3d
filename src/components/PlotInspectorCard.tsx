import { Fragment, useEffect, useMemo, useRef, type RefObject } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Eye, Sunset, X } from 'lucide-react';
import { SeaViewReadout } from './SeaViewReadout';
import { BalconyComparison } from './BalconyComparison';
import type { Plot1961, Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { balconyCopy } from '../i18n/balcony';
import { balconyEntrySlot } from '../lib/balcony';
import { ConfidenceBadge } from './ConfidenceBadge';
import { nearbyViewAllowed } from '../lib/nearby';
import { deckGroup,seaClass,useDeckStudy } from '../lib/apartmentViews';
import { DeckSunTimeline } from './DeckSunTimeline';
import {DeckWaterStudy,FloorUpStudy} from './DeckWaterStudy';
import {StreetCut} from './StreetCut';
import {sevenOpen,slotIdentity,scenarioName} from '../lib/deckReading';
import {inspectionHeight,useExploration} from '../store/exploration';
import './balconyExplorer.css';

interface PlotInspectorCardProps {
  p1961: Project1961Data;
  p1960: Project1961Data;
  isMobile: boolean;
}

export function PlotInspectorCard({ p1961, p1960, isMobile }: PlotInspectorCardProps) {
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const returnTo = useRef<{ plot: string; sunset: boolean } | null>(null);
  const plots = useMemo(() => [...p1961.plots, ...p1960.plots], [p1961, p1960]);
  const balcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';
  const fromBalcony = useRef(false);
  useEffect(() => { fromBalcony.current = balcony; }, [balcony]);
  if (!selectedPlot || chooserOpen || balcony) return null;

  const plot1960 = p1960.plots.find((p) => p.plot === selectedPlot);
  const plot = plot1960 ?? p1961.plots.find((p) => p.plot === selectedPlot);
  if (!plot || !plot.buildings.length) return null;
  return <Inspector plots={plots} plot={plot} projectData={plot1960 ? p1960 : p1961}
    fromBalcony={fromBalcony.current}
    is1960={Boolean(plot1960)} isMobile={isMobile} returnTo={returnTo} />;
}

function Inspector({ plots, plot, projectData, is1960, isMobile, returnTo, fromBalcony }: {
  plots: Plot1961[]; plot: Plot1961; projectData: Project1961Data; is1960: boolean; isMobile: boolean; fromBalcony: boolean;
  returnTo: RefObject<{ plot: string; sunset: boolean } | null>;
}) {
  const lang = useAppStore((s) => s.lang);
  const detour=useExploration(s=>s.inspecting);
  const copy = balconyCopy[lang];
  const selectedBuildingCode = useAppStore((s) => s.selectedBuildingCode);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sightline = useAppStore((s) => s.sightline);
  const proposed = useAppStore(s => s.terrainMode === 'proposed');
  const setTerrainMode = useAppStore(s => s.setTerrainMode);
  const planMode = useAppStore((s) => s.planMode);
  const {index}=useDeckStudy(),views=deckGroup(index,projectData.lottery_id,planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);
  const selectPlot = useAppStore((s) => s.selectPlot);
  const scope=useAppStore(s=>s.activeProject), snap=useAppStore(s=>s.sheetSnap);
  const inScope=scope==='both'?plots:projectData.plots;
  const position=inScope.findIndex(p=>p.plot===plot.plot);
  const peek=isMobile&&snap==='peek';
  const selectBuildingCode = useAppStore((s) => s.selectBuildingCode);
  const selectApt = useAppStore((s) => s.selectApt);
  const setHoveredApt = useAppStore((s) => s.setHoveredApt);
  const setLightingMood = useAppStore((s) => s.setLightingMood);
  const setProvenanceOpen = useAppStore((s) => s.setProvenanceOpen);
  const openNearby = useAppStore(s => s.openNearby);
  const nearbyAllowed = useAppStore(nearbyViewAllowed);
  const entryRef = useRef<HTMLButtonElement>(null);
  const floorGrid=useRef<HTMLDivElement>(null);
  const sunsetRef = useRef<HTMLButtonElement>(null);
  const restoreFallback = useRef(fromBalcony);
  useEffect(() => {
    if (returnTo.current?.plot === plot.plot) {
      (returnTo.current.sunset ? sunsetRef : entryRef).current?.focus({ preventScroll: true });
    } else if (restoreFallback.current) entryRef.current?.focus({ preventScroll: true });
    restoreFallback.current = false;
    returnTo.current = null;
  }, [returnTo, plot.plot]);

  const chosen = plot.apartments.find((a) => a.id === selectedAptId);
  const activeBldg = plot.buildings.find((b) => b.code === selectedBuildingCode)
    ?? plot.buildings.find((b) => b.code === chosen?.building) ?? plot.buildings[0];
  const bldgApts = plot.apartments.filter((a) => a.building === activeBldg.code);
  const floorNums = Array.from(new Set(bldgApts.map((a) => a.floor))).sort((a, b) => b - a);
  const selectedApt = chosen?.building === activeBldg.code ? chosen : null;
  const entrySlot = balconyEntrySlot(plot.apartments, activeBldg.code, selectedAptId);
  const sunSlot=selectedApt??entrySlot;
  const entryView=entrySlot&&views?.get(entrySlot.id);
  const approach = activeBldg.volumes.find(v => v.garage)?.garage;
  const isSheves = planMode === 'sheves_2026';
  const bonusDelta = plot.apartments.length - plot.statutory.units;
  const enter = (sunset: boolean) => {
    if (!entrySlot) return;
    returnTo.current = { plot: plot.plot, sunset };
    if (!proposed) setTerrainMode('proposed');
    if (sunset) setLightingMood('sunset');
    selectApt(entrySlot.id, true);
  };
  const summary = <>
    <strong className="inspector-plot" data-project={projectData.lottery_id}>{t(lang, 'plotWord')} <bdi dir="ltr">{plot.plot}</bdi></strong>
    <bdi className="inspector-project" dir="ltr">#{projectData.lottery_id}</bdi>
    <span className="inspector-count"><bdi dir="ltr">{isSheves && '~'}{plot.apartments.length}</bdi> {t(lang, 'unitsShort')}
      {isSheves && bonusDelta > 0 && <bdi className="inspector-delta" dir="ltr"> (+{bonusDelta})</bdi>}
      {' · '}<bdi dir="ltr">{activeBldg.floors}</bdi> {t(lang, 'floorsShort')}</span>
  </>;

  return (
    <aside aria-label={`${t(lang, 'plotWord')} ${plot.plot}`} dir={lang === 'he' ? 'rtl' : 'ltr'}
      className="plot-inspector" data-mobile={isMobile}>
      <div className="inspector-header">
        <div className="inspector-summary">{summary}</div>
        <nav className="plot-stepper" aria-label={lang==='he'?'מעבר בין מגרשים':'Browse plots'}>
          {([-1,1] as const).map(step=>{
            const name=lang==='he'?(step<0?'מגרש קודם':'מגרש הבא'):(step<0?'Previous plot':'Next plot');
            const target=inScope[(position+step+inScope.length)%inScope.length];
            const Arrow=(step<0)===(lang==='en')?ChevronLeft:ChevronRight;
            return <button type="button" key={step} disabled={inScope.length<2} aria-label={name} title={`${name}: ${target.plot}`}
              onClick={()=>selectPlot(target.plot,null,snap)}><Arrow size={18} aria-hidden="true"/></button>;
          })}
        </nav>
        <button type="button" className="inspector-close" onClick={() => selectPlot(null)} aria-label={lang==='he'?'חזרה לכל המגרשים':'Back to all plots'}>
          <X aria-hidden="true" />
        </button>
      </div>

      <div className="inspector-entry">
        {detour&&<p>{lang==='he'?'הרחפן ממתין. המבט הממודל הקרוב לגובה הטיסה נבחר כנקודת התחלה, לא כמדידת נוף מהרחפן.':'Flight is parked. The closest modeled deck height is the starting selection, not a water or sun reading from the drone.'}
          {' · '}<bdi>{inspectionHeight()?.toFixed(0)} m ASL</bdi></p>}
        <p className="exact-preview">{entrySlot?<>{selectedApt?(lang==='he'?'בחירה':'Selected'):(lang==='he'?'תצוגה מקדימה':'Preview')}: {slotIdentity(entrySlot,planMode,lang)}</>:
          (lang==='he'?'בחרו קומה ואגף':'Choose a floor and wing')}</p>
        <button ref={entryRef} type="button" disabled={!entrySlot} onClick={() => enter(false)} className="inspector-balcony">
          <Eye aria-hidden="true" />{proposed ? copy.balconyView : copy.proposedBalcony}
        </button>
        <button ref={sunsetRef} type="button" disabled={!entrySlot} onClick={() => enter(true)} className="inspector-sunset">
          <Sunset aria-hidden="true" />{proposed ? copy.sunsetView : copy.proposedSunset}
        </button>
        {peek&&entrySlot?<p className="peek-sea-score">{lang==='he'?'מים ב־60 / 500 מ׳':'Water at 60 / 500 m'}:{' '}
          {entryView&&seaClass(entryView)!=='unknown'?<><i className="view-dot" data-verdict={seaClass(entryView)}/> <bdi>{entryView.clear}/7 · {sevenOpen(entryView,500)??'?'}/7</bdi></>:
          (lang==='he'?'לא זמין':'Unavailable')}</p>:<p>{entrySlot ? <>{proposed ? copy.modeledView : copy.switchToBuildout} · {plot.buildings.length > 1 && <>{t(lang, 'buildingWord')} <bdi dir="ltr">{activeBldg.code}</bdi> · </>}
          {t(lang, 'floorWord')} <bdi dir="ltr">{entrySlot.floor}</bdi></> : copy.noWest}</p>}
      </div>

      <Fragment key={plot.plot}>
      {!peek&&<button type="button" className="panel-action" onClick={()=>{
        const grid=floorGrid.current; (grid?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')??grid?.querySelector<HTMLButtonElement>('button'))?.focus();
      }}>{lang==='he'?'בחירת קומה ואגף':'Choose floor & wing'}</button>}
      {!peek&&<BalconyComparison apt={entrySlot} plots={plots} />}
      <div hidden={peek} className="inspector-details p-3 space-y-2.5">
        {nearbyAllowed && <button type="button" id="nearby-open-plot" aria-haspopup="dialog" className="scene-control min-h-11 border border-slate-700"
          onClick={() => openNearby('plot')}>{lang === 'he' ? 'בסביבה ומרחקים' : 'Nearby & distances'}</button>}
        {projectData.sheves_scenario && (
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-200">{lang === 'he' ? 'בחירת תרחיש: זכויות מאושרות או חלופת 2026' : 'Scenario: approved rights or a 2026 alternative'}</h3>
            <div role="group" aria-label={copy.scenario} className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <button
                type="button"
                aria-pressed={!isSheves}
                onClick={() => isSheves && setPlanMode('base_2019')}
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
                aria-pressed={isSheves}
                onClick={() => !isSheves && setPlanMode('sheves_2026')}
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
        {selectedApt && (
          <div className="rounded-xl bg-sky-950/75 border border-sky-400/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-white truncate">
                {lang === 'he' ? selectedApt.label_he : selectedApt.label_en}
              </div>
            </div>
            <p className="text-[10px] text-slate-400">{t(lang, 'illustrativeSlot')} · {scenarioName(plot.plot,planMode,lang)}</p>
            <DeckWaterStudy plot={plot.plot} aptId={selectedApt.id}/>
            <FloorUpStudy apt={selectedApt} plots={plots}/>
            <StreetCut id={selectedApt.id}/>
            {proposed&&sightline?.aptId===selectedApt.id&&<details><summary>{lang==='he'?'מה אם? רק השכבות המוצגות':'What if? Visible layers only'}</summary>
              <SeaViewReadout result={sightline} lang={lang}/></details>}
            <div className="text-[11px] text-slate-300 flex flex-wrap gap-x-2.5 gap-y-0.5">
              <span><bdi dir="ltr">~{Math.round(selectedApt.elevation_asl_m)}</bdi> {t(lang, 'aslShort')}</span>
              <span>·</span>
              <span>
                {copy.terrace} <bdi dir="ltr">~{selectedApt.terrace_depth_m}</bdi> {t(lang, 'metersShort')}
              </span>
            </div>
          </div>
        )}

        {sunSlot&&<DeckSunTimeline plot={plot.plot} aptId={sunSlot.id} slotLabel={lang==='he'?sunSlot.label_he:sunSlot.label_en}/>}
        {plot.buildings.length > 1 && (
          <div role="group" aria-label={t(lang, 'buildingWord')} className="grid grid-cols-2 gap-1">
            {plot.buildings.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-pressed={b.code === activeBldg.code}
                onClick={() => {
                  if (b.code === activeBldg.code) return;
                  selectBuildingCode(b.code);
                  selectApt(null);
                }}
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

        <div className="space-y-1" ref={floorGrid} onKeyDown={e=>{
          const button=(e.target as HTMLElement).closest<HTMLButtonElement>('button[data-floor-slot]');
          if(!button||e.metaKey||e.ctrlKey||e.altKey)return;
          const current=bldgApts.find(a=>a.id===button.dataset.floorSlot);if(!current)return;
          if(e.key==='Enter'){e.preventDefault();e.stopPropagation();setTerrainMode('proposed');selectApt(current.id,true);return;}
          const vertical=e.key==='ArrowUp'||e.key==='ArrowDown';if(!vertical&&!['ArrowLeft','ArrowRight'].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const row=bldgApts.filter(a=>a.floor===current.floor);
          const next=vertical?bldgApts.find(a=>a.wing===current.wing&&a.floor===current.floor+(e.key==='ArrowUp'?1:-1)):
            row[row.indexOf(current)+((e.key==='ArrowRight')===(lang==='en')?1:-1)];
          if(next){selectApt(next.id,false);Array.from(floorGrid.current!.querySelectorAll<HTMLButtonElement>('[data-floor-slot]'))
            .find(b=>b.dataset.floorSlot===next.id)?.focus();}
        }}>
          <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
            <span>{copy.selectSlot} · {lang==='he'?'פתוחות מתוך 7, ב־60 / 500 מ׳':'Open of 7, 60 / 500 m'}</span>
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
                    {copy.shortFloor}<bdi dir="ltr">{fNum}</bdi>{' '}
                    <span className="text-[10px] text-slate-400 font-normal"><bdi dir="ltr">{Math.round(elev)}</bdi> {t(lang, 'metersShort')}</span>
                  </span>
                  <div className={`flex-1 grid gap-1 ${rowGridCls}`}>
                    {rowApts.map((apt) => {
                      const active = apt.id === selectedAptId;
                      const v=views?.get(apt.id),rated=!!v&&seaClass(v)!=='unknown';
                      return (
                        <button
                          key={apt.id}
                          data-floor-slot={apt.id}
                          type="button"
                          aria-label={lang === 'he' ? apt.label_he : apt.label_en}
                          aria-description={rated?`${lang==='he'?'מים ב־60 / 500 מ׳':'Water at 60 / 500 m'}: ${v.clear}/7 · ${sevenOpen(v,500)??'?'}/7`:undefined}
                          aria-pressed={active}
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
                            {apt.wing === 'N' ? copy.north : apt.wing === 'C' ? copy.center
                              : apt.wing === 'S' ? copy.south : <>{copy.unit} <bdi dir="ltr">{fNum}</bdi></>}
                          </span>
                          {rated&&<bdi className="slot-score" dir="ltr">{v.clear} · {sevenOpen(v,500)??'?'}</bdi>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <details className="rounded-xl bg-slate-900/60 border border-slate-700/70 text-[11px] group">
          <summary className="px-2.5 py-2 cursor-pointer flex items-center justify-between text-slate-300 font-medium list-none">
            <span>{copy.statutoryDetails}</span>
            <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-800 space-y-1.5 text-slate-300">
            <h3 className="font-semibold text-white">{t(lang,'statusStatutory')}</h3>
            <div className="flex justify-between"><span>{t(lang, 'confStatutory')}</span><span><bdi dir="ltr">{plot.statutory.units}</bdi> {t(lang, 'unitsShort')}</span></div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'landArea')}</span>
              <span><bdi dir="ltr">{Math.round(plot.area_m2).toLocaleString(lang)}</bdi> {t(lang, 'sqmShort')}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'totalRights')}</span>
              <span><bdi dir="ltr">{plot.statutory.total_sqm.toLocaleString(lang)}</bdi> {t(lang, 'sqmShort')} (<bdi>{plot.statutory.zone}</bdi>)</span>
            </div>
            <p>{lang === 'he' ? `מגבלות התכנית: עד ${plot.statutory.max_floors} קומות ועד ${plot.statutory.max_height_m} מ׳.` :
              `Plan limits: up to ${plot.statutory.max_floors} floors and ${plot.statutory.max_height_m} m.`}</p>
            <h3 className="pt-2 border-t border-slate-700 font-semibold text-white">{lang === 'he' ? 'בינוי מוצע · נספח מנחה 2019' : 'Proposed form · 2019 guiding appendix'}</h3>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'prototypeLabel')}</span>
              <bdi dir="ltr" className="font-mono text-amber-200">{plot.appendix_2019.prototype}</bdi>
            </div>
            <p>{lang === 'he' ? `במודל ${activeBldg.floors} קומות וגג קשתי. זו פרשנות לנספח: ההוראה לחיפוי רעפים ב־50% משטח הגג (או חלופה מאושרת) אינה קובעת את צורת הגג המוצגת.`
              : `The model shows ${activeBldg.floors} floors and a vaulted roof. The plan calls for tile covering on 50% of the roof area or an approved alternative; it does not establish the modeled roof shape.`}</p>
            <div className="flex justify-between">
              <span className="text-slate-400">{t(lang, 'parkingAccess')}</span>
              <span>{lang === 'he' ? plot.appendix_2019.parking_access_he : plot.appendix_2019.parking_access_en}</span>
            </div>
            <p>{lang==='he'?'גובה ייחוס במודל הבניין':'Building grade reference'}: <bdi>{activeBldg.street_asl_m.toFixed(1)} m ASL</bdi> ·
              {' '}{lang==='he'?'מפלס 0.00':'Design datum'}: <bdi>{activeBldg.datum_00_asl_m.toFixed(1)} m ASL</bdi>
              {approach?.stations[0]&&<> · {lang==='he'?'סף חניה ממודל':'Modeled garage sill'}: <bdi>{approach.stations[0][2].toFixed(1)} m ASL</bdi></>}.
              {' '}{lang==='he'?'מפלס הייחוס אינו תחנת התצפית ברחוב ואינו מדידת כניסה.':'The grade reference is not the street viewpoint or a surveyed entrance.'}</p>
            {approach && <p className="text-[11px] text-slate-300">{approach.extent === 'road_edge'
              ? t(lang,'garageModelConnection') : (lang === 'he' ? approach.limitation_he : approach.limitation_en) ?? t(lang,'garageModelLanding')}</p>}
            <p>{lang === 'he' ? 'מבט הרחוב ממוקם על שטח הדרך בתכנית, לא בכניסת חניה. מיקום הכניסות הסופי מצריך היתר וגרמושקה.' :
              'Street views are viewpoints on the planned road, not garage entrances. Final access requires an approved permit drawing.'}</p>
            <h3 className="pt-2 border-t border-slate-700 font-semibold text-white">{is1960
              ? (lang === 'he' ? 'תרחיש 2026 · תעודה מקדמית מ־2024' : '2026 scenario · preliminary certificate dated 2024')
              : (lang === 'he' ? '2026 · תרחיש היפותטי' : '2026 · hypothetical scenario')}</h3>
            <p className="text-[10px] text-slate-400 leading-snug pt-1">
              {t(lang, is1960 ? 'plan1960FilingNote' : 'planShevesNote')}
            </p>
            <button
              type="button"
              onClick={e => {e.currentTarget.focus({preventScroll:true}); setProvenanceOpen(true);}}
              className="text-[11px] text-sky-400 hover:underline font-medium cursor-pointer"
            >
              {t(lang, 'sourcesBtn')}
            </button>
          </div>
        </details>
      </div>
      </Fragment>
    </aside>
  );
}
