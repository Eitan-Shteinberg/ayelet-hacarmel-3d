import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NearbyDirectory } from '../lib/nearby';
import type { ExplorePlace } from '../lib/explorePlaces';
import { useFlightGuide } from '../store/flightGuide';
import { FlightDiscovery } from './FlightDiscovery';

const reference = {name_en:'Origin',name_he:'מוצא',pos_local:[0,0] as [number,number],lat:0,lon:0};
const directory: NearbyDirectory = {places:[],planned_streets:[],verified_date:'',neighborhood_center:reference,departure:reference,
  regional_bounds_local:[-1000,-1000,1000,1000],coastline:[[-500,-1000],[-400,1000]],route4:[],attribution:'fixture'};
const place: ExplorePlace = {id:'building-1A',kind:'building',plot:'1',building:'1A',point:[300,40,400],inModel:true,
  name:{en:'Building 1A',he:'בניין 1א'},description:{en:'Proposed model',he:'מודל מוצע'}};
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  host = document.body.appendChild(document.createElement('div'));root = createRoot(host);
  useFlightGuide.getState().begin();
  useFlightGuide.setState({fix:{position:[0,100,0],home:[-400,100,20],heading:Math.PI/2,
    elevation:.2,eye:[-2,101,0],target:[0,100,0],fov:48}});
});
afterEach(() => {act(()=>root.unmount());host.remove();useFlightGuide.getState().close();vi.unstubAllGlobals();});
function card(selected:ExplorePlace, lang:'en'|'he'='en') {
  const command = vi.fn(), inspect = vi.fn(), external = vi.fn((cb:()=>void) => cb());
  act(() => root.render(<FlightDiscovery panel="place" lang={lang} directory={directory} crestBounds={[1000,-1200,2400,1200]}
    selected={selected} choose={()=>{}} setPanel={()=>{}} close={()=>{}} target={null} destination={selected} resumeLabel={false}
    controls={null} external={external} act={command} onInspect={inspect}/>));
  return {command,inspect,external};
}

it('projects the same north-up chart in both languages and keeps look, checked jump, and building inspection separate', () => {
  const {command,inspect,external} = card(place);
  const chart = () => host.querySelector('.flight-chart')!;
  const outline = chart().querySelector('polygon')!.getAttribute('points');
  expect(chart().querySelector('[data-chart=aircraft]')?.getAttribute('transform')).toContain('rotate(90)');
  expect(chart().querySelector('[data-chart=launch]')).not.toBeNull();
  expect(chart().querySelector('[data-chart=destination]')).not.toBeNull();
  expect(host.querySelector('.flight-cue')?.textContent).toContain('500 m');
  for (const id of ['look','jump','inspect']) act(()=>host.querySelector<HTMLButtonElement>(`#flight-${id}-place`)!.click());
  expect(command.mock.calls).toEqual([[{kind:'look',point:place.point}],[{kind:'jump',point:place.point}]]);
  expect(external).toHaveBeenCalledOnce();expect(inspect).toHaveBeenCalledWith('1','1A');
  card(place,'he');expect(chart().querySelector('polygon')!.getAttribute('points')).toBe(outline);
  expect(chart().getAttribute('direction')).toBe('ltr');
});

it.each(['offmap','orientation','edge'] as const)('shows a %s pin as regional information, never as a flight target', restriction => {
  card({...place, id:'reference',plot:undefined,building:undefined,inModel:restriction!=='offmap',restriction});
  expect(host.querySelector('.flight-restriction')?.textContent).not.toBe('');
  expect(host.querySelector('[data-chart=reference]')).not.toBeNull();
  expect(host.querySelector('#flight-jump-place,#flight-look-place,.flight-bearing,.flight-chart-course,[data-chart=aircraft]')).toBeNull();
});
