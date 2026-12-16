// @vitest-environment node
import { BoxGeometry, Group, Mesh, PerspectiveCamera, PlaneGeometry, Scene, Vector3, type Object3D } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { SCENIC_STOPS } from '../lib/scenicStops';
import { useDrone } from '../store/drone';
import { useFlightGuide, type FlightFix, type GuideAction } from '../store/flightGuide';
import type { Plot1961, SceneMetadata } from '../types';
import { DroneFlightPass } from './DroneFlight';
import { DroneSolids, DroneWorld } from './droneWorld';
import { flightLens } from './droneSimulation';
import { ScenicGuide } from './exploreRoute';

const g=useFlightGuide.getState, d=useDrone.getState;
const chart={site_bounds_local:[-200,-200,200,200],regional_bounds_local:[-3500,-2200,1990,2240],site_grid_step_m:10,
  regional_grid_step_m:100,carmel_peak_m:120,carmel_crest:{bounds_local:[1990,-3280,7150,3320],grid_step_m:100,peak_m:120},
  proposed_stats:{site_z_proposed_range:[0,0],site_z_existing_range:[0,0]}} as SceneMetadata['terrain'];
const lens=flightLens(16/9,false);
const selectedPlot={plot:'1',centroid_3js:[-100,0,45],buildings:[]} as unknown as Plot1961;
const makeWorld=()=>new DroneWorld(chart,{groundY:()=>0,heightIn:()=>0},new DroneSolids());
function box(x:number,y:number,z:number,w:number,h:number,l:number) {
  const m=new Mesh(new BoxGeometry(w,h,l));m.position.set(x,y,z);return m;
}

function fixture() {
  const scene=new Scene(),explorer=new PerspectiveCamera(35,1.3,1,12000),ship=new Group(),roots=new Map<string,Object3D>();
  const frame={gl:{render:vi.fn<(_:Scene,c:PerspectiveCamera)=>void>()},scene,camera:explorer,clock:{elapsedTime:0},size:{width:1366,height:768}};
  const buildings=new Group();
  for(const key of ['site-existing','terrain-regional','terrain-carmel-crest','osm-complex-buildings','osm-instances']) {
    let m:Object3D;
    if(key.startsWith('osm')) {
      m=key==='osm-instances'?buildings:new Group();m.add(box(1000,20,1000,5,40,5));
    } else {
      m=new Mesh(new PlaneGeometry(key==='site-existing'?400:6000,key==='site-existing'?400:6600).rotateX(-Math.PI/2));
      m.position.x=key==='terrain-carmel-crest'?5000:0;
    }
    roots.set(key,m);scene.add(m);
  }
  scene.add(ship);let pass=new DroneFlightPass(chart,'existing',[]);
  function draw(dt=1/60) {
    frame.clock.elapsedTime+=dt;
    pass.draw(frame as unknown as Parameters<typeof pass.draw>[0],dt,roots,ship,selectedPlot,frame.size.width<600,false);
    return frame.gl.render.mock.lastCall![1];
  }
  const begin=(action?:GuideAction)=>{g().begin(action);d().enter();return draw();};
  return {scene,explorer,ship,buildings,frame,draw,begin,rebuild:()=>{pass=new DroneFlightPass(chart,'existing',[]);}};
}
afterEach(()=>{g().close();d().exit();vi.unstubAllGlobals();});

