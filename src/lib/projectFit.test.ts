import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe,expect,it } from 'vitest';
import { mapScale } from '../components/MapScale';
import type { PlanMode, Project1961Data, ProjectScope, SceneMetadata } from '../types';
import { resolveActiveProject1961 } from './geo';
import { projectLabel } from './nearbyLabels';
import { visiblePlotLabels, type PlotLabel } from './plotLabels';
import { buildingOutline, carmelOutlook, fitPlots, fitProject } from './projectFit';
import { clearSceneRect, type SceneViewport } from './sceneViewport';
import { shadowReceivers } from './shadow';

const load=(name:string)=>JSON.parse(readFileSync(resolve('public','data',name),'utf8'));
const meta:SceneMetadata=load('scene-metadata.json');
const projects:Project1961Data[]=['1961','1960'].map(n=>load(`project${n}-architecture.json`));
const rect=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
const cases=[
  {name:'portrait',width:390,height:844,safe:rect(0,30,390,820),
    boxes:[rect(0,0,390,78),rect(8,82,158,130),rect(334,375,382,755),rect(0,779,390,844)]},
  {name:'laptop',width:1366,height:768,safe:rect(0,0,1366,768),
    boxes:[rect(0,0,1366,48),rect(0,48,340,755),rect(1304,342,1353,752)]},
  {name:'landscape',width:844,height:390,safe:rect(32,0,812,375),
    boxes:[rect(0,0,844,48),rect(32,48,365,333),rect(0,333,844,390)]},
  {name:'short landscape',width:667,height:320,safe:rect(16,0,651,309),
    boxes:[rect(0,0,667,48),rect(16,48,281,262),rect(0,262,667,320)]},
  {name:'half sheet',width:390,height:844,safe:rect(0,30,390,820),
    boxes:[rect(0,0,390,78),rect(0,436,390,844)]},
];
function cameraAt(pos:[number,number,number],target:[number,number,number],w:number,h:number,fov=46) {
  const c=new PerspectiveCamera(fov,w/h,.6,25000);c.position.set(...pos);c.lookAt(...target);c.updateMatrixWorld();return c;
}

describe.each(cases)('$name',({name,width,height,safe,boxes})=>{
  it.each([false,true])('fits every selected building into measured chrome; RTL=%s',rtl=>{
    const viewport:SceneViewport={frame:safe,obstacles:boxes.map(r=>rtl?rect(width-r.right,r.top,width-r.left,r.bottom):r)};
    const clear=clearSceneRect(viewport)!;
    for(const mode of ['base_2019','sheves_2026'] as PlanMode[])for(const scope of ['1961','1960','both'] as ProjectScope[]) {
      const plots=fitPlots(projects.flatMap(p=>resolveActiveProject1961(p,mode).plots),scope,null);
      const badges=meta.plot_badges.filter(b=>plots.some(p=>p.plot===b.plot)).map(b=>{
        const plot=plots.find(p=>p.plot===b.plot)!;
        const y=mode==='base_2019'?b.pos_3js[1]:Math.max(...plot.buildings.map(b=>b.roof_peak_asl_m))+4;
        return {...b,pos_3js:[b.pos_3js[0],y,b.pos_3js[2]] as [number,number,number]};
      });
      for(const map of [false,true]) {
        const p=fitProject(plots,badges,{width,height},clear,map,46);
        expect(p,`${name} ${scope} map=${map}`).toBeTruthy();
        const camera=cameraAt(p!.pos,p!.target,width,height,p!.fov);
        for(const v of shadowReceivers(plots)){
          const xy=projectLabel(v,camera,width,height)!;
          expect(xy.x).toBeGreaterThan(clear.left);expect(xy.x).toBeLessThan(clear.right);
          expect(xy.y).toBeGreaterThan(clear.top);expect(xy.y).toBeLessThan(clear.bottom);
        }
        const hits=badges.map(b=>{
          const xy=projectLabel(new Vector3(...b.pos_3js),camera,width,height);
          expect(xy).not.toBeNull();
          return {id:b.plot,rank:0,width:52,height:44,...xy!};
        });
        const visible=visiblePlotLabels(hits,viewport,new Set());
        if(scope==='1961'&&(name==='portrait'||name==='laptop'))expect(visible.size).toBe(8);
        else expect(visible.size).toBeGreaterThanOrEqual(Math.min(3,plots.length));
        if(map){
          const [x,y,z]=plots[0].centroid_3js;
          const a=projectLabel(new Vector3(x,y,z),camera,width,height)!,b=projectLabel(new Vector3(x,y,z-1),camera,width,height)!;
          expect(Math.abs(a.x-b.x)).toBeLessThan(.0001);expect(b.y).toBeLessThan(a.y);
          expect(camera.getWorldDirection(new Vector3()).y).toBeLessThan(-.999999);
        }
      }
    }
  });
});

