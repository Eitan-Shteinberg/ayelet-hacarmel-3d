import { externalDirections, nameOf, type ExistingPlace, type NearbyDirectory, type RouteDirectory, type RouteMode } from '../lib/nearby';
import type { Language } from '../types';
import { routeText } from '../i18n/routes';

interface Props {
  directory:NearbyDirectory; data:RouteDirectory; place:ExistingPlace; lang:Language;
  mode:RouteMode; setMode:(mode:RouteMode) => void;
}

export default function NearbyRouteReadout({directory,data,place,lang,mode,setMode}:Props) {
  const t = routeText[lang], pair = data.routes[place.id], active = pair[mode];
  const metres = (n:number) => `${n.toLocaleString(lang === 'he' ? 'he-IL' : 'en-US')} ${t.metre}`;
  const route = typeof active !== 'string' && active, end = route && route.endpoint;
  const directions = end && externalDirections(directory.departure,end,mode);
  return <section className="nearby-route" aria-label={t.heading}>
    <h3>{t.heading}</h3>
    <p>{t.from}: <a href={directory.departure.source_url} target="_blank" rel="noreferrer"><bdi>{nameOf(directory.departure,lang)}</bdi></a></p>
    {place.id === 'street-route-4' && <p>{t.closest}</p>}
    <div className="nearby-filters" role="group" aria-label={t.heading}>
      {(['drive','walk'] as const).map(m => <button key={m} type="button" data-mode={m} aria-pressed={m === mode}
        onClick={() => setMode(m)}>{t[m]} · {typeof pair[m] === 'string' ? t.unavailable : `≈${metres(pair[m].metres)}`}</button>)}
    </div>
    <div aria-live="polite">
      {typeof active === 'string' && <p>{t[active]}</p>}
      {route && end && <>
        <p>{t.endpoint}: {t[end.role]} · <a href={`https://www.openstreetmap.org/node/${end.node}`} target="_blank" rel="noreferrer">
          <bdi>{nameOf(end,lang)}</bdi> ↗</a></p>
        {end.offset > 0 && <p>{t.offset}: {metres(end.offset)}. {t.beyond}</p>}
        {route.mesh + route.dsm > 0 ? <p data-route-terrain="">
          {t.terrain}: {t.up} ≈{metres(route.up)} · {t.down} ≈{metres(route.down)}.<br/>
          {t.measured}: {metres(route.mesh+route.dsm)} / {metres(route.metres)}
          {' ('}{t.mesh}: {metres(route.mesh)}{route.dsm > 0 && <>; {t.dsm}: {metres(route.dsm)}</>}{'). '}
          {route.metres-route.mesh-route.dsm > 1 && <>{t.partial}: {metres(route.metres-route.mesh-route.dsm)} {t.missing}. </>}
          {t.approx}</p> : <p>{t.absent}</p>}
        {directions && <div className="nearby-directions"><p>{t.external}</p>
          <a href={directions.google} target="_blank" rel="noreferrer">Google Maps ↗</a>
          {directions.waze && <a href={directions.waze} target="_blank" rel="noreferrer">Waze ↗</a>}
        </div>}
      </>}
    </div>
    <p>{t.source}: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap · ODbL 1.0</a>
      {' · '}<bdi>{data.date}</bdi>. {t.limits}</p>
    {route && route.dsm > 0 && <details><summary>{t.dsm}</summary><p>{data.dsmCredit}{' '}
      <a href={data.dsmUrl} target="_blank" rel="noreferrer">N32 E034 ↗</a></p></details>}
  </section>;
}
