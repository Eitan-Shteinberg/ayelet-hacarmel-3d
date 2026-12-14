import { useState } from 'react';
import { useDeckStudy, deckGroup } from '../lib/apartmentViews';
import { inferProjectForPlot } from '../lib/geo';
import { useAppStore } from '../store/useAppStore';

export function DeckSunTimeline({plot,aptId,slotLabel}:{plot:string;aptId:string;slotLabel?:string}) {
  const he=useAppStore(s=>s.lang==='he'),mode=useAppStore(s=>s.planMode);
  const [season,setSeason]=useState<'summer'|'winter'>('winter');
  const [withBeams,setWithBeams]=useState(false);
  const {index,error,retry}=useDeckStudy(), view=deckGroup(index,inferProjectForPlot(plot),mode)?.get(aptId);
  const samples=view?.solar[season],values=samples?.[withBeams?'beams':'baseline'];
  const hours=values?values.filter(Boolean).length/4:null;
  const first=20,last=84; // All eligible samples on both study dates fit inside [05:00,21:00).
  const labels=Array.from({length:last-first},(_,i)=>`${String((i+first)>>2).padStart(2,'0')}:${String(15*(i%4)).padStart(2,'0')}`);
  return <section className="deck-sun" aria-label={he?'שמש ישירה במרפסת':'Balcony direct sun'}>
    <strong>{he?'שמש ישירה במרפסת':'Balcony direct sun'}</strong>
    <small><bdi>{slotLabel??aptId}</bdi></small>
    <div className="segmented" role="group" aria-label={he?'יום בדיקת השמש':'Sun study day'}>{(['winter','summer'] as const).map(s=>
      <button type="button" key={s} aria-pressed={s===season} onClick={()=>setSeason(s)}>
        {s==='summer'?(he?'קיץ · 21/6':'Summer · 21 Jun'):(he?'חורף · 21/12':'Winter · 21 Dec')}</button>)}</div>
    <label><input type="checkbox" checked={withBeams} onChange={e=>setWithBeams(e.target.checked)}/> {he?'כולל צל קורות הפרגולות להמחשה':'Include shade from illustrated pergola beams'}</label>
    {hours===null||!values?<span role="status">{he?'נתוני השמש אינם זמינים כרגע.':'Sun study not available yet.'}
      {error&&<button type="button" onClick={retry}>{he?'נסו שוב':'Retry'}</button>}</span>:<>
      <b>{he?`כ־${hours} שעות ביום כולו`:`≈${hours} hours over the whole day`}</b>
      <div className="deck-sun-strip" dir="ltr" role="img" aria-label={`${he?'דגימות בשמש ישירה':'Samples in direct sun'}: ${
        labels.filter((_,i)=>values[i+first]).join(', ')||(he?'אין':'none')}`}>
        {labels.map((label,i)=><i key={label} data-lit={values[i+first]}
          title={`${label} · ${values[i+first]?(he?'שמש':'Sun'):(he?'צל או מתחת לאופק':'Shade or below horizon')}`}/>)}
      </div>
      <div className="deck-sun-axis" dir="ltr" aria-hidden="true"><span>05:00</span><span>13:00</span><span>21:00</span></div>
      <small>{he?'דגימה בכל רבע שעה בעין עומדת (+1.6 מ׳), לא זמן רציף או תחזית. אומדן נפרד מחישוב אור ראשון מעל הרכס. כולל תבליט ובניינים; בלי עצים, מבנים שלא מודלו, זיגוג ומזג אוויר.':
        'Each mark is one quarter-hour sample at the standing eye (+1.6 m), not a guaranteed interval. This is separate from first light over the ridge. Includes terrain and buildings; excludes trees, unmodeled structures, glazing and weather.'}</small>
    </>}
  </section>;
}