it('reproduces the original crop before fitting: zero mobile and six laptop anchors',()=>{
  const old=meta.camera_presets.focus_1961;
  for(const [w,h,count] of [[390,844,0],[1366,768,6]]){
    const c=cameraAt(old.pos,old.target,w,h);
    expect(meta.plot_badges.filter(b=>b.group==='lottery_1961'&&projectLabel(new Vector3(...b.pos_3js),c,w,h))).toHaveLength(count);
  }
});

it('keeps the active, rotated twin silhouettes separate and fits only the requested plot',()=>{
  const plots=fitPlots(projects.flatMap(p=>p.plots),'both','1');
  expect(plots.map(p=>p.plot)).toEqual(['1']);
  const twins=plots[0].buildings.map(buildingOutline);
  expect(twins).toHaveLength(2);
  const norths=twins.map(line=>line.map(p=>-p[2]));
  expect(Math.min(...norths[0])).toBeGreaterThan(Math.max(...norths[1]));
  expect(twins[0].length).toBeGreaterThan(8);
});

it('measures at the focus plane; scale and its bar stay consistent through a dolly',()=>{
  for(const range of [60,220,900]){
    const c=cameraAt([0,range,.001],[0,0,0],390,844),scale=mapScale(range,46,844);
    const a=projectLabel(new Vector3(),c,390,844)!,b=projectLabel(new Vector3(scale.metres,0,0),c,390,844)!;
    expect(b.x-a.x).toBeCloseTo(scale.pixels,6);expect(scale.pixels).toBeLessThanOrEqual(84);
  }
});

it('looks toward a measured Carmel crest point from a distinct aerial station, not an apartment',()=>{
  const ridge=meta.terrain.carmel_crest,pose=carmelOutlook(ridge),eye=new Vector3(...pose.pos);
  const [x,n]=ridge.interior_high_point.local_en;
  const desired=new Vector3(x,ridge.interior_high_point.m,-n).sub(eye).normalize();
  expect(new Vector3(...pose.target).sub(eye).normalize().distanceTo(desired)).toBeLessThan(1e-10);
  for(const p of projects)for(const plot of p.plots)for(const apt of plot.apartments)
    expect(eye.distanceTo(new Vector3(...apt.balcony_world_3js))).toBeGreaterThan(200);
});

it('keeps interacting/selected hit targets first, rejects clipped and covered hits without moving any anchor',()=>{
  const viewport={frame:rect(8,6,350,380),obstacles:[rect(160,0,350,70)]};
  const labels:PlotLabel[]=['ordinary','selected','focused','panel','unsafe'].map((id,i)=>({
    id,rank:[2,1,0,1,0][i],x:[75,85,87,180,16][i],y:[150,156,160,79,115][i],width:52,height:44,
  }));
  expect([...visiblePlotLabels(labels,viewport,new Set(['ordinary']))]).toEqual(['focused']);
  expect([...visiblePlotLabels(labels.filter(p=>p.id!=='focused'),viewport,new Set(['ordinary']))]).toEqual(['selected']);
});
