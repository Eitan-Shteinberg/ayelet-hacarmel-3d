import { createContext, useContext, useEffect, useState } from 'react';
import type { PlanMode, Project1961Data } from '../types';
import { fetchJsonWithRetry } from './fetchRetry';
import {seaCategory} from './seaCategory';

export type ViewKey = `${'1960'|'1961'}_${'base'|'alternate'}`;
export const WATER_DEPTHS = [60,250,500] as const;
export type WaterDepth = typeof WATER_DEPTHS[number];
export interface WaterBand {
  /** 49 offsets (-24..24°), matching nearshoreTarget: compass = 270 − plot angle − offset.
   * Looking outward, positive offsets are on the left. 0 clear, 1 city, 2 terrain, 3 planned, 4 unknown. */
  kinds: number[];
  sevenClear:number; denseClear:number; complete:boolean;
  /** Width between outer sample centers; null if incomplete; zero for no adjacent clear pair. */
  spanDeg:number|null; spanStartDeg:number|null; spanEndDeg:number|null;
}
export type DeckSolar = Record<'summer'|'winter',{baseline:boolean[]; beams:boolean[]; baselineHours:number; beamsHours:number}>;
export interface DeckView {
  clear:number; city:number; terrain:number; planned:number; trees:number; primary:number; source:string|null;
  futureHits:number; plans:string[]; summerQuarters:number; winterQuarters:number; summerMask:number; winterMask:number;
  water:Record<WaterDepth,WaterBand>;
  /** Widest adjacent clear vertical run on any one bearing, sampled every 10 m between 60 and 500 m. */
  verticalDeg:number|null; verticalBearingDeg:number|null; verticalFromM:number|null; verticalToM:number|null;
  /** Local quarter-hour instants indexed from midnight, not interpolated intervals. */
  solar:DeckSolar;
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
  return s.clear+s.city+s.terrain+s.planned!==7?'unknown':seaCategory(s.clear);
}

/** One optional transfer for all cohorts. Failure never blocks the plots, or becomes a zero score. */
export function useLoadDeckStudy(enabled:boolean,a:Project1961Data|null,b:Project1961Data|null):Study {
  const [index,setIndex]=useState<DeckIndex|null>(null),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!enabled||index||!a||!b)return;
    const c=new AbortController();setError(false);
    void Promise.resolve().then(async()=>{
      if(c.signal.aborted)return;
      const [raw,{decodeDeckIndex}]=await Promise.all([
        fetchJsonWithRetry(`${import.meta.env.BASE_URL}data/apartment-views.json`,{signal:c.signal,cache:'no-cache'}),import('./decodeDeckIndex')]);
      const parsed=decodeDeckIndex(raw,[a,b]);
      if(!c.signal.aborted)setIndex(parsed);
    }).catch(e=>{if(!c.signal.aborted){console.warn('Apartment study unavailable',e);setError(true);}});
    return ()=>c.abort();
  },[enabled,index,a,b,attempt]);
  return {index,error,retry:()=>setAttempt(n=>n+1)};
}
