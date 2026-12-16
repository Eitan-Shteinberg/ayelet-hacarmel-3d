import type {Language,PlanMode,SeasonId,TerrainMode,VisibilityMode} from '../types';
import type {FlightFix,Point3,StopId} from '../store/flightGuide';
import {validCameraPose} from './cameraPose';
import {MAX_SOLAR_HOUR,MIN_SOLAR_HOUR} from './solar';

export interface StillScene {
  lang:Language; planMode:PlanMode; terrainMode:TerrainMode; season:SeasonId; sunHour:number;
  visibilityMode:VisibilityMode; satelliteOverlay:boolean; stop:StopId|null; clean?:boolean;
}
export type Postcard = StillScene & {fix:FlightFix};
const stops:readonly StopId[]=['ridge','terraces','bend','city','sea'];
const point=(x:number,y:number,z:number):Point3=>[x,y,z];
const withinChart=([x,y,z]:Point3)=>y>=0&&y<=750&&((x>=-3500&&x<=1990&&z>=-2240&&z<=2200)||
  (x>=1990&&x<=7150&&z>=-3320&&z<=3280));
export function validStill(f:FlightFix) {
  const arm=Math.hypot(...f.eye.map((v,i)=>v-f.position[i]));
  return withinChart(f.position)&&withinChart(f.eye)&&arm>=1.55&&arm<=16.1&&
    Number.isFinite(f.heading)&&Math.abs(f.heading)<=Math.PI*2+.001&&f.elevation>=.09&&f.elevation<=1.31&&
    validCameraPose({eye:f.eye,target:f.target,fov:f.fov});
}
export function postcardLink(base:string,fix:FlightFix,scene:StillScene):string|null {
  if(!validStill(fix))return null;
  const url=new URL(base);url.search='';url.hash='';
  const values=[...fix.position,fix.heading,fix.elevation,...fix.eye,...fix.target,fix.fov];
  const q=new URLSearchParams({explore:'1',card:`1:${values.map(n=>+n.toFixed(5)).join(',')}`,lang:scene.lang,
    plan:scene.planMode==='base_2019'?'base':'sheves',terrain:scene.terrainMode,season:scene.season,
    hour:String(+scene.sunHour.toFixed(5)),vis:scene.visibilityMode,sat:scene.satelliteOverlay?'1':'0',craft:scene.clean===false?'1':'0'});
  if(scene.stop)q.set('stop',scene.stop);
  url.search=q.toString();return url.href;
}
/** Format/range checks are not a clearance test. The mounted world must accept
 * the restored airframe and camera before this view is shown or flown. */
export function readPostcard(search:string):Postcard|null {
  const q=new URLSearchParams(search),raw=q.get('card')??'';
  if(raw.length>220||!raw.startsWith('1:')||[...q.keys()].some(k=>q.getAll(k).length!==1))return null;
  const parts=raw.slice(2).split(',');
  if(parts.length!==12||parts.some(x=>! /^-?\d{1,5}(?:\.\d{1,5})?$/.test(x)))return null;
  const [x,y,z,heading,elevation,ex,ey,ez,tx,ty,tz,fov]=parts.map(Number);
  const fix={position:point(x,y,z),home:point(x,y,z),heading,elevation,eye:point(ex,ey,ez),target:point(tx,ty,tz),fov};
  const lang=q.get('lang'),plan=q.get('plan'),terrainMode=q.get('terrain'),season=q.get('season'),
    hour=q.get('hour'),sunHour=Number(hour),visibilityMode=q.get('vis'),sat=q.get('sat'),stop=q.get('stop'),craft=q.get('craft');
  if(!validStill(fix)||(lang!=='he'&&lang!=='en')||(plan!=='base'&&plan!=='sheves')||
    (terrainMode!=='existing'&&terrainMode!=='proposed')||!hour||!Number.isFinite(sunHour)||sunHour<MIN_SOLAR_HOUR||sunHour>MAX_SOLAR_HOUR||
    (season!=='equinox'&&season!=='summer'&&season!=='winter')||(visibilityMode!=='clear'&&visibilityMode!=='hazy')||
    (sat!=='1'&&sat!=='0')||(craft!==null&&craft!=='0'&&craft!=='1')||(stop!==null&&!stops.some(id=>id===stop)))return null;
  return {fix,lang,planMode:plan==='base'?'base_2019':'sheves_2026',terrainMode,season,sunHour,visibilityMode,
    satelliteOverlay:sat==='1',stop:stops.find(id=>id===stop)??null,clean:craft!=='1'};
}
