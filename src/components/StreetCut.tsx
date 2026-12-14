import {useFrontageCut} from '../lib/frontageCut';
import {useAppStore} from '../store/useAppStore';

export function StreetCut({id}:{id:string}){
  const he=useAppStore(s=>s.lang==='he'),c=useFrontageCut(s=>s.cut?.id===id?s.cut:null);
  if(!c)return null;
  const lo=Math.min(c.deckY,c.sillY,c.stationY,...c.ground.map(p=>p[1]))-1;
  const hi=Math.max(c.deckY,c.sillY,c.stationY,...c.ground.map(p=>p[1]),...c.walls.map(p=>p[1]))+1;
  const points=c.ground.map(([x,y])=>`${x},${hi-y}`).join(' ');
  const desc=he?`רחוב ${c.street} ${c.stationY.toFixed(1)} מ׳, סף חניה ${c.sillY.toFixed(1)} מ׳, רצפת המרפסת ${c.deckY.toFixed(1)} מ׳ מעל פני הים.`:
    `Street ${c.street} viewpoint ground ${c.stationY.toFixed(1)} m, garage sill ${c.sillY.toFixed(1)} m, deck floor ${c.deckY.toFixed(1)} m ASL.`;
  return <details className="street-cut"><summary>{he?'חתך רחוב–חניה–מרפסת':'Street–garage–deck section'}</summary>
    <svg viewBox={`-2 -2 ${c.length+4} ${hi-lo+4}`} role="img" aria-label={desc}>
      <polyline points={points} fill="none" stroke="var(--coast-muted)" strokeWidth=".45"/>
      {c.walls.map(([x,y])=><circle key={x} cx={x} cy={hi-y} r=".35" fill="var(--coast-amber)"/>)}
      {[[0,c.stationY],[c.sillDistance,c.sillY],[c.length,c.deckY]].map(([x,y],i)=><circle key={i} cx={x} cy={hi-y} r=".8" fill="var(--coast-sky)"/>)}
    </svg>
    <p>{desc}</p><small>{he?'חתך מקופל בשתי שורות דרך סף החניה, לא נתיב גישה. הקרקע המוצעת נדגמה כל חצי מטר.':
      'Two section lines meet at the sill; this is not an access route. Proposed ground sampled every 0.5 m.'} {c.wallsChecked?
      (he?'נקודות ענבר: ראשי קיר שנדגמו.':'Amber dots: sampled wall tops.'):(he?'שכבת הקירות אינה זמינה.':'Wall layer unavailable.')}</small></details>;
}