it('holds the initial stop; consumes one explicit chapter; drag looks, keys take over immediately, and brake or hidden never auto-resume',()=>{
  const {begin,draw,ship}=fixture();
  begin();expect(g()).toMatchObject({mode:'manual',stop:null,reason:null});
  expect(Math.hypot(ship.position.x+100,ship.position.z-45)).toBeLessThan(62);
  begin({kind:'stop',stop:'ridge'});expect(g()).toMatchObject({mode:'still',stop:'ridge',next:'terraces',reason:null});
  const start=ship.position.clone();for(let i=0;i<20;i++)draw();
  expect(ship.position).toEqual(start);
  g().send({kind:'resume',stop:'terraces'});draw();expect(g()).toMatchObject({mode:'tour',next:'terraces'});
  const heading=g().fix!.heading;d().addLook(.52,.08);draw(.1);draw(.11);
  expect(g().mode).toBe('tour');expect(g().fix!.heading-heading).toBeCloseTo(.52,2);
  const travelling=ship.position.clone();expect(travelling.distanceTo(start)).toBeGreaterThan(15);
  // HUD sends the takeover command and the first physical displacement in the same event.
  g().send({kind:'takeover'});d().setInput('keys',{right:1});draw(.1);
  expect(g().mode).toBe('manual');expect(d().axes.right).toBe(1);expect(ship.position.distanceTo(travelling)).toBeGreaterThan(.1);
  d().brake();const stopped=ship.position.clone();draw();expect(ship.position).toEqual(stopped);
  g().send({kind:'resume',stop:'terraces'});draw();draw(.1);expect(g().mode).toBe('tour');
  vi.stubGlobal('document',{hidden:true});draw();const hidden=ship.position.clone();
  vi.stubGlobal('document',{hidden:false});draw(75);expect(ship.position).toEqual(hidden);expect(g().mode).toBe('still');
  g().send({kind:'resume',stop:'terraces'});d().brake();draw();draw(.1);expect(ship.position).toEqual(hidden);
  // A later deliberate Resume beats an earlier brake, including HUD's unpause in the same frame.
  d().setPaused(false);g().send({kind:'resume',stop:'terraces'});draw();draw(.1);
  expect(g().mode).toBe('tour');expect(ship.position.distanceTo(hidden)).toBeGreaterThan(1);
  d().home();draw();expect(ship.position).toEqual(start);expect(g()).toMatchObject({stop:'ridge',mode:'still'});
});

it('keeps the exact last rendered (not sampled) eye, gaze, rotor and lens on rebuild; clean changes only aircraft visibility',()=>{
  const f=fixture(), cam=f.begin({kind:'stop',stop:'terraces'});
  d().setInput('move',{forward:1});f.draw();const previous=g().fix!;
  f.draw();f.draw();const pos=f.ship.position.clone(),eye=cam.position.clone(),gaze=cam.getWorldDirection(new Vector3());
  expect(previous.position).not.toEqual(pos.toArray());expect(Object.isFrozen(previous.position)).toBe(true);
  useFlightGuide.setState({clean:true});f.rebuild();const same=f.draw();
  expect(f.ship.visible).toBe(false);expect(same).not.toBe(f.explorer);expect(same.position).toEqual(eye);
  expect(f.ship.position).toEqual(pos);expect(g().fix!.position).toEqual(pos.toArray());expect(g().mode).toBe('still');
  const fix=g().fix!;expect(new Vector3(...fix.target).sub(eye).normalize().dot(gaze)).toBeCloseTo(1,10);
  expect(new Vector3(...fix.target).distanceTo(eye)).toBeCloseTo(100,5);
  expect(fix.target).not.toEqual(fix.position);
  f.frame.size={width:390,height:844};same.zoom=2;const portrait=f.draw();
  expect(portrait.aspect).toBe(390/844);expect(portrait.fov).toBe(fix.fov);expect(portrait.zoom).toBe(1);
  expect(portrait.position).toEqual(eye);expect(portrait.getWorldDirection(new Vector3()).distanceTo(gaze)).toBeLessThan(1e-10);
  expect(g().fix).toEqual(fix);useFlightGuide.setState({clean:false});f.draw();expect(f.ship.visible).toBe(true);
  const obstruction=box(pos.x,pos.y,pos.z,4,8,4);
  f.buildings.add(obstruction);f.rebuild();
  expect(f.draw()).toBe(f.explorer);expect(g()).toMatchObject({fix:null,reason:'obstacle',mode:'still'});expect(f.ship.visible).toBe(false);
  f.draw(1);expect(g().fix).toBeNull();
  obstruction.removeFromParent();f.rebuild();f.draw();expect(g().fix).toEqual(fix);
  const wall=eye.clone().addScaledVector(gaze,50);f.buildings.add(box(wall.x,wall.y,wall.z,2,8,4));f.rebuild();
  expect(f.draw()).toBe(f.explorer);expect(g()).toMatchObject({fix:null,reason:'camera'});
  g().send({kind:'stop',stop:'sea'});f.draw();expect(g()).toMatchObject({stop:'sea',mode:'still',reason:null});
});

