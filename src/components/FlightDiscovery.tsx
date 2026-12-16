import { useId, useMemo, type ReactNode } from 'react';
import { ArrowUp, ChevronLeft, Compass, MapPin, X } from 'lucide-react';
import { canJumpToPlace, flightDistanceText, mapBearing, mapDistance, type ExplorePlace } from '../lib/explorePlaces';
import type { FlightBuilding } from '../lib/flightIdentification';
import type { BoundsEN } from '../lib/geo';
import type { LocalEN, NearbyDirectory } from '../lib/nearby';
import { SCENIC_STOPS } from '../lib/scenicStops';
import { useFlightGuide, type FlightReason, type GuideAction, type Point3, type StopId } from '../store/flightGuide';
import { useAppStore } from '../store/useAppStore';
import type { Language, Project1961Data } from '../types';
import { PlaceSearch } from './ExplorePlaces';
import './flightDiscovery.css';

export type DiscoveryPanel = 'tour' | 'places' | 'place' | 'controls';
export type DiscoveryProps = {
  directory?: NearbyDirectory | null; project?: Project1961Data; crestBounds?: BoundsEN;
  onInspect?: (plot: string, building?: string) => void; onCompose?: () => void;
  onNotes?: () => void; onCompare?: () => void;
};
const words = {
  en: {
    nav: 'Navigate', directory: 'Places', controls: 'Controls', tour: 'Ridge to Sea', chapters: 'Tour stops',
    close: 'Back to flight', back: 'Back to places', next: 'Continue tour', rejoin: 'Resume tour', recover: 'Jump to the nearest clear stop',
    static: 'Skip to a stop for a still view. Continue when you’re ready.', skip: 'Skip to stop',
    orbit: 'Circle Plot 16', take: 'Take control', inspect: 'Inspect project', jump: 'Jump to viewpoint', look: 'Look at',
    compose: 'Postcard', notes: 'Field notes', existing: 'Show existing terrain', proposed: 'Show proposed model',
    map: 'Flight locator, north up', legend: 'Dashed: model boundary · Line: coast · Square: launch · Ring: destination',
    here: 'Aircraft', home: 'Launch', heading: 'Heading', destination: 'Destination', line: 'Straight line across the map',
    reference: 'Regional reference', referenceLegend: 'Dashed: model boundary · Line: coast · Ring: reference',
    ready: 'Waiting for flight position', restriction: { offmap: 'Outside the 3D model. Regional reference only.',
      orientation: 'For orientation only; no flight approach.', edge: 'Near the coverage edge. No flight approach.' },
    current: 'At this stop',
  },
  he: {
    nav: 'ניווט', directory: 'מקומות', controls: 'שליטה', tour: 'מהרכס לים', chapters: 'תחנות הסיור',
    close: 'חזרה לטיסה', back: 'חזרה למקומות', next: 'המשך הסיור', rejoin: 'חזרה לסיור', recover: 'דילוג לתחנה הפנויה הקרובה',
    static: 'אפשר לדלג לתחנה לתצפית נייחת ולהמשיך כשרוצים.', skip: 'דילוג לתחנה',
    orbit: 'הקפת מגרש 16', take: 'שליטה ידנית', inspect: 'עיון בפרויקט', jump: 'דילוג לנקודת תצפית', look: 'מבט אל המקום',
    compose: 'גלויה', notes: 'יומן שטח', existing: 'הצגת השטח הקיים', proposed: 'הצגת המודל המוצע',
    map: 'מפת הטיסה, צפון למעלה', legend: 'מקווקו: גבול המודל · קו: חוף · ריבוע: המראה · טבעת: יעד',
    here: 'רחפן', home: 'המראה', heading: 'כיוון', destination: 'יעד', line: 'מרחק בקו אווירי על המפה',
    reference: 'נקודת ייחוס', referenceLegend: 'מקווקו: גבול המודל · קו: חוף · טבעת: נקודת ייחוס',
    ready: 'ממתינים למיקום הרחפן', restriction: { offmap: 'מחוץ למודל התלת־ממדי. נקודת ייחוס אזורית בלבד.',
      orientation: 'להתמצאות בלבד; ללא טיסה אל המקום.', edge: 'קרוב לקצה הכיסוי. לא ניתן לטוס אל המקום.' },
    current: 'בתחנה זו',
  },
};
const limits = {
  en: { boundary: 'Model boundary', obstacle: 'Ground or obstacle clearance', camera: 'Camera clearance',
    layers: 'Flight layers unavailable', connection: 'No clear connection. Choose a stop to jump to.', invalid: 'Viewpoint unavailable' },
  he: { boundary: 'גבול המודל', obstacle: 'מרווח מהקרקע או ממכשול', camera: 'מרווח למצלמה',
    layers: 'שכבות הטיסה אינן זמינות', connection: 'אין חיבור פנוי. אפשר לבחור תחנה לדילוג.', invalid: 'נקודת התצפית אינה זמינה' },
};
export const flightLimitText = (r: FlightReason, lang: Language) => r ? limits[lang][r] : null;
export const stopById = (id: StopId | null) => SCENIC_STOPS.find(s => s.id === id);
export const followingStop = (id: StopId | null) => id ? SCENIC_STOPS[SCENIC_STOPS.findIndex(s => s.id === id)+1]?.id ?? null : null;
type Destination = Pick<ExplorePlace, 'name' | 'point'>;

