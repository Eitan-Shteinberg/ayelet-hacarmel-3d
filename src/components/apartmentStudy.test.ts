import {act,createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,expect,it,vi} from 'vitest';
import {ApartmentPlots} from './ApartmentPlots';
import {rankSlots} from './ApartmentShortlist';
import {DeckStudy,deckGroup,seaClass} from '../lib/apartmentViews';
import {decodeDeckIndex} from '../lib/decodeDeckIndex';
import {resolveActiveProject1961} from '../lib/geo';
import {useAppStore} from '../store/useAppStore';
import type {Project1961Data} from '../types';

const data=(n:string)=>JSON.parse(readFileSync(resolve('public','data',n+'.json'),'utf8'));
const projects:Project1961Data[]=['1961','1960'].map(p=>data(`project${p}-architecture`));
const raw=data('apartment-views'), index=decodeDeckIndex(raw,projects);
const base={sea:'all',low:false,floor:0,order:'sea'} as const;
afterEach(()=>{useAppStore.setState(useAppStore.getInitialState());vi.unstubAllGlobals();});

it('joins scores only to the exact scenario and project, and rejects missing slots or impossible future exposure',()=>{
  for(const plan of ['base_2019','sheves_2026'] as const){
    const current=projects.map(p=>resolveActiveProject1961(p,plan));
    const rows=rankSlots(current,'both',plan,index,base);
    expect(rows.length).toBe(plan==='base_2019'?250:297);
    expect(rows.every((r,i)=>!i||r.view.clear<=rows[i-1].view.clear)).toBe(true);
    const low=rankSlots(current,'1960',plan,index,{...base,sea:'partial',low:true,floor:3,order:'winter'});
    expect(low.length).toBeGreaterThan(0);
    expect(low.every((r,i)=>r.project==='1960'&&r.apt.floor>=3&&r.view.clear>=2&&r.view.futureHits===0&&
      (!i||r.view.winterQuarters<=low[i-1].view.winterQuarters))).toBe(true);
    const highest=rankSlots(current,'1961',plan,index,{...base,order:'elevation'});
    expect(highest[0].apt.eye_height_asl_m).toBe(Math.max(...highest.map(r=>r.apt.eye_height_asl_m)));
  }
  const key=projects[0].plots[0].apartments[0].id;
  for(const change of ['missing','future','mask']){
    const copy=structuredClone(raw), rows=copy.cohorts['1961_base'];
    if(change==='missing')delete rows[key];else if(change==='future')rows[key][6]=rows[key][0]+1;else rows[key][10]=2**28;
    expect(()=>decodeDeckIndex(copy,projects)).toThrow();
  }
});

it.each(['en','he'] as const)('displays real plot counts, filters slots and enters the selected deck in %s',async lang=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);useAppStore.setState({...useAppStore.getInitialState(),lang,activeProject:'both',planMode:'base_2019',chooserOpen:false});
  const rootEl=document.body.appendChild(document.createElement('div')),root=createRoot(rootEl);
  rootEl.className='explore-panes';
  try{
    const draw=()=>h(DeckStudy.Provider,{value:{index,error:false,retry:()=>{}}},h(ApartmentPlots,{p1961:projects[0],p1960:projects[1],isMobile:lang==='he'}));
    await act(async()=>{root.render(draw());});
    const plot=projects[0].plots[0],map=deckGroup(index,'1961','base_2019')!;
    const partial=plot.apartments.filter(a=>seaClass(map.get(a.id)!)==='partial').length;
    expect(rootEl.querySelector('.plot-sea-score')?.textContent).toContain(`${partial} ${lang==='he'?'חלקיות':'partial'}`);
    await act(async()=>{rootEl.querySelectorAll<HTMLButtonElement>('.apt-views-switch button')[1].click();});
    await act(async()=>{await vi.dynamicImportSettled();});
    const filters=rootEl.querySelectorAll<HTMLSelectElement>('select'), results=()=>rootEl.querySelectorAll<HTMLButtonElement>('.shortlist-pov');
    const options=filters[0].options,counts=(scope:'both'|'1961')=>{
      const eligible=rankSlots(projects,scope,'base_2019',index,base);
      for(const [key,min] of [['all',0],['any',1],['partial',2],['clear',5]] as const){
        expect([...options].find(o=>o.value===key)?.textContent).toContain(`(${eligible.filter(r=>r.view.clear>=min).length})`);
      }
    };
    counts('both');act(()=>useAppStore.getState().setActiveProject('1961'));counts('1961');
    act(()=>{filters[0].value='any';filters[0].dispatchEvent(new Event('change',{bubbles:true}));});
    const any=rankSlots(projects,'1961','base_2019',index,{...base,sea:'any'});
    expect(results().length).toBe(Math.min(24,any.length));expect(any.some(r=>r.view.clear===1)).toBe(true);
    expect(rootEl.querySelector('.apt-shortlist [role=status]')?.textContent).toContain(String(any.length));
    act(()=>useAppStore.getState().setActiveProject('both'));
    act(()=>{filters[0].value='clear';filters[0].dispatchEvent(new Event('change',{bubbles:true}));});
    const expected=rankSlots(projects,'both','base_2019',index,{...base,sea:'clear'});
    expect(results().length).toBe(Math.min(expected.length,24));
    act(()=>{filters[0].value='partial';filters[0].dispatchEvent(new Event('change',{bubbles:true}));});
    const top=rankSlots(projects,'both','base_2019',index,{...base,sea:'partial'})[0];
    rootEl.scrollTop=224;
    await act(async()=>{results()[0].click();});await act(async()=>{await vi.dynamicImportSettled();});
    expect(useAppStore.getState()).toMatchObject({selectedPlot:top.apt.plot,selectedBuildingCode:top.apt.building,selectedAptId:top.apt.id,cameraPreset:'balcony_west'});
    act(()=>{useAppStore.getState().setCameraPreset('west_uphill');});
    const timeline=rootEl.querySelector('.deck-sun')!;
    expect(timeline.querySelector('b')!.textContent).toContain(String(top.view.winterQuarters/4));
    expect(timeline.querySelectorAll('.deck-sun-strip i[data-lit=true]').length).toBe(top.view.winterQuarters);
    act(()=>timeline.querySelectorAll('button')[1].click());
    expect(timeline.querySelector('b')!.textContent).toContain(String(top.view.summerQuarters/4));
    expect(rootEl.querySelectorAll('.slot-score').length).toBeGreaterThan(0);
    rootEl.scrollTop=0;act(()=>rootEl.querySelector<HTMLButtonElement>('.back-results')!.click());
    expect(rootEl.scrollTop).toBe(224);
    expect(filters[0].value).toBe('partial');
    expect((document.activeElement as HTMLElement).dataset.resultId).toBe(top.apt.id);
    act(()=>{useAppStore.getState().selectPlotFromScene(top.apt.plot);});
    if(lang==='he')act(()=>useAppStore.getState().setSheetSnap('half'));
    await act(async()=>rootEl.querySelectorAll<HTMLButtonElement>('.apt-views-switch button')[1].click());
    expect(rootEl.querySelector('.apt-shortlist')).not.toBeNull();
    act(()=>useAppStore.getState().selectPlotFromScene(top.apt.plot)); // same badge, already selected
    expect(rootEl.querySelector('.plot-inspector')).not.toBeNull();
  }finally{act(()=>root.unmount());rootEl.remove();}
});
