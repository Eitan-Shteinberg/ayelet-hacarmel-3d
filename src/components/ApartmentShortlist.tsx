import { useMemo, useState } from 'react';
import { deckGroup, useDeckStudy, type DeckIndex, type DeckView } from '../lib/apartmentViews';
import type { ApartmentSlot, PlanMode, Project1961Data, ProjectScope } from '../types';
import { useAppStore } from '../store/useAppStore';
import { usePlanningRecords } from '../lib/approvedNearby';
import { sevenOpen,slotIdentity,WATER_DISTANCES,type WaterDistance } from '../lib/deckReading';
import { PinDeck,PinnedDecks } from './PinnedDecks';

type Order='sea'|'elevation'|'winter'|'plot';
const seaThresholds={all:0,any:1,partial:2,clear:5} as const;
interface Filters {sea:keyof typeof seaThresholds;low:boolean;floor:number;order:Order;distance?:WaterDistance}
type Candidate={project:string;apt:ApartmentSlot;view:DeckView};
const contextLabels:Record<string,[string,string]>={
  'terrain-site-proposed':['proposed ground','קרקע מוצעת'], 'terrain-regional':['regional ground','קרקע אזורית'],
  roundabouts:['roundabout','כיכר'], 'retaining-walls':['retaining wall','קיר תומך'],
  'buildings-planned-other':['neighboring development','בינוי סמוך מתוכנן'], 'buildings-public':['public building','מבנה ציבור'],
};
function obstruction(view:DeckView,he:boolean) {
  if(!view.source)return he?'ללא':'none';
  const known=contextLabels[view.source];if(known)return known[he?1:0];
  if(view.primary===1)return <>{he?'מבנה עיר':'City building'} <bdi>{view.source}</bdi></>;
  if(view.primary===3)return <>{he?'בניין מתוכנן':'Planned building'} <bdi>{view.source.replace(/^project/,'')}</bdi></>;
  return he?'לא ידוע':'unknown';
}
export function rankSlots(projects:Project1961Data[],scope:ProjectScope,plan:PlanMode,index:DeckIndex,filter:Filters) {
  const rows:Candidate[]=[];
  for(const p of projects){
    if(scope!=='both'&&scope!==p.lottery_id)continue;
    const group=deckGroup(index,p.lottery_id,plan);
    for(const plot of p.plots)for(const apt of plot.apartments){
      const v=group?.get(apt.id);
      const count=v&&sevenOpen(v,filter.distance??60);
      if(!v||count==null||apt.floor<filter.floor||count<seaThresholds[filter.sea]
        ||(filter.low&&(!v.clear||v.futureHits!==0)))continue;
      rows.push({project:p.lottery_id,apt,view:v});
    }
  }
  const bySlot=(a:Candidate,b:Candidate)=>Number(a.apt.plot)-Number(b.apt.plot)||a.apt.floor-b.apt.floor||
    a.apt.building.localeCompare(b.apt.building)||a.apt.id.localeCompare(b.apt.id);
  return rows.sort((a,b)=>(filter.order==='sea'?sevenOpen(b.view,filter.distance??60)!-sevenOpen(a.view,filter.distance??60)!:filter.order==='winter'?b.view.winterQuarters-a.view.winterQuarters:
    filter.order==='elevation'?b.apt.eye_height_asl_m-a.apt.eye_height_asl_m:0)||bySlot(a,b));
}