it('restores a checked shared still while paused, preserves the saved target/lens on resize, and rejects incomplete or obstructed poses',()=>{
  const f=fixture();f.begin({kind:'stop',stop:'bend'});const saved=g().fix!;
  const fix={...saved,fov:57};g().close();d().exit();
  g().begin({kind:'restore',fix,stop:'bend',next:'city'});d().enter();d().setPaused(true);useFlightGuide.setState({clean:true});
  f.frame.size={width:390,height:844};const cam=f.draw();
  expect(cam).not.toBe(f.explorer);expect(g()).toMatchObject({fix,stop:'bend',next:'city',mode:'still'});expect(cam.fov).toBe(57);
  const still=g().fix;for(let i=0;i<12;i++)f.draw(.25);expect(g().fix).toBe(still);expect(f.ship.visible).toBe(false);
  d().setPaused(false);f.draw();d().addLook(.1,.04);f.draw(.21);
  expect(cam.fov).not.toBe(57);expect(cam.aspect).toBe(390/844);
  for(const [invalid,reason] of [[{...fix,home:undefined},'invalid'],[{...fix,position:[6400,20,4500]},'boundary'],
    [{...fix,target:fix.eye},'invalid'],[{...fix,heading:NaN},'invalid']] as const) {
    d().setPaused(true);g().send({kind:'restore',fix:invalid as unknown as FlightFix,stop:'sea'});expect(f.draw()).toBe(f.explorer);
    expect(g()).toMatchObject({fix:null,stop:null,mode:'still',reason});g().send({kind:'pause'});f.draw();expect(g().reason).toBe(reason);
  }
  g().send({kind:'stop',stop:'terraces'});f.draw();expect(g().fix?.position).toEqual(SCENIC_STOPS[1].point);
});

it('scales pad and keyboard travel independently of Shift, including one-thumb forward/turn',()=>{
  const f=fixture();
  const run=(doublings:number,boost:boolean)=>{
    g().begin({kind:'stop',stop:'terraces'});d().enter();f.draw();
    for(let i=0;i<doublings;i++)d().adjustSpeed(1);
    const start=f.ship.position.clone();
    d().setInput(boost?'keys':'move',{forward:.8,lift:.4,turn:.3,boost});
    for(let i=0;i<20;i++)f.draw(.05);
    const displacement=f.ship.position.clone().sub(start),speed=d().telemetry.speed!,heading=f.ship.rotation.y;
    g().close();d().exit();return {displacement,speed,heading};
  };
  for(const boost of [false,true]) {
    const slow=run(0,boost),fast=run(3,boost);
    expect(fast.speed).toBeGreaterThan(36);expect(fast.heading).toBe(slow.heading);
    expect(fast.displacement.distanceTo(slow.displacement.multiplyScalar(8))).toBeLessThan(1e-8);
  }
  expect(run(2,true).speed).toBeGreaterThan(run(2,false).speed*2);
});

it('retains the opening postcard when interrupted waiting for geometry, and publishes changed readings only at HUD rate',()=>{
  const f=fixture();f.begin({kind:'stop',stop:'sea'});const fix=g().fix!;
  g().close();d().exit();f.buildings.removeFromParent();
  f.begin({kind:'restore',fix});expect(g()).toMatchObject({fix:null,reason:'layers'});
  d().setPaused(true);g().send({kind:'pause'});f.draw();f.scene.add(f.buildings);
  f.draw();expect(g()).toMatchObject({mode:'still',reason:null,fix});
  const sent:FlightFix[]=[];const unsubscribe=useFlightGuide.subscribe((s,p)=>{if(s.fix&&s.fix!==p.fix)sent.push(s.fix);});
  try {
    for(let i=0;i<60;i++)f.draw();expect(sent).toHaveLength(0);
    d().setPaused(false);g().send({kind:'takeover'});d().setInput('keys',{forward:1});
    for(let i=0;i<60;i++)f.draw();
    expect(sent.length).toBeGreaterThan(2);expect(sent.length).toBeLessThanOrEqual(6);
    expect(fix.position).toEqual(SCENIC_STOPS[4].point);expect(f.ship.position.toArray()).not.toEqual(fix.position);
  }finally{unsubscribe();}
});

