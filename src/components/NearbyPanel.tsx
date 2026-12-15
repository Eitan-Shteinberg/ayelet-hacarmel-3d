import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Language, Plot1961 } from '../types';
import { directoryAllowed, distanceText, nameOf, nearbyOrigin, placeFilters, routeEligible, searchNearby, straightLineMetres, type NearbyFilter, type RouteMode } from '../lib/nearby';
import { useNearbyRoutes, type NearbyLoadState } from '../lib/useNearbyDirectory';
import { useAppStore } from '../store/useAppStore';
import { RegionalInsetMap } from './RegionalInsetMap';
import type { BoundsEN } from '../lib/geo';
import './nearby.css';

const RouteReadout = lazy(() => import('./NearbyRouteReadout'));
const categories: Record<NearbyFilter, Record<Language,string>> = {
  all:{en:'All',he:'הכול'}, street:{en:'Streets',he:'רחובות'}, landmark:{en:'Landmarks',he:'מקומות'},
  entrance:{en:'Road junctions',he:'צומתי כבישים'}, destination:{en:'Regional destinations',he:'יעדים באזור'},
};

interface Props { state: NearbyLoadState; retry: () => void; plot: Plot1961 | null; crest?: BoundsEN; isMobile: boolean }

export function NearbyPanel({ state, retry, plot, crest, isMobile }: Props) {
  const lang = useAppStore(s => s.lang), he = lang === 'he';
  const allowed = useAppStore(directoryAllowed);
  const open = useAppStore(s => s.nearbyPanelOpen);
  const opener = useAppStore(s => s.nearbyOpener);
  const selectedId = useAppStore(s => s.selectedPlaceId), filter = useAppStore(s => s.nearbyFilter);
  const actions = useAppStore.getState;
  const closeButton = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLElement>(null), placeButton = useRef<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState('');
  const [mapOpen,setMapOpen]=useState(true);
  const search = useRef<HTMLInputElement>(null);
  const restore = useRef(false), formerFocus = useRef<HTMLElement | null>(null);
  const visible = allowed && open;
  const directory = state.status === 'ready' ? state.directory : null;
  const selected = directory?.places.find(p => p.id === selectedId) ?? directory?.planned_streets.find(p => p.id === selectedId) ?? null;
  const eligible = selected && routeEligible(selected) ? selected : null;
  const [mode,setMode] = useState<RouteMode>('drive');
  const journeys = useNearbyRoutes(directory,visible && !!eligible);
  const chosen = eligible && journeys.data?.routes[eligible.id]?.[mode];
  const dismiss = () => { restore.current = true; actions().closeNearby(); };
  useLayoutEffect(() => {
    if (visible && selectedId && placeButton.current) detail.current?.focus();
  }, [selectedId, visible]);

  useLayoutEffect(() => {
    if (visible) {
      formerFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (opener === 'share' && detail.current) detail.current.focus();
      else closeButton.current?.focus({preventScroll:true});
    } else if (restore.current) {
      restore.current = false;
      const id = opener === 'plot' ? 'nearby-open-plot' : opener === 'tools' ? 'scene-tools-toggle' : opener === 'dock' ? 'dock-nearby' : 'nearby-open-map';
      const last = formerFocus.current?.isConnected && formerFocus.current !== document.body &&
        formerFocus.current.getAttribute('aria-hidden') !== 'true' ? formerFocus.current : null;
      const trigger = opener === 'label' && last ? last : document.getElementById(id) ?? last;
      (trigger ?? document.getElementById('scene-tools-toggle'))?.focus({preventScroll:true});
    }
  }, [visible, opener]);
  useEffect(() => {
    if (!allowed && open) actions().closeNearby();
    if (!visible) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || useDrone.getState().active) return;
      const dialog = event.target instanceof Element && event.target.closest('[role="dialog"],dialog');
      if (dialog && dialog.id !== 'nearby-panel') return;
      event.preventDefault(); event.stopImmediatePropagation(); dismiss();
    };
    window.addEventListener('keydown',escape,true);
    return () => window.removeEventListener('keydown',escape,true);
  }, [allowed, open, visible]);
  if (!visible) return null;
  const origin = directory && nearbyOrigin(directory,plot,lang);
  const places = directory ? [...directory.places,...directory.planned_streets] : [];
  const matches = searchNearby(places,filter,query);
  const subtitle = selected && (he ? selected.subtitle_he : selected.subtitle_en);
  return <section id="nearby-panel" aria-labelledby="nearby-title" dir={he ? 'rtl' : 'ltr'}
    data-nearby-panel="" data-mobile={isMobile} className="nearby-panel"
    onKeyDown={event => event.stopPropagation()}>
    <header className="nearby-heading"><div><h2 id="nearby-title">{he ? 'בסביבה' : 'Nearby'}</h2>
      <p>{he ? 'רחובות, מקומות ויעדים באזור' : 'Local streets, places and destinations'}</p></div>
      <button ref={closeButton} type="button" className="nearby-close" onClick={dismiss} aria-label={he ? 'סגירת מדריך הסביבה' : 'Close Nearby'}><X size={18}/></button>
    </header>
    <div className="nearby-scroll custom-scroll">
      {!directory || !origin ? (state.status === 'error' ? <div role="alert">{he ? 'לא ניתן לטעון את מדריך הסביבה.' : 'The Nearby directory could not be loaded.'}
        <button type="button" onClick={retry}>{he ? 'ניסיון נוסף' : 'Retry'}</button></div>
        : <p role="status">{he ? 'בטעינה…' : 'Loading nearby places…'}</p>) : <>
        {state.status === 'ready' && state.geometry === 'error' && <p role="status">
          {he ? 'הרשימה זמינה; לא ניתן לטעון את התוויות במפה.' : 'The directory is available; map labels could not load.'}
          <button type="button" className="nearby-back" onClick={retry}>{he ? 'ניסיון נוסף' : 'Retry labels'}</button>
        </p>}
        <div className="nearby-search">
          <label htmlFor="nearby-search">{he ? 'חיפוש שמות בעברית או באנגלית' : 'Find a place in English or Hebrew'}</label>
          <div><input id="nearby-search" type="search" dir="auto" ref={search} value={query} maxLength={100}
            autoComplete="off" enterKeyHint="search" aria-controls="nearby-results"
            onFocus={()=>{if(isMobile)setMapOpen(false);}}
            onChange={event => { setQuery(event.target.value); if(isMobile)setMapOpen(false); actions().setHoveredPlace(null); }}
            onKeyDown={event => {
              if (!event.nativeEvent.isComposing && (event.key === 'ArrowDown' || event.key === 'Enter')) {
                const first = document.querySelector<HTMLButtonElement>('#nearby-results button');
                if (first) { event.preventDefault(); first.focus(); }
              }
            }}/>
            {query && <button type="button" onClick={() => {setQuery(''); search.current?.focus();}}>
              {he ? 'ניקוי' : 'Clear'}</button>}</div>
        </div>
        {isMobile&&<div className="destination-chips" role="group" aria-label={he?'יעדים נפוצים':'Quick destinations'}>
          {(['matam','sammy-ofer','hof-hacarmel','entrance-north','entrance-central','entrance-south'] as const).map((id,i)=>{
            const p=directory.places.find(x=>x.id===id); if(!p)return null;
            return <button key={id} type="button" aria-pressed={selectedId===id} onClick={e=>{
              placeButton.current=e.currentTarget;actions().setSelectedPlace(id);setQuery('');setMapOpen(true);
            }}>{(he?['מת״ם','סמי עופר','חוף הכרמל','כביש 4 צפון','כביש 4 מרכז','כביש 4 דרום']:
              ['MATAM','Sammy Ofer','Hof HaCarmel','Route 4 North','Route 4 Central','Route 4 South'])[i]}</button>;
          })}
        </div>}
        {isMobile&&<button type="button" className="nearby-back" aria-controls="directory-inset" aria-expanded={mapOpen} onClick={()=>setMapOpen(!mapOpen)}>
          {mapOpen?(he?'הסתרת מפה':'Hide map'):(he?'הצגת מפה':'Show map')}</button>}
        <div id="directory-inset" hidden={isMobile&&!mapOpen}><RegionalInsetMap directory={directory} bounds={directory.regional_bounds_local} crest={crest}
          coast={directory.coastline} origin={origin} selected={selected} lang={lang}
          route={chosen && typeof chosen !== 'string' ? chosen : null} mode={mode}/></div>
        <button type="button" className="nearby-back" onClick={event => {
          placeButton.current = event.currentTarget; actions().setSelectedPlace('street-route-4');
        }}>{he ? 'גישה לכביש 4' : 'Route 4 access'}</button>
        <div className="nearby-filters" role="group" aria-label={he ? 'סינון לפי סוג' : 'Filter places'}>
          {(Object.keys(categories) as NearbyFilter[]).map(id => <button key={id} type="button" aria-pressed={id === filter}
            onClick={() => actions().setNearbyFilter(id)}>{categories[id][lang]}</button>)}
        </div>
        {selected && <section className="nearby-detail" ref={detail} tabIndex={-1} aria-label={he ? 'המקום שנבחר' : 'Pinned place'}>
          <strong><bdi>{origin.name}</bdi> <span aria-hidden="true">{he ? '←' : '→'}</span> <bdi>{nameOf(selected,lang)}</bdi></strong>
          <div className="nearby-distance"><bdi dir="ltr">{distanceText(straightLineMetres(origin.pos,selected.pos_local),lang)}</bdi>{' '}
            {he ? 'בקו אווירי' : 'straight-line'}</div>
          {!selected.in_model && <span className="nearby-outside">{he ? 'מחוץ לגבול המודל התלת־ממדי' : 'Outside 3D model'}</span>}
          {subtitle && <p>{subtitle}</p>}
          {selected.in_model && selected.y_asl_m != null && <button type="button" className="nearby-show" onClick={() => {
            if (selected.y_asl_m == null) return;
            restore.current = isMobile;
            actions().showNearbyOnMap([selected.pos_local[0],selected.y_asl_m,-selected.pos_local[1]], isMobile);
          }}>{he ? 'הצג במפה' : 'Show on map'}</button>}
          {eligible ? (journeys.data ? <Suspense fallback={<p role="status">{he ? 'טוען מסלול…' : 'Loading journey…'}</p>}>
            <RouteReadout directory={directory} data={journeys.data} place={eligible} lang={lang} mode={mode} setMode={setMode}/>
          </Suspense> : journeys.error ? <p role="status">{he ? 'לא ניתן לטעון את המסלולים.' : 'Mapped journeys could not load.'}
            <button type="button" className="nearby-back" onClick={journeys.retry}>{he ? 'טעינת המסלולים מחדש' : 'Retry journeys'}</button></p>
            : <p role="status">{he ? 'טוען מסלולים…' : 'Loading mapped journeys…'}</p>)
            : <p>{selected.status === 'planned'
              ? (he ? 'רחוב מתוכנן, לא חלק מרשת הדרכים הקיימת.' : 'Planned street, not part of the existing public network.')
              : (he ? 'נקודה להתמצאות בלבד; לא מוצג מסלול גישה.' : 'Orientation only; no access route is provided.')}</p>}
          {selected.source_url ? <a href={selected.source_url} target="_blank" rel="noreferrer">{selected.source} ↗</a> : <span>{selected.source}</span>}
          {' · '}{he ? 'נבדק' : 'Checked'} <bdi>{selected.verified_date}</bdi>
          {directory.officialLinks?.[selected.id] && <div><a href={directory.officialLinks[selected.id]} target="_blank" rel="noreferrer">
            {he ? 'מידע רשמי על המקום' : 'Official place information'} ↗</a></div>}
          <button type="button" className="nearby-back" onClick={() => { actions().setSelectedPlace(null); placeButton.current?.focus(); }}>
            {he ? 'חזרה לרשימה' : 'Back to list'}</button>
        </section>}
        <div id="nearby-results">
        <p role="status" className="nearby-count">{matches.length
          ? `${matches.length} ${he ? 'תוצאות' : 'results'}` : (he ? 'לא נמצאו מקומות מתאימים.' : 'No matching places.')}</p>
        {(Object.keys(categories) as NearbyFilter[]).filter(k => k !== 'all').map(category => {
          const items = matches.filter(p => placeFilters[p.kind] === category);
          if (!items.length) return null;
          return <section key={category} aria-label={categories[category][lang]} className="nearby-category">
            <h3>{categories[category][lang]}</h3>
            {items.map(p => <button key={p.id} type="button" aria-pressed={p.id === selectedId}
              onFocus={() => actions().setHoveredPlace(p.id)} onBlur={() => actions().setHoveredPlace(null)}
              onMouseEnter={() => { if (!isMobile) actions().setHoveredPlace(p.id); }}
              onMouseLeave={() => { if (!isMobile) actions().setHoveredPlace(null); }}
              onClick={event => { placeButton.current = event.currentTarget; actions().setSelectedPlace(p.id); detail.current?.focus(); }}>
              {nameOf(p,lang)}
              {!p.in_model && <small>{he ? 'מחוץ למודל' : 'Outside model'}</small>}
            </button>)}
          </section>;
        })}</div>
        <footer><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{directory.attribution}</a>
          <button type="button" className="nearby-back" onClick={() => { restore.current = true; actions().setNearbyEnabled(false); }}>
            {he ? 'כיבוי ״בסביבה״ במכשיר זה' : 'Turn off Nearby on this device'}</button>
        </footer>
      </>}
    </div>
  </section>;
}
import {useDrone} from '../store/drone';
