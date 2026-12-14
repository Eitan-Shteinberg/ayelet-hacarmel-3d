import {useState} from 'react';
import {deckGroup,useDeckStudy,type DeckView} from '../lib/apartmentViews';
import {sevenOpen,waterChange,WATER_DISTANCES} from '../lib/deckReading';
import {inferProjectForPlot} from '../lib/geo';
import {useAppStore} from '../store/useAppStore';
import type {ApartmentSlot,Plot1961} from '../types';

const kindNames={en:['water','city building','terrain','planned structure','outside verified coverage'],
  he:['מים','מבנה עירוני','תבליט','בינוי מתוכנן','מחוץ לכיסוי מאומת']};

/** Fixed scenario analysis; deliberately independent of live visibility toggles and gaze. */
export function DeckWaterStudy({plot,aptId,compact=false}:{plot:string;aptId:string;compact?:boolean}) {
  const lang=useAppStore(s=>s.lang),plan=useAppStore(s=>s.planMode),he=lang==='he';
  const {index,error,retry}=useDeckStudy(),view=deckGroup(index,inferProjectForPlot(plot),plan)?.get(aptId);
  const [offset,setOffset]=useState(0),[details,setDetails]=useState(false);
  if(!view)return <small role="status">{he?'נתוני הים במודל המלא אינם זמינים כרגע.':'Full-scene water study not available yet.'}
    {error&&<button type="button" onClick={retry}>{he?'נסו שוב':'Retry'}</button>}</small>;
  return <section className="water-study" data-compact={compact} aria-label={he?'מים במודל המלא':'Full-scene water study'}>
    <strong>{he?'מבט לים · המודל המלא':'Water view · full scene'}</strong>
    <div className="water-totals">{WATER_DISTANCES.map(m=><span key={m}>
      <small><bdi>{m} m</bdi></small><bdi>{sevenOpen(view,m)??'?'}/7</bdi>
    </span>)}</div>
    <small>{he?'מרחק מהחוף לאורך הקרן; 60 מ׳ היא בדיקת החוף המקורית. לא אחוז משטח הנוף.':
      'Distance past the shore along each ray; 60 m is the original nearshore check. Counts are not a percentage of the view.'}</small>
    <details open={details} onToggle={e=>setDetails(e.currentTarget.open)}>
      <summary>{he?'פערים ב־49 כיוונים':'Gaps across 49 directions'}</summary>
      {details&&<>
        <p>{he?'גררו לבחירת כיוון; כל סימן הוא דגימה בהפרש מעלה.':'Choose a direction; each mark is one sample, one degree apart.'}</p>
        <label>{he?'זווית מהמבט מערבה (ימינה = חיובי)':'Bearing from deck center (right is positive)'} · <bdi>{offset}°</bdi>
          <input type="range" dir="ltr" min="-24" max="24" step="1" value={offset} onChange={e=>setOffset(Number(e.target.value))}/></label>
        {WATER_DISTANCES.map(m=>{
          // Looking west, positive plot-local rotation points left (south).
          const row=view.water[m],screenOrder=[...row.kinds].reverse(),kind=screenOrder[offset+24];
          return <div key={m}><bdi>{m} m</bdi> · {kindNames[lang][kind]}
            <div className="water-strip" dir="ltr" aria-hidden="true">{screenOrder.map((k,i)=><i key={i} data-kind={k} data-selected={i===offset+24}/>)}</div>
            <small>{he?'מפתח אופקי נדגם':'Widest sampled horizontal gap'}: <bdi>{row.spanDeg===null?'—':`${row.spanDeg}°`}</bdi></small>
          </div>;
        })}
        <p>{he?'גובה זוויתי מרבי של מים בכיוון בודד':'Largest sampled vertical water span on one bearing'}:{' '}
          <bdi>{view.verticalDeg===null?'—':`${view.verticalDeg.toFixed(3)}°`}</bdi>
          {view.verticalBearingDeg!=null&&view.verticalFromM!=null&&view.verticalToM!=null&&
            <> · <bdi>{-view.verticalBearingDeg}° · {view.verticalFromM}–{view.verticalToM} m</bdi></>}</p>
        <small>{he?'נבדקו נקודות מים במרווחי 10 מ׳ מ־60 עד 500 מ׳. מפתח אנכי ואופקי מרבי עשויים להיות בכיוונים שונים.':
          'Water was tested every 10 m between 60 and 500 m. The greatest vertical and horizontal spans may be in different directions.'}</small>
        <small>{he?'דגימה בודדת אינה רצועה רציפה. מים נבדקו בנקודות שבתחום המודל, לא עד האופק. עצים, אובך ושבירה אטמוספרית אינם נכללים.':
          'A single sample is not a continuous band. These points are inside the modeled sector, not on the distant horizon. Excludes tree crowns, haze and refraction.'}</small>
      </>}
    </details>
  </section>;
}

