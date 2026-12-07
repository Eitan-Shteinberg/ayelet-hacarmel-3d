import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { ChevronUp, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { SheetSnap } from '../types';

const ratios={peek:.30,half:.48,full:.84} as const;
const stops:SheetSnap[]=['peek','half','full'];
const viewportMetrics=()=>{
  const vv=window.visualViewport,height=vv?.height||window.innerHeight;
  return {height,inset:Math.max(0,window.innerHeight-height-(vv?.offsetTop??0))};
};

export function MobileSheet({children,header,he,onDismiss,open,plotPeek}:{children:ReactNode;header:ReactNode;he:boolean;onDismiss:()=>void;open:boolean;plotPeek:boolean}) {
  const snap=useAppStore(s=>s.sheetSnap),setSnap=useAppStore(s=>s.setSheetSnap);
  const [dragHeight,setDragHeight]=useState<number|null>(null);
  const [{height:viewport,inset},setViewport]=useState(viewportMetrics);
  const drag=useRef<{id:number;y:number;start:number;moved:boolean}|null>(null), suppressClick=useRef(false);
  useEffect(()=>{
    const vv=window.visualViewport;
    const resize=()=>setViewport(old=>{const next=viewportMetrics();return old.height===next.height&&old.inset===next.inset?old:next;});
    window.addEventListener('resize',resize);vv?.addEventListener('resize',resize);vv?.addEventListener('scroll',resize);
    return ()=>{window.removeEventListener('resize',resize);vv?.removeEventListener('resize',resize);vv?.removeEventListener('scroll',resize);};
  },[]);
  useEffect(()=>{if(!open){setDragHeight(null);drag.current=null;}},[open]);
  function finish(e:PointerEvent, cancelled=false){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    drag.current=null;setDragHeight(null);
    if(cancelled||!d.moved)return;
    suppressClick.current=true;
    const fraction=(d.start+d.y-e.clientY)/viewport;
    if(fraction<.13){onDismiss();return;}
    setSnap(stops.reduce((a,b)=>Math.abs(ratios[a]-fraction)<Math.abs(ratios[b]-fraction)?a:b));
  }
  return <aside id="explore-panel" className="explore-sheet ux-surface" data-nearby-reserve="" hidden={!open} dir={he?'rtl':'ltr'}
    onFocusCapture={e=>{if(e.target instanceof HTMLInputElement && e.target.type==='search')setSnap('full');}}
    data-detent={snap} data-plot-peek={plotPeek} data-dragging={dragHeight!==null} aria-label={he?'חלונית סיור':'Explorer panel'}
    style={{'--sheet-height':`${dragHeight ?? viewport*ratios[snap]}px`,'--keyboard-inset':`${inset}px`} as CSSProperties}>
    <div className="sheet-header" onPointerDown={e=>{
      if(e.button!==0||!e.isPrimary||drag.current)return;
      suppressClick.current=false;
      const target=e.target as Element;
      const rendered=e.currentTarget.parentElement?.getBoundingClientRect().height;
      drag.current={id:e.pointerId,y:e.clientY,start:rendered||viewport*ratios[snap],moved:false};
      // Capture on the actual button so a short tap still activates its tab.
      target.setPointerCapture?.(e.pointerId);
    }} onPointerMove={e=>{
      const d=drag.current;if(!d||d.id!==e.pointerId)return;
      if(Math.abs(e.clientY-d.y)>6)d.moved=true;
      if(d.moved)setDragHeight(Math.max(40,Math.min(viewport*.9,d.start+d.y-e.clientY)));
    }} onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}
    onClickCapture={e=>{if(suppressClick.current){suppressClick.current=false;e.preventDefault();e.stopPropagation();}}}>
      <button type="button" className="sheet-handle" aria-label={plotPeek?(he?'קומות ופרטים':'Floors & details'):`${he?'שינוי גובה החלונית':'Change sheet height'} · ${he?{peek:'הצצה',half:'חצי',full:'מלא'}[snap]:snap}`}
        onClick={()=>setSnap(stops[(stops.indexOf(snap)+1)%stops.length])}>{plotPeek?<>{he?'קומות ופרטים':'Floors & details'} <ChevronUp size={16} aria-hidden="true"/></>:<span/>}</button>
      <div className="panel-heading">{!plotPeek&&header}<button className="panel-close" type="button" aria-label={he?'סגירת חלונית':'Close panel'}
        onClick={onDismiss}><X size={17} aria-hidden="true"/></button></div>
    </div>
    {children}
  </aside>;
}
