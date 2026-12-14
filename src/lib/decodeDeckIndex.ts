import { seaClass, WATER_DEPTHS, type DeckIndex, type DeckView, type ViewKey, type WaterBand } from './apartmentViews';
import type { Project1961Data } from '../types';
import {solarAngles} from './solar';

const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const int=(x:unknown,max:number):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=max;
const invalid=():never=>{throw new Error('Apartment study does not match the loaded buildings');};
const fields=['clear','city','terrain','planned','trees','primary_kind','future_hits','plan_indices',
  'sun_s_quarters','sun_w_quarters','sun_s_mask','sun_w_mask','primary_source','verdict',
  'water_classes','vertical_run','summer_96','winter_96','summer_beams_96','winter_beams_96'];

function decodeBand(text:string):WaterBand {
  const kinds=Array.from(text,Number);
  let start=0, best=0, bestStart:number|null=null, denseClear=0, sevenClear=0;
  for(let i=0;i<kinds.length;i++){
    if(kinds[i]!==0){start=i+1;continue;}
    denseClear++; if(i%8===0)sevenClear++;
    // Keep the first of equal widest runs; one clear sample alone occupies no angular width.
    if(i-start>best){best=i-start;bestStart=start-24;}
  }
  const complete=!kinds.includes(4);
  return {kinds,complete,denseClear,sevenClear,spanDeg:complete?best:null,spanStartDeg:complete?bestStart:null,
    spanEndDeg:complete&&bestStart!==null?bestStart+best:null};
}

function decodeWater(text:unknown,run:unknown,counts:number[]) {
  if(typeof text!=='string'||text.length!==147||/[^0-4]/.test(text))return invalid();
  const water={60:decodeBand(text.slice(0,49)),250:decodeBand(text.slice(49,98)),500:decodeBand(text.slice(98))};
  const seven=water[60].kinds.filter((_,i)=>i%8===0);
  if(counts.some((n,c)=>seven.filter(k=>k===c).length!==n))return invalid();
  let verticalDeg:number|null=null, verticalBearingDeg:number|null=null, verticalFromM:number|null=null, verticalToM:number|null=null;
  if(run!==null){
    if(!Array.isArray(run)||run.length!==4||!int(run[0],90000)||text.includes('4'))return invalid();
    const [millideg,b,lo,hi]=run;
    verticalDeg=millideg/1000;
    if(!(millideg===0&&b===null&&lo===null&&hi===null)){
      if(!int(b,48)||!int(lo,44)||!int(hi,44)||lo>=hi)return invalid();
      verticalBearingDeg=b-24;verticalFromM=60+10*lo;verticalToM=60+10*hi;
      for(const depth of WATER_DEPTHS)
        if(depth>=verticalFromM&&depth<=verticalToM&&water[depth].kinds[b]!==0)return invalid();
    }
  }
  return {water,verticalDeg,verticalBearingDeg,verticalFromM,verticalToM};
}

const daylight=(s:'summer'|'winter')=>Array.from({length:96},(_,q)=>solarAngles(s,q/4).altitudeDeg>.5);
const eligible={summer:daylight('summer'),winter:daylight('winter')};
function decodeExposure(season:'summer'|'winter',base:unknown,alternative:unknown,quarters:number,legacy:number) {
  const decode=(mask:unknown)=>{
    if(typeof mask!=='string'||mask.length!==24||/[^a-f0-9]/.test(mask))return invalid();
    return Array.from({length:96},(_,q)=>Boolean(parseInt(mask[23-(q>>2)],16)&(1<<(q%4))));
  };
  const baseline=decode(base), beams=decode(alternative);
  if(baseline.filter(Boolean).length!==quarters||baseline.some((lit,q)=>lit&&!eligible[season][q]||beams[q]&&!lit
    ||q>=24&&q<80&&q%2===0&&lit!==Boolean(legacy&(1<<((q-24)/2)))))return invalid();
  return {baseline,beams,baselineHours:quarters/4,beamsHours:beams.filter(Boolean).length/4};
}

export function decodeDeckIndex(raw:unknown,projects:readonly Project1961Data[]):DeckIndex {
  if(!object(raw)||raw.v!==2||!Array.isArray(raw.fields)||raw.fields.length!==fields.length||!raw.fields.every((x,i)=>x===fields[i])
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
        const [clear,city,terrain,planned,trees,primary,futureHits,ids,summerQuarters,winterQuarters,summerMask,winterMask,
          source,verdict,water,vertical,baseS,baseW,beamsS,beamsW]=r;
        const hits=clear+city+terrain+planned, largest=Math.max(city,terrain,planned);
        if(![clear,city,terrain,planned,trees,futureHits].every(x=>int(x,7))||!int(primary,4)
          ||hits>7||primary!==(hits<7?4:!largest?0:terrain===largest?2:planned===largest?3:1)||trees>clear||futureHits>clear
          ||verdict!==seaClass({clear,city,terrain,planned})
          ||(primary===0?source!==null:typeof source!=='string'||!source.trim())
          ||!Array.isArray(ids)||!ids.every((x,i)=>int(x,plans.length-1)&&(!i||x>ids[i-1]))
          ||(futureHits===0)!==(ids.length===0)||!int(summerQuarters,96)||!int(winterQuarters,96)
          ||!int(summerMask,0xfffffff)||!int(winterMask,0xfffffff))return invalid();
        map.set(apt.id,{clear,city,terrain,planned,trees,primary,source,futureHits,plans:ids.map(i=>plans[i]),
          summerQuarters,winterQuarters,summerMask,winterMask,...decodeWater(water,vertical,[clear,city,terrain,planned]),
          solar:{summer:decodeExposure('summer',baseS,beamsS,summerQuarters,summerMask),
            winter:decodeExposure('winter',baseW,beamsW,winterQuarters,winterMask)}});
      }
      if(!map.size||Object.keys(rows).length!==map.size)return invalid();
      result[k]=map;
    }
  }
  if(Object.keys(result).length!==4||Object.keys(raw.cohorts).length!==4)return invalid();
  return result as DeckIndex; // all four distinct project/variant maps filled above
}