function mapOutline(b: BoundsEN, c?: BoundsEN): LocalEN[] {
  return c && c[0] === b[2] ? [[b[0], b[1]], [b[2], b[1]], [c[0], c[1]], [c[2], c[1]], [c[2], c[3]],
    [c[0], c[3]], [b[2], b[3]], [b[0], b[3]]] : [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
}
const enPoint = (p: Point3): LocalEN => [p[0], -p[2]];
const headingText = (bearing: number) => `${String(Math.round(bearing + 360) % 360).padStart(3, '0')}°`;
function LocatorMap({directory, crestBounds, destination, lang, referenceOnly}: Pick<DiscoveryProps, 'crestBounds'> & {
  directory: NearbyDirectory; destination?: Destination; lang: Language; referenceOnly: boolean;
}) {
  const fix = useFlightGuide(s => referenceOnly ? null : s.fix), t = words[lang], mapId = useId();
  const outline = useMemo(() => mapOutline(directory.regional_bounds_local, crestBounds), [directory, crestBounds]);
  // Fit the chart and any out-of-chart reference without stretching coastlines or bearings.
  const points = [...outline, ...(fix ? [enPoint(fix.position), enPoint(fix.home)] : []),
    ...(destination ? [enPoint(destination.point)] : [])];
  const west = Math.min(...points.map(p => p[0])), east = Math.max(...points.map(p => p[0]));
  const south = Math.min(...points.map(p => p[1])), north = Math.max(...points.map(p => p[1]));
  const scale = Math.min(196/Math.max(1,east-west), 98/Math.max(1,north-south));
  const xy = ([e,n]: LocalEN): LocalEN => [108 + (e-(east+west)/2)*scale, 58 - (n-(north+south)/2)*scale];
  const line = (coords: LocalEN[]) => coords.map(p => xy(p).map(v => v.toFixed(2)).join(',')).join(' ');
  const aircraft = fix && xy(enPoint(fix.position)), launch = fix && xy(enPoint(fix.home));
  const dest = destination && xy(enPoint(destination.point));
  return <svg className="flight-chart" viewBox="0 0 216 116" direction="ltr" role="img"
    aria-labelledby={`${mapId}-title ${mapId}-desc`}>
    <title id={`${mapId}-title`}>{referenceOnly ? t.reference : t.map}</title><desc id={`${mapId}-desc`}>{referenceOnly ? t.referenceLegend : t.legend}</desc>
    <polygon className="flight-chart-boundary" points={line(outline)}/>
    <polyline className="flight-chart-coast" points={line(directory.coastline)}/>
    {directory.route4.map((part,i) => <polyline key={i} className="flight-chart-road" points={line(part)}/>)}
    <text x="5" y="12">N ↑</text>
    {dest && aircraft && <line className="flight-chart-course" x1={aircraft[0]} y1={aircraft[1]} x2={dest[0]} y2={dest[1]}/>}
    {dest && <circle data-chart={referenceOnly ? 'reference' : 'destination'} cx={dest[0]} cy={dest[1]} r="5"><title>{destination!.name[lang]}</title></circle>}
    {launch && <rect data-chart="launch" x={launch[0]-3.4} y={launch[1]-3.4} width="6.8" height="6.8"><title>{t.home}</title></rect>}
    {fix && aircraft && <path data-chart="aircraft" d="M0 -7L4.5 5L0 3L-4.5 5Z"
      transform={`translate(${aircraft.join(' ')}) rotate(${fix.heading*180/Math.PI})`}><title>{t.here}</title></path>}
  </svg>;
}

export function FlightLocator({ lang, directory, crestBounds, destination, expanded = false, referenceOnly = false }: Pick<DiscoveryProps,'directory'|'crestBounds'> & {
  lang: Language; destination?: Destination; expanded?: boolean; referenceOnly?: boolean;
}) {
  const fix = useFlightGuide(s => referenceOnly ? null : s.fix), t = words[lang];
  const distance = fix && destination ? mapDistance(fix.position, destination.point) : null;
  const bearing = fix && destination ? (distance !== null && distance >= 1 ? mapBearing(fix.position, destination.point) : null)
    : fix ? fix.heading*180/Math.PI : null;
  return <figure className={`flight-locator${expanded ? ' is-expanded' : ''}`} aria-label={referenceOnly ? t.reference : t.map}>
    {directory && <LocatorMap lang={lang} directory={directory} crestBounds={crestBounds} destination={destination} referenceOnly={referenceOnly}/>}
    <figcaption className="flight-cue">
      {bearing !== null && <ArrowUp className="flight-bearing" style={{ transform: `rotate(${bearing}deg)` }} aria-hidden="true"/>}
      <span>{destination ? <><small>{referenceOnly ? t.reference : t.destination}</small><strong>{destination.name[lang]}</strong></> : <strong>{fix ? t.heading : t.ready}</strong>}
        {(bearing !== null || distance !== null) && <span className="flight-cue-figures">{bearing !== null && <bdi dir="ltr">{headingText(bearing)}</bdi>}
          {distance !== null && <>{bearing !== null && ' · '}<span aria-label={`${t.line}: ${flightDistanceText(distance,lang)}`}>{flightDistanceText(distance,lang)}</span></>}</span>}</span>
    </figcaption>
    {expanded && <small className="explore-quiet">{directory && `${referenceOnly ? t.referenceLegend : t.legend}. `}{destination && !referenceOnly && t.line}</small>}
  </figure>;
}

type Props = DiscoveryProps & {
  lang: Language; panel: DiscoveryPanel; setPanel: (panel: DiscoveryPanel) => void;
  selected: ExplorePlace | null; identified?: FlightBuilding | null; choose: (place: ExplorePlace) => void; close: () => void;
  act: (action: GuideAction) => void; external: (callback: () => void) => void;
  destination?: Destination; target: StopId | null; resumeLabel: boolean; controls: ReactNode;
};
export function FlightDiscovery({ lang, panel, setPanel, selected, identified, choose, close, act, external, target, destination,
  resumeLabel, controls, directory = null, project, crestBounds, onInspect, onCompose, onNotes, onCompare }: Props) {
  const t = words[lang], stop = useFlightGuide(s => s.stop), at = stopById(stop);
  const ready = useFlightGuide(s => !!s.fix), mode = useFlightGuide(s => s.mode), reason = useFlightGuide(s => s.reason);
  const scenario = useAppStore(s => s.terrainMode);
  const titleId = useId();
  const building = identified && project?.plots.find(p=>p.plot===identified.plot)?.buildings.find(b=>b.code===identified.building);
  const card = identified && building ? {
    id:`building-${identified.building}`, ...identified, name:{en:building.name_en,he:building.name_he},
    description:{en:`Plot ${identified.plot} · proposed building in the model`,he:`מגרש ${identified.plot} · בניין מוצע במודל`},
  } : selected;
  return <div className="flight-sheet-layer">
    <section className="flight-sheet drone-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header className="flight-sheet-heading">
        <h3 id={titleId}><Compass aria-hidden="true"/>{t.nav}</h3>
        <button id="flight-close-navigation" type="button" onClick={close} aria-label={t.close}><X aria-hidden="true"/></button>
      </header>
      <nav className="flight-nav-choices" aria-label={t.nav}>{(['tour','places','controls'] as const).map(tab =>
        <button type="button" key={tab} id={`flight-tab-${tab}`} aria-pressed={tab === panel || (tab === 'places' && panel === 'place')}
          onClick={() => setPanel(tab)}>{tab === 'tour' ? t.tour : tab === 'places' ? t.directory : t.controls}</button>)}</nav>
      <div className="flight-sheet-body">
        {panel === 'tour' && <>
          <FlightLocator lang={lang} directory={directory} crestBounds={crestBounds} destination={destination} expanded/>
          {at && <div className="flight-current-stop"><small>{t.current}</small><h4>{at.name[lang]}</h4><p>{at.description[lang]}</p></div>}
          {reason && <p role="status">{flightLimitText(reason,lang)}</p>}
          <div className="flight-choices">
            {target && reason === 'connection' ? <button id="flight-recovery-stop" type="button" onClick={() => act({kind:'stop',stop:target})}>
              {t.recover} · {stopById(target)?.name[lang]}</button> : target && <button id="flight-resume-tour" type="button" disabled={!ready} onClick={() => act({kind:'resume',stop:target})}>
              {resumeLabel ? t.rejoin : t.next} · {stopById(target)?.name[lang]}</button>}
            {(at || mode !== 'manual' || resumeLabel) && <button id="flight-takeover" type="button" disabled={!ready} onClick={() => act({kind:'takeover'})}>{t.take}</button>}
            {stop === 'terraces' && <button id="flight-orbit" type="button" disabled={!ready} onClick={() => act({kind:'orbit'})}>{t.orbit}</button>}
          </div>
          <h4>{t.chapters}</h4><p className="explore-quiet">{t.static}</p>
          <ol className="flight-stop-list">{SCENIC_STOPS.map((s,i) => <li key={s.id}>
            <button type="button" data-flight-stop={s.id} aria-label={`${t.skip}: ${s.name[lang]}`}
              onClick={() => act({kind:'stop',stop:s.id})}>
              <span className="flight-chapter" aria-hidden="true">{i+1}</span><span><strong>{s.name[lang]}</strong>
                <small>{s.description[lang]}</small></span>
            </button>
          </li>)}</ol>
          {(onCompose || onNotes || onCompare) && <div className="flight-choices flight-optional">
            {onCompose && <button id="flight-postcard" type="button" disabled={!ready} onClick={() => external(onCompose)}>{t.compose}</button>}
            {onCompare && <button id="flight-compare" type="button" data-flight-scenario={scenario} disabled={!ready}
              onClick={() => external(onCompare)}>{scenario === 'existing' ? t.proposed : t.existing}</button>}
            {onNotes && <button id="flight-notes" type="button" onClick={() => external(onNotes)}>{t.notes}</button>}
          </div>}
        </>}
        {(panel === 'places' || (panel === 'place' && !identified)) && <div hidden={panel !== 'places'}>
          <PlaceSearch lang={lang} directory={directory} project={project} onChoose={choose}/>
        </div>}
        {panel === 'place' && card && <article className="flight-place" data-selected-place={card.id}
          data-picked-plot={identified?.plot} data-picked-building={identified?.building}>
          {!identified && <button id="flight-back-places" className="flight-inline-back" type="button" onClick={() => setPanel('places')}>
            <ChevronLeft aria-hidden="true"/>{t.back}</button>}
          <h4 tabIndex={-1}><MapPin aria-hidden="true"/>{card.name[lang]}</h4>
          <p>{card.description[lang]}</p>
          {!identified && selected && <FlightLocator lang={lang} directory={directory} crestBounds={crestBounds} destination={selected}
            expanded referenceOnly={!canJumpToPlace(selected)}/>}
          {!identified && selected?.restriction && <p className="flight-restriction">{t.restriction[selected.restriction]}</p>}
          <div className="flight-choices">
            {!identified && selected && canJumpToPlace(selected) && <>
              <button id="flight-look-place" type="button" disabled={!ready} onClick={() => act({kind:'look',point:selected.point})}>{t.look}</button>
              <button id="flight-jump-place" type="button" disabled={!ready}
                onClick={() => act(selected.stop ? {kind:'stop',stop:selected.stop} : {kind:'jump',point:selected.point})}>{t.jump}</button>
            </>}
            {(identified || (selected && canJumpToPlace(selected))) && card.plot && onInspect && <button id="flight-inspect-place" type="button" disabled={!ready}
              onClick={() => external(() => onInspect(card.plot!,card.building))}>{t.inspect}</button>}
          </div>
        </article>}
        {panel === 'controls' && controls}
      </div>
    </section>
  </div>;
}