it('refuses a thin obstacle halfway along a chapter or step, a boom-only obstruction, and out-of-chart places',()=>{
  const w=makeWorld(),p=new ScenicGuide();
  p.command(w,lens,{kind:'stop',stop:'city'});const from=p.sim.position.clone();
  w.solids.addRoot(box(-1701,143,-40,.06,300,12));
  p.command(w,lens,{kind:'resume',stop:'sea'});
  expect(p).toMatchObject({mode:'still',reason:'connection',next:'city'});expect(p.sim.position).toEqual(from);
  p.command(w,lens,{kind:'jump',point:[-3495,2,-40]});expect(p.reason).toBe('boundary');expect(p.sim.position).toEqual(from);
  const midway=from.clone().add(new Vector3(-3,0,0));w.solids.addRoot(box(midway.x,midway.y,midway.z,.05,30,12));
  p.command(w,lens,{kind:'step',axis:'forward',sign:1});expect(p.reason).toBe('obstacle');expect(p.sim.position).toEqual(from);
  const a=new Vector3(0,40,0),b=new Vector3(8,40,0),eye=a.clone().add(new Vector3(0,2,7)),end=eye.clone().add(new Vector3(8,0,0));
  w.solids.addRoot(box(4,41,3.5,.1,.4,.1));
  expect([w.contact(a,b),w.contact(eye,end),w.contact(a,eye),w.contact(b,end)]).toEqual([null,null,null,null]);
  expect(w.boomClear(a,eye,b,end)).toBe(false);
});

it('scales horizontal and lift taps, not heading taps, and advances an oversize tap only to a checked pose',()=>{
  const f=fixture();f.begin({kind:'stop',stop:'city'});const from=f.ship.position.clone();
  d().adjustSpeed(1);d().adjustSpeed(1);
  g().send({kind:'step',axis:'forward',sign:1});f.draw();expect(from.distanceTo(f.ship.position)).toBeCloseTo(24);
  g().send({kind:'step',axis:'lift',sign:1});f.draw();expect(f.ship.position.y-from.y).toBe(16);
  const heading=f.ship.rotation.y;g().send({kind:'step',axis:'turn',sign:-1});f.draw();expect(f.ship.rotation.y-heading).toBeCloseTo(Math.PI/12);
  const w=makeWorld(),p=new ScenicGuide();p.command(w,lens,{kind:'stop',stop:'city'});
  const eye=p.sim.eye.clone(),start=p.sim.position.clone();
  w.solids.addRoot(box(start.x-420,start.y,start.z,.05,30,20));
  p.command(w,lens,{kind:'step',axis:'forward',sign:1},2**1023);
  expect(start.x-p.sim.position.x).toBeGreaterThan(415);expect(start.x-p.sim.position.x).toBeLessThan(420);
  expect(p).toMatchObject({mode:'still',reason:'obstacle',stop:null});
  expect(w.boomClear(start,eye,p.sim.position,p.sim.eye)).toBe(true);
});

it('multiplies chapter cruise, never cuts a corner, and slows to the exact checked still at extreme speed',()=>{
  const w=makeWorld(),axes={forward:0,right:0,lift:0,turn:0,boost:false},look={yaw:0,pitch:0};
  function start() {
    const p=new ScenicGuide();p.command(w,lens,{kind:'stop',stop:'city'});p.command(w,lens,{kind:'resume',stop:'sea'});return p;
  }
  const speeds=[1,4].map(rate=>{
    const p=start(),from=p.sim.position.clone();p.advance(w,lens,axes,look,.1,false,rate);return from.distanceTo(p.sim.position);
  });
  expect(speeds[1]).toBeCloseTo(speeds[0]*4,8);
  const p=start(),speedsOnApproach:number[]=[];
  p.advance(w,lens,axes,look,.1,false,2**1023);
  expect(p.sim.position.toArray()).toEqual([-2380,122,-40]); // First turn, not the far end of the chapter.
  for(let i=0;i<60 && p.mode==='tour';i++){
    const rotor=p.sim.position.clone(),eye=p.sim.eye.clone();p.advance(w,lens,axes,look,.1,false,2**1023);
    expect(w.boomClear(rotor,eye,p.sim.position,p.sim.eye)).toBe(true);
    if(p.mode==='tour')speedsOnApproach.push(p.sim.velocity.length());
  }
  expect(speedsOnApproach.length).toBeGreaterThan(5);
  expect(speedsOnApproach.at(-1)).toBeLessThan(speedsOnApproach[1]/10);
  expect(p).toMatchObject({mode:'still',stop:'sea',reason:null,remaining:0});
  expect(p.sim.position.toArray()).toEqual(SCENIC_STOPS[4].point);expect(p.sim.velocity.length()).toBe(0);
});
