import {lazy,Suspense,useEffect,useState} from 'react';
import type {Project1961Data} from '../types';
import { useAppStore } from '../store/useAppStore';
import { PlotPicker } from './PlotPicker';

const Shortlist=lazy(()=>import('./ApartmentShortlist'));
const PlotInspectorCard=lazy(()=>import('./PlotInspectorCard').then(m=>({default:m.PlotInspectorCard})));
export function ApartmentPlots(props:{p1961:Project1961Data;p1960:Project1961Data;isMobile:boolean}){
  const he=useAppStore(s=>s.lang==='he'),plot=useAppStore(s=>s.selectedPlot);
  const peek=useAppStore(s=>s.sheetSnap==='peek')&&props.isMobile&&!!plot;
  const [ranked,setRanked]=useState(false);
  useEffect(()=>useAppStore.subscribe((s,prev)=>{
    if(s.selectedPlot!==prev.selectedPlot||s.selectedAptId!==prev.selectedAptId||s.selectedBuildingCode!==prev.selectedBuildingCode||
      (s.sheetSnap==='peek'&&prev.sheetSnap!==s.sheetSnap))setRanked(false);
  }),[]);
  return <>
    {!peek&&<div className="segmented apt-views-switch" role="group" aria-label={he?'עיון בדירות':'Browse apartments'}>
      <button type="button" aria-pressed={!ranked} onClick={()=>setRanked(false)}>{he?'לפי מגרש':'By plot'}</button>
      <button type="button" aria-pressed={ranked} onClick={()=>{
        const s=useAppStore.getState();if(s.sheetSnap==='peek')s.setSheetSnap('half');
        setRanked(true);
      }}>{he?'דירוג דירות':'Rank apartments'}</button>
    </div>}
    <Suspense fallback={<p role="status">{he?'טוען…':'Loading…'}</p>}>{ranked&&!peek?<Shortlist {...props} onChoose={()=>setRanked(false)}/>:
      plot?<PlotInspectorCard {...props}/>:<PlotPicker {...props}/>}</Suspense>
  </>;
}