export default function ApartmentShortlist({p1961,p1960,onChoose}:{p1961:Project1961Data;p1960:Project1961Data;onChoose:(aptId:string)=>void}) {
  const s=useAppStore.getState, he=useAppStore(x=>x.lang==='he'),scope=useAppStore(x=>x.activeProject),plan=useAppStore(x=>x.planMode);
  const risk=useAppStore(x=>x.futureSightlineRisk), {index,error,retry}=useDeckStudy();
  const records=usePlanningRecords(s=>risk?s.data:null);
  const [sea,setSea]=useState<Filters['sea']>('all'),[order,setOrder]=useState<Order>('sea'),[floor,setFloor]=useState(''),
    [low,setLow]=useState(false),[limit,setLimit]=useState(24),[distance,setDistance]=useState<WaterDistance>(60);
  const candidates=useMemo(()=>index?rankSlots([p1961,p1960],scope,plan,index,{distance,sea:'all',order,floor:Number(floor)||0,low:risk&&low}):[],
    [index,p1961,p1960,scope,plan,order,floor,low,risk,distance]);
  const matching=(key:Filters['sea'])=>candidates.filter(r=>sevenOpen(r.view,distance)!>=seaThresholds[key]);
  const rows=matching(sea), count=(key:Filters['sea'])=>index?` (${matching(key).length})`:'';
  function choose(apt:ApartmentSlot,balcony:boolean){
    onChoose(apt.id);s().selectPlot(apt.plot,apt.id);s().selectBuildingCode(apt.building);
    if(balcony){s().setTerrainMode('proposed');s().selectApt(apt.id,true);}
  }
  return <section className="apt-shortlist">
    <h2>{he?'השוואת מבטים מהמודל':'Compare modeled views'}</h2>
    <small>{he?'תרחיש':'Scenario'}: {plan==='base_2019'?(he?'בסיס 2019':'2019 base'):(he?'חלופת 2026 להמחשה':'Illustrative 2026 alternative')} · {scope==='both'?(he?'שני הפרויקטים':'Both projects'):scope}</small>
    <p>{he?'ההשוואה מתייחסת למרפסות הממודלות בתרחיש הפעיל, עם כל שכבות הבינוי. שבע דגימות מים סמוך לחוף אינן הבטחה לנוף או היתר בנייה.':
      'Compare modeled decks in the active scenario with all building layers. Seven nearshore samples are not a guaranteed view or a final permit.'}</p>
    <PinnedDecks plots={[...p1961.plots,...p1960.plots]}/>
    <div className="segmented" role="group" aria-label={he?'מרחק המים מהחוף':'Water distance past shore'}>{WATER_DISTANCES.map(m=><button type="button"
      key={m} aria-pressed={distance===m} onClick={()=>{setDistance(m);setLimit(24);}}>{m} m</button>)}</div>
    <div className="shortlist-filters">
      <label>{he?'מבט לים':'Sea view'}<select value={sea} onChange={e=>{setSea(e.target.value as Filters['sea']);setLimit(24);}}>
        <option value="all">{he?'הכול':'All'}{count('all')}</option>
        <option value="any">{he?'כל מבט לים':'Any sea view'} · 1–7/7{count('any')}</option>
        <option value="partial">{he?'חלקי ומעלה':'Partial or better'} · 2–7/7{count('partial')}</option>
        <option value="clear">{he?'פתוח':'Clear'} · 5–7/7{count('clear')}</option>
      </select></label>
      <label>{he?'קומה מינימלית':'Minimum floor'}<input type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={floor}
        onChange={e=>{setFloor(e.target.value===''?'':String(Math.max(0,Math.ceil(e.target.valueAsNumber||0))));setLimit(24);}}/></label>
      <label>{he?'מיון לפי':'Sort by'}<select value={order} onChange={e=>{setOrder(e.target.value as Order);setLimit(24);}}>
        <option value="sea">{he?'מבט לים':'Best sea view'}</option><option value="elevation">{he?'גובה העין מעל הים':'Highest eye elevation'}</option>
        <option value="winter">{he?'שמש חורף':'Most winter sun'}</option><option value="plot">{he?'מגרש וקומה':'Plot & floor'}</option>
      </select></label>
    </div>
    <label className="shortlist-check"><input type="checkbox" checked={risk} onChange={e=>{
      s().setFutureSightlineRisk(e.target.checked);if(!e.target.checked)setLow(false);
    }}/>{he?'בדיקת סיכון מתכניות עתידיות':'Check future skyline risk'}</label>
    <label className="shortlist-check"><input type="checkbox" checked={risk&&low} onChange={e=>{
      if(e.target.checked&&!risk)s().setFutureSightlineRisk(true);setLow(e.target.checked);setLimit(24);
    }}/>{he?'לפחות דגימה פתוחה ב־60 מ׳ וללא חצייה בתכניות שנבדקו בלבד':'At least one open 60 m sample and no crossing in the checked plans'}</label>
    {!index?<p role="status">{error?(he?'טעינת השוואת המבטים נכשלה.':'View comparison could not load.'):(he?'טוען את השוואת המבטים…':'Loading modeled views…')}
      {error&&<button type="button" onClick={retry}>{he?'נסו שוב':'Retry'}</button>}</p>:<>
      <p role="status">{rows.length} {he?'דירות בתרחיש שנבחר':'slots in this scenario and selection'}</p>
      {rows.length===0&&<p>{he?'אין דירות המתאימות למסננים האלה. נסו רף נמוך יותר או קטגוריית ים אחרת.':
        'No slots meet these filters. Try a lower floor or a different sea-view category.'}</p>}
      <ol className="shortlist-results">{rows.slice(0,limit).map(({apt,view,project})=>
        <li key={`${project}:${apt.id}`}>
          <button type="button" data-result-id={apt.id} onClick={()=>choose(apt,false)} className="shortlist-slot">
            <b>{slotIdentity(apt,plan,he?'he':'en')}</b><small>{he?'גובה עין':'Eye'} <bdi>{apt.eye_height_asl_m.toFixed(1)} m</bdi></small>
            <span><bdi>{sevenOpen(view,distance)}/7 · {distance} m</bdi> {he?'לים':'to water'} · {he?'שמש חורף':'Winter sun'} <bdi>{view.winterQuarters/4} h</bdi></span>
            {risk&&<small>{he?'חציות של מעטפת עתידית':'Open samples crossing a future envelope'}: {view.futureHits}
              {view.plans.map(id=><span key={id}> · {records?.statutory.find(p=>p.plan===id)?.name[he?'he':'en']} <bdi>{id}</bdi></span>)}</small>}
            <small>{he?'חסימה עיקרית ב־60 מ׳':'Main nearshore obstruction (60 m)'}: {obstruction(view,he)} · {he?'צמרות בנתיב פתוח':'Open samples with crowns'}: {view.trees}</small>
          </button>
          <button type="button" className="shortlist-pov" aria-label={`${he?'מבט מהמרפסת':'Balcony view'}: ${he?apt.label_he:apt.label_en}`}
            onClick={()=>choose(apt,true)}>{he?'מרפסת':'Balcony'}</button>
          <PinDeck apt={apt}/>
        </li>)}</ol>
      {limit<rows.length&&<button type="button" className="panel-action" onClick={()=>setLimit(n=>n+24)}>{he?'הצגת דירות נוספות':'Show more apartments'}</button>}
    </>}
  </section>;
}
