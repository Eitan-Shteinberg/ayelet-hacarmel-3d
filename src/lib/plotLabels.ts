import { intersects, type SceneViewport, type ScreenRect } from './sceneViewport';

export interface PlotLabel { id:string; x:number; y:number; width:number; height:number; rank:number }

/** Never move a badge off its world anchor: if there isn't room, suppress the lower priority hit target. */
export function visiblePlotLabels(labels:PlotLabel[],{frame,obstacles}:SceneViewport,previous:ReadonlySet<string>) {
  const occupied:ScreenRect[]=[],visible=new Set<string>();
  const order=[...labels].sort((a,b)=>a.rank-b.rank||Number(previous.has(b.id))-Number(previous.has(a.id))||
    Number(a.id)-Number(b.id)||a.id.localeCompare(b.id));
  for(const p of order) {
    const r={left:p.x-p.width/2,right:p.x+p.width/2,top:p.y-p.height/2,bottom:p.y+p.height/2};
    if(r.left<frame.left+2||r.right>frame.right-2||r.top<frame.top+2||r.bottom>frame.bottom-2||
      obstacles.some(b=>intersects(b,r,3))||occupied.some(b=>intersects(b,r,2)))continue;
    visible.add(p.id);occupied.push(r);
  }
  return visible;
}
