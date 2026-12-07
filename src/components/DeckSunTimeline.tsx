import { useState } from 'react';
import { useDeckStudy, deckGroup } from '../lib/apartmentViews';
import { inferProjectForPlot } from '../lib/geo';
import { useAppStore } from '../store/useAppStore';

export function DeckSunTimeline({plot,aptId,slotLabel}:{plot:string;aptId:string;slotLabel?:string}) {
  const he=useAppStore(s=>s.lang==='he'),mode=useAppStore(s=>s.planMode);
  const [season,setSeason]=useState<'summer'|'winter'>('winter');
  const {index,error,retry}=useDeckStudy(), view=deckGroup(index,inferProjectForPlot(plot),mode)?.get(aptId);
  const mask=season==='summer'?view?.summerMask:view?.winterMask;
  const hours=view?(season==='summer'?view.summerQuarters:view.winterQuarters)/4:null;
  const labels=Array.from({length:28},(_,i)=>`${String(6+(i>>1)).padStart(2,'0')}:${i%2?'30':'00'}`);
  return <section className="deck-sun" aria-label={he?'שמש ישירה במרפסת':'Balcony direct sun'}>
    <strong>{he?'שמש ישירה במרפסת':'Balcony direct sun'}</strong>
    <small><bdi>{slotLabel??aptId}</bdi></small>
    <div className="segmented" role="group" aria-label={he?'יום בדיקת השמש':'Sun study day'}>{(['winter','summer'] as const).map(s=>
      <button type="button" key={s} aria-pressed={s===season} onClick={()=>setSeason(s)}>
        {s==='summer'?(he?'קיץ · 21/6':'Summer · 21 Jun'):(he?'חורף · 21/12':'Winter · 21 Dec')}</button>)}</div>
    {hours===null||mask===undefined?<span role="status">{he?'נתוני השמש אינם זמינים כרגע.':'Sun study not available yet.'}
      {error&&<button type="button" onClick={retry}>{he?'נסו שוב':'Retry'}</button>}</span>:<>
      <b>{he?`כ־${hours} שעות ביום כולו`:`≈${hours} hours over the whole day`}</b>
      <div className="deck-sun-strip" dir="ltr" role="img" aria-label={`${he?'דגימות בשמש ישירה':'Samples in direct sun'}: ${
        labels.filter((_,i)=>mask&(1<<i)).join(', ')||(he?'אין':'none')}`}>
        {labels.map((label,i)=><i key={label} data-lit={Boolean(mask&(1<<i))}
          title={`${label} · ${mask&(1<<i)?(he?'שמש':'Sun'):(he?'צל או מתחת לאופק':'Shade or below horizon')}`}/>)}
      </div>
      <div className="deck-sun-axis" dir="ltr" aria-hidden="true"><span>06:00</span><span>13:00</span><span>20:00</span></div>
      <small>{he?'האומדן היומי לפי דגימות כל רבע שעה בגובה העין (1.6 מ׳ מעל המרפסת). כל מקטע צבע מייצג רגע אחד, לא חצי שעה מובטחת. ההר והמבנים הממודלים נכללים; עצים, בליטות וסככות שלא מודלו, זיגוג ומזג האוויר אינם נכללים.':
        'Daily estimate from quarter-hour samples at the deck eye (+1.6 m). Each bar marks one instant, not a guaranteed half-hour. Includes modeled terrain and buildings; excludes trees, unmodeled overhangs and pergolas, glazing and weather.'}</small>
    </>}
  </section>;
}
