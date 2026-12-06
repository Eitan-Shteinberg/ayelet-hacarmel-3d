import { useId } from 'react';
import type { Language } from '../types';
import type { BoundsEN } from '../lib/geo';
import { nameOf, type LocalEN, type MappedRoute, type NearbyDirectory, type NearbyPlace, type RouteMode } from '../lib/nearby';

interface Props {
  directory: NearbyDirectory; bounds: BoundsEN; crest?: BoundsEN; coast: LocalEN[];
  origin: { name: string; pos: LocalEN }; selected: NearbyPlace | null; lang: Language;
  route?: MappedRoute | null; mode?: RouteMode;
}

export function RegionalInsetMap({directory, bounds:b, crest:c, coast, origin, selected, lang, route, mode}: Props) {
  const title = useId(), desc = useId(), he = lang === 'he';
  const places = directory.places.filter(p => p.kind === 'entrance' || p.kind === 'destination');
  const destinations = places.filter(p => p.kind === 'destination').sort((a,b) => b.pos_local[1]-a.pos_local[1]);
  const outline: LocalEN[] = c ? [[b[0],b[1]],[b[2],b[1]],[c[0],c[1]],[c[2],c[1]],[c[2],c[3]],
    [c[0],c[3]],[b[2],b[3]],[b[0],b[3]]] : [[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]];
  const points = [...outline,origin.pos,...places.map(p => p.pos_local),...(selected ? [selected.pos_local] : []),...(route?.path ?? [])];
  const west = Math.min(...points.map(p => p[0])), east = Math.max(...points.map(p => p[0]));
  const south = Math.min(...points.map(p => p[1])), north = Math.max(...points.map(p => p[1]));
  const w = 292, h = 156, gutter = 61, scale = Math.min((w-32-gutter)/(east-west),(h-22)/(north-south));
  const xy = ([e,n]: LocalEN): LocalEN => [(w-gutter)/2 + (e-(west+east)/2)*scale, h/2 - (n-(north+south)/2)*scale];
  const shortName: Record<string,string> = he ? {matam:'מת״ם','sammy-ofer':'סמי עופר','hof-hacarmel':'חוף הכרמל'}
    : {matam:'MATAM','sammy-ofer':'Sammy Ofer','hof-hacarmel':'Hof HaCarmel'};
  const line = (coords: LocalEN[]) => coords.map(p => xy(p).map(v => v.toFixed(2)).join(',')).join(' ');
  const [ox,oy] = xy(origin.pos);
  const [rx,ry] = xy(directory.departure.pos_local);
  const [tx,ty] = xy(route?.path.at(-1) ?? directory.departure.pos_local);
  const journey = mode === 'walk' ? (he ? 'מקווקו: הליכה ממופה' : 'Dashed: mapped walk') : (he ? 'רציף: נסיעה ממופה' : 'Solid: mapped drive');
  const titleText = he ? 'הסביבה מצפון לדרום' : 'Regional context, north up';
  return <figure className="nearby-inset">
    <svg role="img" aria-labelledby={`${title} ${desc}`} viewBox={`0 0 ${w} ${h}`} direction="ltr">
      <title id={title}>{titleText}</title>
      <desc id={desc}>{he ? 'גבול המודל בקו מקווקו, החוף בכחול וכביש 4 בזהב.' : 'Dashed outline: 3D terrain. Blue: mapped coast. Gold: Route 4.'}
        {selected ? ` ${origin.name} → ${nameOf(selected,lang)}` : ''}
        {route && ` · ${journey}: ${nameOf(directory.departure,lang)} → ${nameOf(route.endpoint,lang)}`}</desc>
      <polygon className="inset-model" points={line(outline)} />
      <polyline className="inset-coast" points={line(coast)}/>
      {directory.route4.map((part,i) => <polyline key={i} className="inset-road" points={line(part)}/>)}
      {selected && <polyline data-distance-line="" className="inset-distance" points={line([origin.pos,selected.pos_local])}/>}
      {route && <polyline data-route-mode={mode} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round"
        strokeDasharray={mode === 'walk' ? '5 2' : undefined} points={line(route.path)}/>}
      {places.map(p => {
        const [x,y] = xy(p.pos_local);
        return <circle key={p.id} data-place={p.id} cx={x} cy={y} r={p.kind === 'destination' ? 3.2 : 2.4}
          className={p.kind === 'destination' ? 'inset-destination' : 'inset-junction'}><title>{nameOf(p,lang)}</title></circle>;
      })}
      {destinations.map((p,i) => {
        const [x,y] = xy(p.pos_local), row = 16+i*18;
        return <g key={p.id} className="inset-callout">
          <path d={`M${x+4},${y} L${w-gutter-4},${row} h4`}/>
          <text x={w-gutter+2} y={row+3}>{shortName[p.id] ?? nameOf(p,lang)}</text>
        </g>;
      })}
      {selected && <circle cx={xy(selected.pos_local)[0]} cy={xy(selected.pos_local)[1]} r="5.6" className="inset-pin"><title>{nameOf(selected,lang)}</title></circle>}
      <circle cx={ox} cy={oy} r="3.6" className="inset-origin"><title>{origin.name}</title></circle>
      {route && <g fill="currentColor"><rect x={rx-2.4} y={ry-2.4} width="4.8" height="4.8"><title>{nameOf(directory.departure,lang)}</title></rect>
        <circle cx={tx} cy={ty} r="2.2"><title>{nameOf(route.endpoint,lang)}</title></circle></g>}
      <g transform="translate(12 17)" className="inset-north"><path d="M0 -7L-3.5 3L0 1L3.5 3Z"/><text x="0" y="13" textAnchor="middle">N</text></g>
    </svg>
    <figcaption>{he ? 'מקווקו: גבול המודל · כחול: קו החוף · זהב: כביש 4' : 'Dashed: 3D area · Blue: coast · Gold: Route 4'}
      {selected && (he ? ' · מנוקד: קו אווירי' : ' · Dotted: straight-line')}{route && ` · ${journey}`}</figcaption>
  </figure>;
}
