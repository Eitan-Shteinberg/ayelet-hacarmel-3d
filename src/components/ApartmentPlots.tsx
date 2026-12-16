import {lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Project1961Data} from '../types';
import { useAppStore } from '../store/useAppStore';
import { PlotPicker } from './PlotPicker';
import {StudyPanelBoundary,StudyPanelPending} from './StudyPanelLoad';

export function ApartmentPlots(props:{p1961:Project1961Data;p1960:Project1961Data;isMobile:boolean}){
  const he=useAppStore(s=>s.lang==='he'),plot=useAppStore(s=>s.selectedPlot);
  const peek=useAppStore(s=>s.sheetSnap==='peek')&&props.isMobile&&!!plot;
  const [ranked,setRanked]=useState(false);
  const [visited,setVisited]=useState(false),[fromResults,setFromResults]=useState(false);
  const [attempt,setAttempt]=useState(0),retry=()=>setAttempt(n=>n+1);
  const [Shortlist,PlotInspectorCard]=useMemo(()=>[lazy(()=>import('./ApartmentShortlist')),
    lazy(()=>import('./PlotInspectorCard').then(m=>({default:m.PlotInspectorCard})))] as const,[attempt]);
  const wrapper=useRef<HTMLDivElement>(null), anchor=useRef({id:'',top:0});
  const returnToResults=()=>{
    const s=useAppStore.getState();
    if(s.sheetSnap==='peek')s.setSheetSnap('half');
    setVisited(true);setRanked(true);setFromResults(false);
  };
  useLayoutEffect(()=>{
    if(!ranked||!anchor.current.id)return;
    const pane=wrapper.current?.closest('.explore-panes');
    if(pane)pane.scrollTop=anchor.current.top;
    const row=Array.from(wrapper.current?.querySelectorAll<HTMLButtonElement>('[data-result-id]')??[])
      .find(el=>el.dataset.resultId===anchor.current.id);
    row?.focus({preventScroll:true});
  },[ranked]);
  useEffect(()=>useAppStore.subscribe((s,prev)=>{
    if(s.selectedPlot!==prev.selectedPlot||s.selectedAptId!==prev.selectedAptId||s.selectedBuildingCode!==prev.selectedBuildingCode||
      (s.sheetSnap==='peek'&&prev.sheetSnap!==s.sheetSnap))setRanked(false);
  }),[]);
  return <div ref={wrapper} onKeyDown={e=>{
    if(e.key==='Escape'&&fromResults&&!ranked&&!e.defaultPrevented){
      e.preventDefault();e.stopPropagation();returnToResults();
    }
  }}>
    {fromResults&&!ranked&&!peek&&<button type="button" className="back-results" onClick={returnToResults}>
      {he?'חזרה לתוצאות':'Back to results'}</button>}
    {!peek&&<div className="segmented apt-views-switch" role="group" aria-label={he?'עיון בדירות':'Browse apartments'}>
      <button type="button" aria-pressed={!ranked} onClick={()=>setRanked(false)}>{he?'לפי מגרש':'By plot'}</button>
      <button type="button" aria-pressed={ranked} onClick={returnToResults}>{he?'השוואת מבטים מהמודל':'Compare modeled views'}</button>
    </div>}
    <StudyPanelBoundary key={attempt} he={he} retry={retry}>
    {visited&&<div hidden={!ranked||peek}><Suspense fallback={<StudyPanelPending he={he} retry={retry}/>}>
      <Shortlist {...props} onChoose={id=>{anchor.current={id,top:wrapper.current?.closest('.explore-panes')?.scrollTop??0};
        setFromResults(true);setRanked(false);}}/></Suspense></div>}
    {(!ranked||peek)&&<Suspense fallback={<StudyPanelPending he={he} retry={retry}/>}>
      {plot?<PlotInspectorCard {...props}/>:<PlotPicker {...props}/>}</Suspense>}
    </StudyPanelBoundary>
  </div>;
}
