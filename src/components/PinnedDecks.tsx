import {deckGroup,useDeckStudy} from '../lib/apartmentViews';
import {COMPARISON_LETTERS,resolveComparisonSlot,isBookmarked} from '../lib/balconyComparison';
import {inferProjectForPlot} from '../lib/geo';
import {sevenOpen,slotIdentity,WATER_DISTANCES} from '../lib/deckReading';
import {useAppStore} from '../store/useAppStore';
import type {ApartmentSlot,Plot1961} from '../types';

export function PinDeck({apt}:{apt:ApartmentSlot}){
  const slots=useAppStore(s=>s.comparisonSlots), plan=useAppStore(s=>s.planMode),he=useAppStore(s=>s.lang==='he');
  const pinned=COMPARISON_LETTERS.find(k=>isBookmarked(slots[k],apt,plan));
  return <div className="pin-deck">{COMPARISON_LETTERS.map(k=><button type="button" key={k}
    disabled={!!pinned&&pinned!==k} aria-pressed={pinned===k} aria-label={`${pinned===k?(he?'הסרת':'Unpin'):slots[k]?(he?'החלפת':'Replace'):(he?'הצמדה':'Pin')} ${k}: ${he?apt.label_he:apt.label_en}`}
    onClick={()=>pinned===k?useAppStore.getState().clearComparisonSlot(k):useAppStore.getState().saveComparisonSlot(k,apt)}>
    {pinned===k?'✓':slots[k]?'↺':'+'} {k}</button>)}</div>;
}

export function PinnedDecks({plots}:{plots:readonly Plot1961[]}){
  const slots=useAppStore(s=>s.comparisonSlots),plan=useAppStore(s=>s.planMode),lang=useAppStore(s=>s.lang),he=lang==='he';
  const {index}=useDeckStudy();
  const decks=COMPARISON_LETTERS.map(k=>resolveComparisonSlot(slots[k],plan,plots));
  if(!decks.some(Boolean))return null;
  return <section className="pin-table"><strong>{he?'מרפסות להשוואה':'Pinned decks'}</strong>
    <table><caption className="sr-only">{he?'השוואת המודל המלא':'Full-scene comparison'}</caption><thead><tr>
      <th>{he?'מדד':'Measure'}</th><th>A</th><th>B</th></tr></thead><tbody>
      <tr><th>{he?'דירה ממודלת':'Modeled slot'}</th>{decks.map((a,i)=><td key={i}>{a?
        <button type="button" onClick={()=>useAppStore.getState().showComparisonSlot(COMPARISON_LETTERS[i],plots)}>
          {slotIdentity(a,plan,lang)}</button>:'—'}</td>)}</tr>
      {['asl','datum','water','summer','winter','afternoon'].map((key,i)=><tr key={key}><th>{(he?['גובה עין מעל הים','רצפה מעל 0.00 במודל','מים: 60 / 250 / 500 מ׳','שמש קיץ','שמש חורף','שמש חורף אחרי 12:00']:
        ['Eye ASL','Floor above design datum','Water: 60 / 250 / 500 m','Summer sun','Winter sun','Winter sun after noon'])[i]}</th>{decks.map((a,j)=>{
        const v=a&&deckGroup(index,inferProjectForPlot(a.plot),plan)?.get(a.id);
        const building=a&&plots.find(p=>p.plot===a.plot)?.buildings.find(b=>b.code===a.building);
        return <td key={j}><bdi>{!a?'—':key==='asl'?`${a.eye_height_asl_m.toFixed(1)} m`:
          key==='datum'?(building?`${(a.elevation_asl_m-building.datum_00_asl_m).toFixed(1)} m`:'—'):!v?'—':key==='water'?
          WATER_DISTANCES.map(m=>`${sevenOpen(v,m)??'?'}/7`).join(' · '):
          `${(key==='summer'?v.summerQuarters:key==='winter'?v.winterQuarters:v.solar.winter.baseline.slice(48).filter(Boolean).length)/4} h`}</bdi></td>;
      })}</tr>)}
      </tbody></table><small>{he?'דגימות מהמודל המלא; שמש ללא הקורות להמחשה. קישור תצוגה כולל את הבחירות.':
        'Full-scene samples; sun excludes illustrative beams. Copy view link includes these pins.'}</small></section>;
}
