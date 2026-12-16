// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, Fragment, useLayoutEffect } from 'react';
import { createRoot, extend, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { expect, it, vi } from 'vitest';
import { resolveActiveProject1961 } from '../lib/geo';
import { useAppStore } from '../store/useAppStore';
import { useDrone } from '../store/drone';
import { nearshoreTarget } from '../lib/coast';
import type { OsmBuildingInstance, Project1961Data, SceneMetadata, TreeTuple } from '../types';
import { ContextLayers } from './ContextLayers';
import { DroneFlight } from './DroneFlight';
import { Occluders, useOccluder, useOccluderRoots } from './Occluders';
import { droneRootKeys, buildDroneWorld } from './droneWorld';
import { DroneSimulation, flightLens, launchPlot } from './droneSimulation';
import { ScenicGuide } from './exploreRoute';
import { SCENIC_STOPS } from '../lib/scenicStops';
import { useFlightGuide, type FlightFix, type Point3 } from '../store/flightGuide';
import { clearFlightIdentification, identifyFlightBuilding, useFlightIdentification } from '../lib/flightIdentification';

const file=(name:string)=>resolve('public','data',name);
const json=(name:string)=>JSON.parse(readFileSync(file(name),'utf8'));
const glbs=new Map<string,{scene:THREE.Object3D}>();
const physicalProps=json('proposed-infrastructure.json');
const textures={stone:null,stoneBump:null,deck:null,plaster:null,roofTiles:null};
vi.mock('@react-three/drei',()=>({useGLTF:(url:string)=>glbs.get(url.split('/').pop()!.split('?')[0])}));
vi.mock('../lib/useSceneAsset',()=>({useSceneAsset:()=>physicalProps}));
vi.mock('./useArchTextures',()=>({useArchTextures:()=>textures}));

function Ground({id,asset}:{id:string;asset:string}) {
  const ref=useOccluder(id);
  return h('primitive',{ref,object:glbs.get(asset)!.scene});
}
let registered:ReadonlyMap<string,THREE.Object3D>=new Map();
function Observe() {
  const roots=useOccluderRoots();
  useLayoutEffect(()=>{registered=roots;},[roots]);
  return null;
}

function exerciseChapters(world:NonNullable<ReturnType<typeof buildDroneWorld>>,variant:string,aspect:number,mobile:boolean,
  coast:SceneMetadata['terrain']['coastline_local_en']) {
  const lens=flightLens(aspect,mobile),guide=new ScenicGuide(),cam=new THREE.PerspectiveCamera();
  const axes={forward:0,right:0,lift:0,turn:0,boost:false},look={yaw:0,pitch:0};
  const [ridge,terraces]=SCENIC_STOPS;
  expect(world.contact(new THREE.Vector3(...ridge.point),new THREE.Vector3(...terraces.point)),'straight descent hits the last rise').toBe('limited');
  guide.command(world,lens,{kind:'stop',stop:'ridge'});
  guide.sim.frame(cam,lens);
  for(const offshore of [300,500]) {
    const water=nearshoreTarget(cam.position.x,cam.position.z,270-THREE.MathUtils.radToDeg(guide.sim.heading),coast)!;
    const point=new THREE.Vector3(...water.point);
    point.add(point.clone().sub(cam.position).setY(0).setLength(offshore-60));
    const screen=point.clone().project(cam);
    expect(Math.abs(screen.x)).toBeLessThan(.02);expect(Math.abs(screen.y)).toBeLessThan(.05);
    const ray=new THREE.Raycaster(cam.position,point.clone().sub(cam.position).normalize(),.15,cam.position.distanceTo(point)-.1);
    expect(ray.intersectObjects([...registered.values()],true),`${variant}: ridge to ${offshore} m offshore`).toHaveLength(0);
    expect(world.passage(cam.position,point.addScaledVector(ray.ray.direction,-4),.025),'including city and tree envelopes').toBeNull();
  }
  const follow=(dest:string,speedMultiplier=1)=>{
    let frames=0, closestInward=1;
    while ((guide.mode==='tour'||guide.mode==='orbit') && frames++<1800) {
      const before=guide.sim.position.clone(),eye=guide.sim.eye.clone(),orbit=guide.mode==='orbit';
      guide.advance(world,lens,axes,look,.1,false,speedMultiplier);
      if(world.contact(before,guide.sim.position) || world.contact(eye,guide.sim.eye,.28) ||
        !world.boomClear(before,eye,guide.sim.position,guide.sim.eye))throw new Error(`Obstructed displayed chord: ${variant} ${dest} frame ${frames}`);
      if(orbit) {
        const inward=new THREE.Vector3(-.28-before.x,0,-41.51-before.z).normalize();
        closestInward=Math.min(closestInward,inward.dot(new THREE.Vector3(Math.sin(guide.sim.heading),0,-Math.cos(guide.sim.heading))));
      }
    }
    expect(closestInward).toBeGreaterThan(.995);expect(frames,`${variant}/${dest}/${guide.reason}`).toBeGreaterThan(0);
    expect(guide.mode).toBe('still');expect(guide.reason,`${variant}/${dest}/${aspect}`).toBeNull();expect(guide.stop).toBe(dest);
    expect(guide.sim.position.distanceTo(new THREE.Vector3(...SCENIC_STOPS.find(s=>s.id===dest)!.point))).toBeLessThan(1e-7);
    expect(guide.sim.velocity.length()).toBe(0);
  };
  for(const s of SCENIC_STOPS.slice(1)) {
    guide.command(world,lens,{kind:'resume',stop:s.id});follow(s.id);
    guide.sim.frame(cam,lens);
    const fix=guide.sim.fix(world,cam),restored=new DroneSimulation();
    expect(restored.restore(world,fix,flightLens(1/aspect,!mobile))).toBeNull();
    const ship=guide.sim.position.clone().project(cam);
    expect(Math.abs(ship.x)).toBeLessThan(.01);expect(ship.y).toBeCloseTo(-.24,5);
    if(s.id==='bend'&&variant!=='existing'){
      const island=new THREE.Vector3(18.1,98.86,117.6).project(cam);
      expect(Math.abs(island.x)).toBeLessThan(.25);expect(Math.abs(island.y)).toBeLessThan(.4);
      expect(world.passage(cam.position,new THREE.Vector3(18.1,100.36,117.6),.1),'roundabout sightline').toBeNull();
    }
    if(s.id==='terraces'){guide.command(world,lens,{kind:'orbit'});follow(s.id);}
  }
  guide.command(world,lens,{kind:'stop',stop:'ridge'});
  for(const s of SCENIC_STOPS.slice(1)){
    guide.command(world,lens,{kind:'resume',stop:s.id});follow(s.id,2**1023);
  }
  guide.command(world,lens,{kind:'stop',stop:'ridge'});guide.command(world,lens,{kind:'resume',stop:'terraces'});
  for(let i=0;i<80;i++)guide.advance(world,lens,axes,look,.1,false);
  const underway=guide.sim.position.clone();
  for(let i=0;i<24;i++)guide.advance(world,lens,{...axes,right:1,lift:.3},look,.1,false);
  expect(guide.mode).toBe('manual');expect(guide.sim.position.distanceTo(underway)).toBeGreaterThan(15);
  guide.command(world,lens,{kind:'pause'});guide.command(world,lens,{kind:'resume',stop:'terraces'});follow('terraces');
  // Shipped existing street, civic landmark and Plot 16 reference, not invented
  // entrances. The cuts select open sky nearby; Look remains at that same rotor.
  const directory=json('local-wayfinding.json');
  const points:Point3[]=[...['street-almog','municipal-library'].map(id=>{
    const p=directory.items.find((entry:{id:string})=>entry.id===id);
    return [p.pos_local[0],p.y_asl_m,-p.pos_local[1]] as Point3;
  }),[-.28,123.72,-41.51]];
  for(const point of points) {
    guide.command(world,lens,{kind:'jump',point});
    expect(guide.reason,`${variant}/${point}`).toBeNull();expect(guide.mode).toBe('still');
    const hover=guide.sim.position.clone();
    expect(Math.hypot(hover.x-point[0],hover.z-point[2])).toBeLessThan(80);expect(hover.y).toBeGreaterThan(point[1]);
    guide.command(world,lens,{kind:'look',point});expect(guide.reason).toBeNull();expect(guide.sim.position).toEqual(hover);
    guide.sim.frame(cam,lens);expect(guide.sim.restore(world,guide.sim.fix(world,cam),lens)).toBeNull();
  }
}

it('launches the real mounted airframe for Plot 16 and both project scopes with complete registered scene geometry',async()=>{
  const meta:SceneMetadata=json('scene-metadata.json'), trees:TreeTuple[]=json('carmel-trees.json'), city:OsmBuildingInstance[]=json('osm-buildings.json');
  const base:Project1961Data[]=['1960','1961'].map(id=>json(`project${id}-architecture.json`));
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const name of ['terrain-regional','terrain-site-proposed','terrain-site-existing','terrain-carmel-crest','roundabouts',
    'osm-complex','buildings-public','buildings-planned-other','retaining-walls']) {
    const bytes=Uint8Array.from(readFileSync(file(`${name}.glb`)));
    glbs.set(`${name}.glb`,await loader.parseAsync(bytes.buffer,''));
  }
  // Real R3F reconciler, layout effects, project/fixture meshes and instance matrices;
  // just replace network texture loading and the GPU draw. No browser or WebGL context.
  extend(THREE);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.spyOn(THREE.TextureLoader.prototype,'load').mockImplementation(()=>new THREE.Texture());
  const gl={render:vi.fn<(_:THREE.Scene,camera:THREE.Camera)=>void>(),setSize(){},setPixelRatio(){},
    domElement:{getBoundingClientRect:()=>({left:0,top:0,width:1280,height:720})}};
  const visibility=Object.assign(new EventTarget(),{hidden:false});
  const root=createRoot({} as HTMLCanvasElement), scene=new THREE.Scene(), saved=useAppStore.getState();
  const gates={...saved.layers,p1960:false,p1961:false,osmExisting:false,trees:false,proposedInfrastructure:false};
  let state!:RootState, now=0, sharedSea:FlightFix|null=null;
  try {
    await root.configure({gl:gl as unknown as THREE.WebGLRenderer,scene,frameloop:'never',dpr:1,
      size:{width:1280,height:720,left:0,top:0},onCreated:s=>{state=s;}});
    vi.stubGlobal('document',visibility);
    useDrone.getState().enter(); useAppStore.setState({layers:gates});
    for (const variant of ['base_2019','sheves_2026','existing'] as const) {
      const mode=variant==='existing'?'existing':'proposed';
      const [p60,p61]=base.map(p=>resolveActiveProject1961(p,variant==='existing'?'base_2019':variant));
      const combined={...p61,plots:[...p61.plots,...p60.plots]};
      await act(async()=>{
        useAppStore.setState({terrainMode:mode});
        root.render(h(Occluders,{children:h(Fragment,null,
          h(Ground,{key:mode,id:`site-${mode}`,asset:`terrain-site-${mode}.glb`}),
          h(Ground,{id:'terrain-regional',asset:'terrain-regional.glb'}),
          h(Ground,{id:'terrain-carmel-crest',asset:'terrain-carmel-crest.glb'}),
          mode==='proposed' && h(Ground,{id:'roundabouts',asset:'roundabouts.glb'}),
          h(ContextLayers,{p1961:p61,p1960:p60,duskFactor:0,solarAltitude:30,osmBuildings:city,trees,
            badges:[],badgeElMapRef:{current:new Map()},clippingPlanes:[]}),
          h(Observe),h(DroneFlight,{meta,project:combined,trees,isMobile:false}))}));
      });
      expect([...registered.keys()].sort()).toEqual(droneRootKeys(mode).sort());
      if(sharedSea) {
        act(()=>state.advance(now+=.25));
        expect(useFlightGuide.getState()).toMatchObject({fix:sharedSea,mode:'still',stop:'sea',reason:null});
        expect(gl.render.mock.lastCall![1].position.toArray()).toEqual(sharedSea.eye);
        useFlightGuide.getState().close();
      }
      expect(registered.get('osm-instances')!.getObjectByName('osm-existing-buildings')).toMatchObject({count:city.length});
      if (mode==='proposed') {
        expect(registered.get('proposed-infrastructure')!.getObjectByName('graphite-streetlight-posts')).toMatchObject({
          count:physicalProps.lamps[501].length+physicalProps.lamps[502].length});
      }
      const world=buildDroneWorld(meta.terrain,registered,mode,trees)!;
      for (const [aspect,mobile] of [[1366/768,false],[390/844,true]] as const)exerciseChapters(world,variant,aspect,mobile,meta.terrain.coastline_local_en);
      for (const key of droneRootKeys(mode)) {
        const missing=new Map(registered); missing.delete(key);
        expect(buildDroneWorld(meta.terrain,missing,mode,trees),key).toBeNull();
      }
      expect(buildDroneWorld(meta.terrain,registered,mode,null)).toBeNull();
      const coast=new THREE.Vector3(-3000,.6,0), peak=meta.terrain.carmel_crest.peak_local_en;
      expect(world.contact(coast,coast)).toBe('limited');
      const ridge=new THREE.Vector3(peak[0],meta.terrain.carmel_crest.peak_m+.4,-peak[1]);
      expect(world.contact(ridge,ridge)).toBe('limited');
      const tallest=city.reduce((best,b)=>b.h>best.h?b:best), top=new THREE.Vector3(...tallest.pos);
      top.y+=tallest.size[1]/2-.4;
      expect(world.solids.intersects(top,top,.8)).toBe(true);
      const sim=new DroneSimulation();
      const views=[[390/844,true],[1366/768,false]] as const;
      for (const target of combined.plots) for (const [aspect,mobile] of
        variant==='sheves_2026'&&target.plot==='16'?[...views,[844/390,true] as const]:views) {
        const lens=flightLens(aspect,mobile), context=`${variant}/plot ${target.plot}/${aspect}`;
        expect(sim.launch(world,target,mode,lens),context).toBe(true);
        expect(world.contact(sim.home,sim.eye)).toBeNull();
        expect(sim.eye.distanceTo(sim.home),context).toBeCloseTo(lens.arm,8);
        expect(sim.advance(world,{forward:0,right:0,lift:0,turn:0,boost:false},{yaw:0,pitch:0},1/60,lens,false),context).toBe('flying');
        expect(Math.hypot(sim.home.x-target.centroid_3js[0],sim.home.z-target.centroid_3js[2])).toBeLessThan(62);
        if(variant==='sheves_2026'&&target.plot==='16'){
          const cam=new THREE.PerspectiveCamera();sim.frame(cam,lens);
          const roof=Math.max(...target.buildings.map(b=>b.roof_peak_asl_m));
          expect(sim.position.y-roof).toBeGreaterThanOrEqual(20);
          const roofView=new THREE.Vector3(target.centroid_3js[0],roof-2,target.centroid_3js[2]).project(cam);
          expect(Math.abs(roofView.x)).toBeLessThan(1);expect(Math.abs(roofView.y)).toBeLessThan(1);
          const water=nearshoreTarget(sim.eye.x,sim.eye.z,270-THREE.MathUtils.radToDeg(sim.heading),meta.terrain.coastline_local_en)!;
          const waterPoint=new THREE.Vector3(...water.point),offshore=waterPoint.clone().project(cam);
          expect(Math.abs(offshore.x)).toBeLessThan(1);expect(Math.abs(offshore.y)).toBeLessThan(1);
          // A single coastal bearing can land behind a city tower. Check for actual
          // open water in the middle sector, not a guarantee of an unobstructed shore.
          const waterVisible=[0,-8,8].some(offset=>{
            const sample=nearshoreTarget(sim.eye.x,sim.eye.z,270-THREE.MathUtils.radToDeg(sim.heading)+offset,meta.terrain.coastline_local_en);
            if(!sample)return false;
            const point=new THREE.Vector3(...sample.point),off=point.clone().sub(sim.eye).setY(0).setLength(440);
            point.add(off); // 500 m offshore
            const [west,south,east,north]=meta.terrain.regional_bounds_local,screen=point.clone().project(cam);
            if(point.x<west||point.x>east||-point.z<south||-point.z>north||Math.abs(screen.x)>=1||Math.abs(screen.y)>=1)return false;
            const sight=new THREE.Raycaster(sim.eye,point.clone().sub(sim.eye).normalize(),.15,sim.eye.distanceTo(point)-1);
            return sight.intersectObjects([...registered.values()],true).length===0;
          });
          expect(waterVisible,context).toBe(true);
          const level=new THREE.Vector3(Math.sin(sim.heading),0,-Math.cos(sim.heading)).multiplyScalar(2000).add(sim.eye).project(cam);
          const horizonRow=(1-level.y)/2;
          expect(horizonRow).toBeGreaterThan(.18);expect(horizonRow).toBeLessThan(.45);
          // Neither the center nor the rotor backdrop should be a nearby wall.
          for(const y of [0,-.24])for(const x of [-.24,0,.24]){
            const dir=new THREE.Vector3(x,y,0).unproject(cam).sub(sim.eye).normalize();
            expect(world.contact(sim.eye,dir.multiplyScalar(40).add(sim.eye),.15),context).toBeNull();
          }
          const oldCam=cam.clone(); // Captured launch cameras from hosted run 49426443102.
          if(mobile&&aspect<1){
            oldCam.position.set(54.505573,138.294362,-9.551749);
            oldCam.quaternion.set(-.181222726,.487062600,.104088957,.847994007);
          }else if(mobile){
            oldCam.position.set(51.366841,134.319113,-11.382676);
            oldCam.quaternion.set(-.102752263,.494551696,.059017852,.861032802);
          }else{
            oldCam.position.set(52.426079,134.725491,-10.764787);
            oldCam.quaternion.set(-.102752263,.494551696,.059017852,.861032802);
          }
          oldCam.updateMatrixWorld(true);
          const nearStructures=(camera:THREE.PerspectiveCamera)=>{
            const cast=new THREE.Raycaster(),uv=new THREE.Vector2();cast.far=70;let hits=0;
            const structures=[...registered].filter(([key])=>!key.startsWith('site-')&&!key.startsWith('terrain-')).map(([,root])=>root);
            for(const y of [-.4,-.24,0,.2])for(const x of [-.35,0,.35]){
              cast.setFromCamera(uv.set(x,y),camera);if(cast.intersectObjects(structures,true).length)hits++;
            }
            return hits;
          };
          const oldHits=nearStructures(oldCam),newHits=nearStructures(cam);
          expect(newHits,context).toBeLessThan(oldHits);
          expect(newHits,context).toBeLessThanOrEqual(2);
        }
      }
      for (const [scope,selected] of [['both','16'],['1960',null],['1961',null]] as const) {
        await act(async()=>{useAppStore.setState({activeProject:scope,selectedPlot:selected});useDrone.getState().home();});
        gl.render.mockClear();
        act(()=>state.advance(now+=.25));
        const ship=scene.getObjectByName('virtual-flight-airframe')!, eye=gl.render.mock.lastCall![1];
        const t=useDrone.getState().telemetry, target=launchPlot(combined,selected,scope);
        expect(t.status,`${variant}/${scope}/${selected}`).toBe('flying');
        expect(ship.visible).toBe(true); expect(t.distance).toBe(0);
        if (scope!=='both') expect((scope==='1960'?p60:p61).plots).toContain(target);
        expect(gl.render).toHaveBeenCalledOnce(); expect(eye).not.toBe(state.camera);
        expect(world.contact(ship.position,eye.position)).toBeNull();
        expect(Math.hypot(ship.position.x-target.centroid_3js[0],ship.position.z-target.centroid_3js[2])).toBeLessThan(62);
      }
      useFlightGuide.getState().begin({kind:'stop',stop:'bend'});
      act(()=>state.advance(now+=.25));
      expect(useFlightGuide.getState()).toMatchObject({mode:'still',stop:'bend',fix:{position:SCENIC_STOPS[2].point}});
      if(variant==='sheves_2026') {
        useFlightGuide.getState().send({kind:'stop',stop:'terraces'});act(()=>state.advance(now+=.25));
        const cam=gl.render.mock.lastCall![1], physical=registered.get('project-1961')!;
        const roof=physical.children.find(o=>o instanceof THREE.Mesh && o.geometry.type==='ExtrudeGeometry' &&
          o.userData.flightBuildingOwner?.building==='16')!;
        expect(roof).toBeTruthy();
        const center=new THREE.Box3().setFromObject(roof).getCenter(new THREE.Vector3()).project(cam);
        const picked=identifyFlightBuilding((1+center.x)*640,(1-center.y)*360);
        expect(picked).toEqual({plot:'16',building:'16'});
        await act(async()=>useFlightIdentification.setState({picked}));
        const outlines=scene.getObjectsByProperty('name','selected-modeled-building-outline');
        expect(outlines).toHaveLength(1);expect(physical.getObjectByName('selected-modeled-building-outline')).toBeUndefined();
        await act(async()=>clearFlightIdentification());
        expect(scene.getObjectByName('selected-modeled-building-outline')).toBeUndefined();
      }
      if(variant==='base_2019'){
        useFlightGuide.getState().send({kind:'resume',stop:'city'});act(()=>state.advance(now+=.25));
        act(()=>state.advance(now+=.1));const aircraft=scene.getObjectByName('virtual-flight-airframe')!,before=aircraft.position.clone();
        visibility.hidden=true;visibility.dispatchEvent(new Event('visibilitychange'));
        visibility.hidden=false;visibility.dispatchEvent(new Event('visibilitychange')); // No background frame at all.
        act(()=>state.advance(now+=8));expect(useDrone.getState().paused).toBe(false);
        expect(useFlightGuide.getState().mode).toBe('still');expect(aircraft.position).toEqual(before);
        expect(useFlightGuide.getState().next).toBe('city');
        useDrone.getState().setInput('move',{lift:1});act(()=>state.advance(now+=.1));
        expect(aircraft.position.y).toBeGreaterThan(before.y);expect(useFlightGuide.getState().mode).toBe('manual');
        useDrone.getState().brake();
      }
      useFlightGuide.getState().send({kind:'stop',stop:'sea'});act(()=>state.advance(now+=.25));
      sharedSea=useFlightGuide.getState().fix;expect(sharedSea).not.toBeNull();
    }
  } finally {
    await act(async()=>root.unmount()); useFlightGuide.getState().close();useDrone.getState().exit(); useAppStore.setState(saved);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
},35000);
