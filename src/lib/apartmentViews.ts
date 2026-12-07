import { createContext, useContext, useEffect, useState } from 'react';
import type { PlanMode, Project1961Data } from '../types';

export type ViewKey = `${'1960'|'1961'}_${'base'|'alternate'}`;
export interface DeckView {
  clear:number; city:number; terrain:number; planned:number; trees:number; primary:number; source:string|null;
  futureHits:number; plans:string[]; summerQuarters:number; winterQuarters:number; summerMask:number; winterMask:number;
}
export type DeckIndex = Record<ViewKey,Map<string,DeckView>>;
type Study = {index:DeckIndex|null; error:boolean; retry:()=>void};
export const DeckStudy = createContext<Study>({index:null,error:false,retry:()=>{}});
export const useDeckStudy=()=>useContext(DeckStudy);
export function deckGroup(index:DeckIndex|null,project:string,plan:PlanMode) {
  if(project!=='1961'&&project!=='1960')return undefined;
  return index?.[`${project}_${plan==='base_2019'?'base':'alternate'}`];
}
export function seaClass(s:Pick<DeckView,'clear'|'city'|'terrain'|'planned'>) {
  return s.clear+s.city+s.terrain+s.planned!==7?'unknown':s.clear>=5?'clear':s.clear>=2?'partial':'blocked';
}

/** One optional transfer for all cohorts. Failure never blocks the plots, or becomes a zero score. */
export function useLoadDeckStudy(enabled:boolean,a:Project1961Data|null,b:Project1961Data|null):Study {
  const [index,setIndex]=useState<DeckIndex|null>(null),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!enabled||index||!a||!b)return;
    const c=new AbortController();setError(false);
    void Promise.resolve().then(async()=>{
      if(c.signal.aborted)return;
      const [response,{decodeDeckIndex}]=await Promise.all([
        fetch(`${import.meta.env.BASE_URL}data/apartment-views.json`,{signal:c.signal}),import('./decodeDeckIndex')]);
      if(!response.ok)throw new Error(`apartment-views.json HTTP ${response.status}`);
      const parsed=decodeDeckIndex(await response.json(),[a,b]);
      if(!c.signal.aborted)setIndex(parsed);
    }).catch(e=>{if(!c.signal.aborted){console.warn('Apartment study unavailable',e);setError(true);}});
    return ()=>c.abort();
  },[enabled,index,a,b,attempt]);
  return {index,error,retry:()=>setAttempt(n=>n+1)};
}
