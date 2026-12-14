import {act,createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,expect,it,vi} from 'vitest';
import {DeckStudy} from '../lib/apartmentViews';
import {decodeDeckIndex} from '../lib/decodeDeckIndex';
import {sevenOpen,waterChange} from '../lib/deckReading';
import {DeckWaterStudy,FloorUpStudy} from './DeckWaterStudy';
import {DeckSunTimeline} from './DeckSunTimeline';
import {useAppStore} from '../store/useAppStore';
import type {Project1961Data} from '../types';

const load=(n:string)=>JSON.parse(readFileSync(resolve('public','data',n+'.json'),'utf8'));
const projects:Project1961Data[]=['1961','1960'].map(n=>load(`project${n}-architecture`));
const index=decodeDeckIndex(load('apartment-views'),projects);
const plots=projects[0].sheves_scenario!.plots,apt=plots.find(p=>p.plot==='16')!.apartments.find(a=>a.floor===6&&a.wing==='N')!;
const ref=index['1961_alternate'].get(apt.id)!;
afterEach(()=>{useAppStore.setState(useAppStore.getInitialState());vi.unstubAllGlobals();});

it.each(['en','he'] as const)('shows fixed water classes in west-facing screen order and real solstice samples in %s',async lang=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  useAppStore.setState({lang,planMode:'sheves_2026'});
  const host=document.createElement('div'),root=createRoot(host);
  try{
    await act(async()=>root.render(h(DeckStudy.Provider,{value:{index,error:false,retry:()=>{}}},
      h(DeckWaterStudy,{plot:'16',aptId:apt.id}),h(DeckSunTimeline,{plot:'16',aptId:apt.id}),h(FloorUpStudy,{apt,plots}))));
    const before=host.querySelector('.water-totals')!.textContent;
    expect([60,250,500].map(m=>sevenOpen(ref,m as 60|250|500))).toEqual([0,6,6]);
    act(()=>{useAppStore.getState().toggleLayer('osmExisting');useAppStore.getState().setTerrainMode('existing');});
    expect(host.querySelector('.water-totals')!.textContent).toBe(before);
    const details=host.querySelector<HTMLDetailsElement>('.water-study details')!;
    await act(async()=>{details.open=true;details.dispatchEvent(new Event('toggle'));});
    const strips=[...details.querySelectorAll('.water-strip')];
    const sampled=(i:number)=>[...strips[i].querySelectorAll('i')].filter((_,j)=>j%8===0).map(e=>Number(e.dataset.kind));
    expect(strips).toHaveLength(3);
    expect(sampled(0)).toEqual([2,1,2,1,2,2,2]);expect(sampled(2)).toEqual([0,1,0,0,0,0,0]);
    expect(details.textContent).toContain('0.370°');
    const hours=()=>host.querySelector('.deck-sun>b')!.textContent, marks=()=>host.querySelectorAll('.deck-sun-strip i[data-lit=true]').length;
    const checkbox=host.querySelector<HTMLInputElement>('.deck-sun input')!;
    expect(hours()).toContain('4.5');expect(marks()).toBe(18);
    act(()=>checkbox.click());expect(marks()).toBe(16);
    act(()=>host.querySelectorAll<HTMLButtonElement>('.deck-sun .segmented button')[1].click());
    expect(hours()).toContain('5.75');expect(marks()).toBe(23);act(()=>checkbox.click());expect(marks()).toBe(26);
    const higher=plots.find(p=>p.plot==='16')!.apartments.find(a=>a.floor===7&&a.wing==='N')!;
    const v=index['1961_alternate'].get(higher.id)!;
    const diff=waterChange(ref,v,500);
    expect(diff.revealed-diff.obscured).toBe(v.water[500].denseClear-ref.water[500].denseClear);
    act(()=>host.querySelector<HTMLButtonElement>('.floor-up-study button')!.click());
    expect(useAppStore.getState().selectedAptId).toBe(higher.id);
  }finally{act(()=>root.unmount());}
});
