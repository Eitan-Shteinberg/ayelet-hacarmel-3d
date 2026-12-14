import type {ApartmentSlot,Language,PlanMode} from '../types';
import {WATER_DEPTHS,type DeckView,type WaterDepth} from './apartmentViews';
import {inferProjectForPlot} from './geo';

export const WATER_DISTANCES=WATER_DEPTHS;
export type WaterDistance=WaterDepth;
export function sevenOpen(view:DeckView, distance:WaterDistance):number|null {
  const band=view.water[distance];
  return band.kinds.some((k,i)=>i%8===0&&k===4)?null:band.sevenClear;
}
export function scenarioName(plot:string,plan:PlanMode,lang:Language) {
  if(plan==='base_2019')return lang==='he'?'בסיס סטטוטורי 2019':'2019 statutory base';
  return inferProjectForPlot(plot)==='1960'?(lang==='he'?'דיווח מקדמי 2026':'2026 preliminary filing'):
    (lang==='he'?'חלופה להמחשה 2026':'2026 illustrative alternative');
}
export function slotIdentity(a:ApartmentSlot,plan:PlanMode,lang:Language){
  const he=lang==='he',wing=(he?{N:'צפון',C:'מרכז',S:'דרום',full:'קומה מלאה'}:{N:'North',C:'Center',S:'South',full:'Full floor'})[a.wing];
  return `${inferProjectForPlot(a.plot)} · ${he?'מגרש':'Plot'} ${a.plot} · ${he?'קומה':'Floor'} ${a.floor} · ${he?'בניין':'Building'} ${a.building} · ${wing} · ${scenarioName(a.plot,plan,lang)}`;
}
export function waterChange(first:DeckView,second:DeckView,depth:WaterDistance) {
  let revealed=0,obscured=0,unknown=0;
  const b=second.water[depth].kinds;
  first.water[depth].kinds.forEach((v,i)=>{
    if(v===4||b[i]===4)unknown++;
    else if(v===0&&b[i]!==0)obscured++;
    else if(v!==0&&b[i]===0)revealed++;
  });
  return {revealed,obscured,unknown};
}
