import type { LabelRect } from './nearbyLabels';

export type ScreenRect = LabelRect;
export interface CanvasSize { width: number; height: number; left?: number; top?: number }
export interface SceneViewport { frame: ScreenRect; obstacles: ScreenRect[] }

export function intersects(a: ScreenRect,b: ScreenRect,gap=0) {
  return a.left<b.right+gap && a.right>b.left-gap && a.top<b.bottom+gap && a.bottom>b.top-gap;
}

/** Canvas-local CSS pixels. Measure physical edges: the panel can be on either side in any language. */
export function measureSceneViewport({width,height,left=0,top=0}:CanvasSize,exclude?:HTMLElement|null): SceneViewport {
  const style=getComputedStyle(document.documentElement);
  const inset=(side:string)=>parseFloat(style.getPropertyValue(`--scene-safe-${side}`))||0;
  const vv=window.visualViewport;
  const frame={left:Math.max(0,inset('left')+(vv?.offsetLeft??0)-left),
    right:Math.min(width,(vv?(vv.offsetLeft+vv.width):window.innerWidth)-inset('right')-left),
    top:Math.max(0,inset('top')+(vv?.offsetTop??0)-top),
    bottom:Math.min(height,(vv?(vv.offsetTop+vv.height):window.innerHeight)-inset('bottom')-top)};
  const obstacles:ScreenRect[]=[];
  for(const el of document.querySelectorAll<HTMLElement>('[data-nearby-reserve],.glass-panel,dialog[open],[role="dialog"]')) {
    if(el===exclude||el.closest('[hidden]')||el.style.visibility==='hidden')continue;
    const r=el.getBoundingClientRect();
    if(r.width&&r.height)obstacles.push({left:r.left-left,right:r.right-left,top:r.top-top,bottom:r.bottom-top});
  }
  return {frame,obstacles};
}

/** Largest unobstructed rectangle. A short floating HUD mustn't reserve a whole side of the canvas. */
export function clearSceneRect({frame,obstacles}:SceneViewport):ScreenRect|null {
  const boxes=obstacles.filter(b=>intersects(b,frame));
  const xs=[...new Set([frame.left,frame.right,...boxes.flatMap(b=>[
    Math.max(frame.left,b.left),Math.min(frame.right,b.right)])])].sort((a,b)=>a-b);
  let best:ScreenRect|null=null,score=0;
  for(let i=0;i<xs.length-1;i++)for(let j=i+1;j<xs.length;j++) {
    const left=xs[i],right=xs[j],span=right-left;
    if(span*(frame.bottom-frame.top)<=score)continue;
    let top=frame.top;
    const test=(bottom:number)=>{
      const area=span*(bottom-top);
      if(area>score){score=area;best={left,right,top,bottom};}
    };
    for(const b of boxes.filter(b=>b.left<right&&b.right>left).sort((a,b)=>a.top-b.top)) {
      test(Math.min(b.top,frame.bottom));top=Math.max(top,b.bottom);
    }
    test(frame.bottom);
  }
  return best;
}
