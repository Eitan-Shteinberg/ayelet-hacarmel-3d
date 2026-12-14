import { Box3, Vector3 } from 'three';
import type { Building1961, Plot1961, PlotBadge, ProjectScope, SceneMetadata } from '../types';
import { inferProjectForPlot } from './geo';
import { shadowReceivers } from './shadow';
import type { CanvasSize, ScreenRect } from './sceneViewport';

type Triple=[number,number,number];
const worldUp=new Vector3(0,1,0);
export const TOP_BACK=new Vector3(0,1,.00001).normalize(); // Avoid OrbitControls' singularity, with -Z exactly screen-up.

export function fitPlots(plots:Plot1961[],scope:ProjectScope,selected:string|null) {
  const focused=plots.find(p=>p.plot===selected);
  return focused?[focused]:plots.filter(p=>scope==='both'||inferProjectForPlot(p.plot)===scope);
}

/** Solve all four perspective-frustum inequalities, including depth, for an off-centre clear rectangle. */
function solve(points:Vector3[],basis:Vector3,size:CanvasSize,rect:ScreenRect,fov:number) {
  const {width:w,height:h}=size, mid=new Box3().setFromPoints(points).getCenter(new Vector3());
  const r=new Vector3().crossVectors(worldUp,basis).normalize(),u=new Vector3().crossVectors(basis,r);
  const slope=Math.tan(fov*Math.PI/360);
  const left=(2*rect.left/w-1)*slope*w/h,right=(2*rect.right/w-1)*slope*w/h;
  const bottom=(1-2*rect.bottom/h)*slope,top=(1-2*rect.top/h)*slope;
  let xLo=-Infinity,xHi=Infinity,yLo=-Infinity,yHi=Infinity,zMax=-Infinity;
  for(const p of points) {
    const d=p.clone().sub(mid),x=d.dot(r),y=d.dot(u),z=d.dot(basis);
    xLo=Math.max(xLo,x+right*z);xHi=Math.min(xHi,x+left*z);
    yLo=Math.max(yLo,y+top*z);yHi=Math.min(yHi,y+bottom*z);zMax=Math.max(zMax,z);
  }
  const range=Math.max(25,zMax+2,(xLo-xHi)/(right-left),(yLo-yHi)/(top-bottom));
  const target=mid.addScaledVector(r,(xLo+xHi-(right+left)*range)/2)
    .addScaledVector(u,(yLo+yHi-(top+bottom)*range)/2);
  const eye=target.clone().addScaledVector(basis,range);
  return {pos:eye.toArray(),target:target.toArray(),range};
}

export function fitProject(plots:Plot1961[],badges:PlotBadge[],size:CanvasSize,clear:ScreenRect,map:boolean,fov:number) {
  const ids=new Set(plots.map(p=>p.plot)),points=shadowReceivers(plots);
  const anchors=badges.filter(b=>ids.has(b.plot)).map(b=>new Vector3(...b.pos_3js));
  points.push(...anchors);
  if(!points.length||size.width<=0||size.height<=0)return null;
  const w=clear.right-clear.left,h=clear.bottom-clear.top;
  if(w<64||h<60)return null;
  const dx=Math.min(36,w*.13),dy=Math.min(26,h*.13);
  const rect={left:clear.left+dx,right:clear.right-dx,top:clear.top+dy,bottom:clear.bottom-dy};
  // An oblique west-side elevation opens the façades in landscape. A high, north-looking
  // overview follows the elongated site in portrait without cropping its farthest terrace.
  const directions=map?[TOP_BACK]:[
    new Vector3(-1,.50,.10),new Vector3(-1,.65,.25),new Vector3(-.25,1,.72),new Vector3(-.08,1,.72),
  ].map(v=>v.normalize());
  // A half-height sheet can leave too few pixels even at maximum legal altitude.
  // Widen the ordinary camera lens only on explicit fits; never raise a safety limit.
  for(const lens of [fov,...[56,68,82,96].filter(n=>n>fov)]) {
    let best:ReturnType<typeof solve>|null=null,score=-Infinity;
    for(const back of directions) {
      const pose=solve(points,back,size,rect,lens);
      if(pose.pos[1]>1400||pose.range>1650)continue;
      const eye=new Vector3(...pose.pos),right=new Vector3().crossVectors(worldUp,back).normalize();
      const up=new Vector3().crossVectors(back,right),focal=size.height/(2*Math.tan(lens*Math.PI/360));
      const labels=anchors.map(p=>{
        const d=p.clone().sub(eye),scale=-focal/d.dot(back);
        return [d.dot(right)*scale,d.dot(up)*scale];
      });
      let conflicts=0;
      for(let i=0;i<labels.length;i++)for(let j=0;j<i;j++)
        if(Math.abs(labels[i][0]-labels[j][0])<54&&Math.abs(labels[i][1]-labels[j][1])<46)conflicts++;
      // At equal label legibility prefer a closer framing, not a generic distant overview.
      const quality=-conflicts*10000-pose.range;
      if(quality>score){best=pose;score=quality;}
    }
    if(best)return {...best,fov:lens};
  }
  return null;
}

/** Illustrative aerial outlook, not a public access point or a view from a particular dwelling. */
export function carmelOutlook(crest:SceneMetadata['terrain']['carmel_crest']) {
  const pos:Triple=[-375,205,-70];
  const {local_en:[e,n],m}=crest.interior_high_point;
  const ray=new Vector3(e,m,-n).sub(new Vector3(...pos)).setLength(400);
  return {pos,target:ray.add(new Vector3(...pos)).toArray()};
}

/** Perimeter of the union of modeled volumes/decks in the building's rotated local plane. */
export function buildingOutline(b:Building1961):Triple[] {
  const rects=b.volumes.map(v=>({u0:Math.min(v.u0,v.balcony_u0??v.u0),u1:Math.max(v.u1,v.balcony_u1??v.u1),v0:v.v0,v1:v.v1}));
  const edges=(k0:'u0'|'v0',k1:'u1'|'v1')=>[...new Set(rects.flatMap(r=>[r[k0],r[k1]]))].sort((a,b)=>a-b);
  const us=edges('u0','u1'),vs=edges('v0','v1');
  const grid=us.slice(1).map((u,i)=>vs.slice(1).map((v,j)=>rects.some(r=>
    r.u0<=us[i]&&r.u1>=u&&r.v0<=vs[j]&&r.v1>=v)));
  const points:Triple[]=[],c=Math.cos(b.angle_rad),s=Math.sin(b.angle_rad);
  const point=(u:number,v:number):Triple=>[b.center_local[0]+u*c-v*s,b.roof_peak_asl_m+.2,-b.center_local[1]-u*s-v*c];
  for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++)if(grid[i][j]) {
    const u=us[i],v=vs[j],U=us[i+1],V=vs[j+1];
    if(!grid[i-1]?.[j])points.push(point(u,v),point(u,V));
    if(!grid[i+1]?.[j])points.push(point(U,v),point(U,V));
    if(!grid[i][j-1])points.push(point(u,v),point(U,v));
    if(!grid[i][j+1])points.push(point(u,V),point(U,V));
  }
  return points;
}
