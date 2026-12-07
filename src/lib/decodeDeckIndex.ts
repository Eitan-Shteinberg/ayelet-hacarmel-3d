import { seaClass, type DeckIndex, type DeckView, type ViewKey } from './apartmentViews';
import type { Project1961Data } from '../types';

const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const int=(x:unknown,max:number):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=max;
const invalid=():never=>{throw new Error('Apartment study does not match the loaded buildings');};
const fields=['clear','city','terrain','planned','trees','primary_kind','future_hits','plan_indices',
  'sun_s_quarters','sun_w_quarters','sun_s_mask','sun_w_mask','primary_source','verdict'];
export function decodeDeckIndex(raw:unknown,projects:readonly Project1961Data[]):DeckIndex {
  if(!object(raw)||raw.v!==1||!Array.isArray(raw.fields)||raw.fields.length!==fields.length||!raw.fields.every((x,i)=>x===fields[i])
    ||!Array.isArray(raw.plans)||!raw.plans.every((s):s is string=>typeof s==='string'&&s.length>0)
    ||new Set(raw.plans).size!==raw.plans.length||!object(raw.cohorts))return invalid();
  const plans:string[]=raw.plans;
  const result:Partial<DeckIndex>={};
  for(const p of projects){
    if(p.lottery_id!=='1960'&&p.lottery_id!=='1961')return invalid();
    for(const variant of ['base','alternate'] as const){
      const k:ViewKey=`${p.lottery_id}_${variant}`;
      const rows=raw.cohorts[k], plots=variant==='base'?p.plots:p.sheves_scenario?.plots;
      if(!plots||!object(rows)||result[k])return invalid();
      const map=new Map<string,DeckView>();
      for(const plot of plots)for(const apt of plot.apartments){
        const r=rows[apt.id];
        if(!Array.isArray(r)||r.length!==fields.length||map.has(apt.id))return invalid();
        const [clear,city,terrain,planned,trees,primary,futureHits,ids,summerQuarters,winterQuarters,summerMask,winterMask,source,verdict]=r;
        const hits=clear+city+terrain+planned, largest=Math.max(city,terrain,planned);
        if(![clear,city,terrain,planned,trees,futureHits].every(x=>int(x,7))||!int(primary,4)
          ||hits>7||primary!==(hits<7?4:!largest?0:terrain===largest?2:planned===largest?3:1)||trees>clear||futureHits>clear
          ||verdict!==seaClass({clear,city,terrain,planned})
          ||(primary===0?source!==null:typeof source!=='string'||!source.trim())
          ||!Array.isArray(ids)||!ids.every(x=>int(x,plans.length-1))||new Set(ids).size!==ids.length
          ||(futureHits===0)!==(ids.length===0)||!int(summerQuarters,96)||!int(winterQuarters,96)
          ||!int(summerMask,0xfffffff)||!int(winterMask,0xfffffff))return invalid();
        map.set(apt.id,{clear,city,terrain,planned,trees,primary,source,futureHits,plans:ids.map(i=>plans[i]),
          summerQuarters,winterQuarters,summerMask,winterMask});
      }
      if(!map.size||Object.keys(rows).length!==map.size)return invalid();
      result[k]=map;
    }
  }
  if(Object.keys(result).length!==4||Object.keys(raw.cohorts).length!==4)return invalid();
  return result as DeckIndex; // all four distinct project/variant maps filled above
}