export function DeckDifference({first,second}:{first:DeckView;second:DeckView}){
  const he=useAppStore(s=>s.lang==='he');
  return <div className="deck-difference">{WATER_DISTANCES.map(m=>{
    const {revealed,obscured,unknown}=waterChange(first,second,m);
    const a=first.water[m].kinds,b=second.water[m].kinds;
    return <div key={m}><p><bdi>{m} m</bdi> · {revealed||obscured? (he?`נפתחו ${revealed}, נחסמו ${obscured}`:`${revealed} newly open, ${obscured} newly blocked`):
      (he?'אין שינוי בכיוונים שנבדקו':'No change in checked directions')}{unknown>0&&` · ${unknown} ?`}</p>
      {(revealed>0||obscured>0)&&<div className="water-strip delta-strip" dir="ltr" aria-hidden="true">
        {a.map((_,j)=>{const i=a.length-1-j;return <i key={i} data-change={a[i]===4||b[i]===4?'unknown':
          a[i]!==0&&b[i]===0?'revealed':a[i]===0&&b[i]!==0?'obscured':'unchanged'}/>;})}
      </div>}</div>;
  })}
  <p>{he?'שינוי בשעות שמש ישירה (ללא קורות), קיץ / חורף':'Direct sun change (without beams), summer / winter'}:{' '}
    <bdi>{signed((second.summerQuarters-first.summerQuarters)/4)} / {signed((second.winterQuarters-first.winterQuarters)/4)} h</bdi></p>
  <p>{he?'עם קורות להמחשה':'With illustrated beams'}: <bdi>{(['summer','winter'] as const).map(s=>
    signed((second.solar[s].beams.filter(Boolean).length-first.solar[s].beams.filter(Boolean).length)/4)).join(' / ')} h</bdi></p></div>;
}
function signed(n:number){return `${n>0?'+':''}${n}`;}

export function FloorUpStudy({apt,plots}:{apt:ApartmentSlot;plots:readonly Plot1961[]}){
  const plan=useAppStore(s=>s.planMode),he=useAppStore(s=>s.lang==='he');
  const group=deckGroup(useDeckStudy().index,inferProjectForPlot(apt.plot),plan);
  const candidates=plots.find(p=>p.plot===apt.plot)?.apartments.filter(a=>a.building===apt.building&&a.wing===apt.wing&&a.floor===apt.floor+1);
  const next=candidates?.length===1?candidates[0]:null,first=group?.get(apt.id),second=next&&group?.get(next.id);
  return <details className="floor-up-study"><summary>{he?'מה משתנה קומה אחת למעלה?':'What changes one floor up?'}</summary>
    {!next?<p>{he?'אין דירה ממודלת תואמת בקומה הבאה באותו בניין ואגף.':'No matching modeled slot one floor up in this building and wing.'}</p>:
      <><strong>{he?next.label_he:next.label_en}</strong>
      {first&&second?<DeckDifference first={first} second={second}/>:<p>{he?'הנתונים אינם זמינים.':'Study not available.'}</p>}
      <button type="button" onClick={()=>{const s=useAppStore.getState();s.setTerrainMode('proposed');s.selectApt(next.id,!s.cameraPreset.startsWith('balcony'));}}>
        {he?'למרפסת בקומה הבאה':'Visit this deck one floor up'}</button></>}
  </details>;
}
