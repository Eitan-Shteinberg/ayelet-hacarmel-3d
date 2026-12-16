// @vitest-environment node
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { DroneAxes } from '../store/drone';
import type { Plot1961, SceneMetadata } from '../types';
import { DroneSimulation, flightLens } from './droneSimulation';
import { makeDroneModel } from './DroneModel';
import { DroneSolids, DroneWorld, FLIGHT_CEILING_ASL_M, ROTOR_CLEARANCE } from './droneWorld';

const chart = {regional_bounds_local:[-1000,-1000,1000,1000],carmel_crest:{bounds_local:[1000,-600,2300,600]}} as SceneMetadata['terrain'];
const flat = {groundY:()=>0,heightIn:()=>0};
const plot = {plot:'1',centroid_3js:[-48,0,-28],buildings:[]} as unknown as Plot1961;
const lens = flightLens(16/9,false);
const neutral: DroneAxes = {forward:0,right:0,lift:0,turn:0,boost:false}, look = {yaw:0,pitch:0};
const world = () => new DroneWorld(chart,flat,new DroneSolids());
function launch(w: DroneWorld, cameraLens=lens) {
  const sim = new DroneSimulation();
  expect(sim.launch(w,plot,'existing',cameraLens)).toBe(true);
  return sim;
}
function fly(sim: DroneSimulation, w: DroneWorld, axes: Partial<DroneAxes>, seconds: number, fps=60, reduced=false,rate=1) {
  let status: ReturnType<DroneSimulation['advance']> = 'loading';
  for (let i=0; i<Math.round(seconds*fps); i++)
    status=sim.advance(w,{...neutral,...axes},look,1/fps,lens,reduced,rate);
  return status;
}

describe('metre-scale hover and chase',() => {
  it('moves nose-first, strafes right, climbs, and turns clockwise independently of camera pitch',() => {
    const w=world(), sim=launch(w), h=sim.heading;
    const fwd=new Vector3(Math.sin(h),0,-Math.cos(h)), right=new Vector3(Math.cos(h),0,Math.sin(h));
    for (const [axis,dir] of [['forward',fwd],['right',right],['lift',new Vector3(0,1,0)]] as const) {
      sim.brake(); const from=sim.position.clone();
      fly(sim,w,{[axis]:1},1);
      expect(sim.position.clone().sub(from).normalize().dot(dir)).toBeCloseTo(1,8);
    }
    sim.brake(); const still=sim.position.clone();
    sim.advance(w,neutral,{yaw:.4,pitch:.1},1/60,lens,false);
    fly(sim,w,{turn:1},1);
    expect(sim.heading-h).toBeCloseTo(1.92,8); expect(sim.position).toEqual(still);
  });

  it('integrates 30/60/144Hz comparably and caps a suspended-tab delta',() => {
    const w=world(), traces=[30,60,144].map(fps=>{
      const sim=launch(w);
      fly(sim,w,{forward:.9,right:.35,turn:.3,lift:.1,boost:true},3,fps);
      return sim;
    });
    for (const sim of traces.slice(1)) {
      expect(sim.position.distanceTo(traces[0].position)).toBeLessThan(.12);
      expect(sim.eye.distanceTo(traces[0].eye)).toBeLessThan(.16);
      expect(sim.heading).toBeCloseTo(traces[0].heading,8);
    }
    const before=traces[0].position.clone();
    traces[0].advance(w,{...neutral,forward:1,boost:true},look,60,lens,false);
    expect(traces[0].position.distanceTo(before)).toBeLessThanOrEqual(3.61);
  });

  it('brakes immediately, damps released input to an exact rest, and relaunches deterministically',() => {
    const w=world(), sim=launch(w), home=sim.home.clone(), originalEye=sim.eye.clone();
    fly(sim,w,{forward:1,right:.5,turn:.3},1);
    sim.brake(); expect(sim.velocity.lengthSq()).toBe(0);
    const halt=sim.position.clone();
    fly(sim,w,{},.5); expect(sim.position).toEqual(halt);
    fly(sim,w,{right:1},1,60,false,8);expect(sim.velocity.length()).toBeGreaterThan(90);
    fly(sim,w,{},3,60,false,8);
    const still=sim.position.clone(), eye=sim.eye.clone();
    fly(sim,w,{},2); expect(sim.position).toEqual(still); expect(sim.eye).toEqual(eye); expect(sim.roll).toBe(0);
    expect(sim.launch(w,plot,'existing',lens)).toBe(true);
    expect(sim.position).toEqual(home); expect(sim.eye).toEqual(originalEye);
    expect(sim.telemetry(w,'flying')).toMatchObject({height:29,speed:0,distance:0});
  });

  it('keeps four separated rotor hubs in the lower middle of phone and desktop frames without horizon roll',() => {
    for (const [aspect,mobile] of [[320/640,true],[360/740,true],[390/844,true],[844/390,true],[16/9,false],[21/9,false]] as const) {
      const w=world(), l=flightLens(aspect,mobile), sim=launch(w,l), cam=new PerspectiveCamera();
      sim.frame(cam,l);
      const p=sim.position.clone().project(cam);
      expect(p.x).toBeCloseTo(0,7); expect(p.y).toBeCloseTo(-.24,7);
      const right=new Vector3(1,0,0).applyQuaternion(cam.quaternion);
      expect(right.y).toBeCloseTo(0,8);
      const modelCoordinates=(x:number,z:number) => new Vector3(x,.12,z)
        .applyAxisAngle(new Vector3(0,1,0),-sim.heading).add(sim.position).project(cam);
      const tips=[-.57,.57].flatMap(x=>[-.32,.32].map(z=>modelCoordinates(x,z)));
      const width=(Math.max(...tips.map(v=>v.x))-Math.min(...tips.map(v=>v.x)))/2;
      if (mobile&&aspect<1) {
        // The rotor tips do not all point sideways at once. Measure the actual
        // blades over one half-turn instead of treating their swept boxes as solid.
        const model=makeDroneModel();
        try {
          model.root.position.copy(sim.position);model.root.rotation.y=-sim.heading;model.root.updateMatrixWorld(true);
          const props=model.root.getObjectByName('Four propellers') as InstancedMesh;
          const attr=props.geometry.getAttribute('position'),matrix=new Matrix4(),v=new Vector3();
          let sum=0;
          for(let phase=0;phase<12;phase++){
            model.spin(phase*Math.PI/12);let left=Infinity,right=-Infinity;
            for(let i=0;i<props.count;i++){
              props.getMatrixAt(i,matrix);matrix.premultiply(props.matrixWorld);
              for(let j=0;j<attr.count;j++){
                const x=v.fromBufferAttribute(attr,j).applyMatrix4(matrix).project(cam).x;
                left=Math.min(left,x);right=Math.max(right,x);
              }
            }
            sum+=(right-left)/2;
          }
          expect(sum/12).toBeGreaterThanOrEqual(.22);expect(sum/12).toBeLessThanOrEqual(.24);
        } finally {model.dispose();}
      } else {expect(width).toBeGreaterThan(.13);expect(width).toBeLessThan(.22);}
      const hubs=[-.40,.40].flatMap(x=>[-.32,.32].map(z=>modelCoordinates(x,z)));
      const minGap=Math.min(...hubs.flatMap((a,i)=>hubs.slice(i+1).map(b=>Math.hypot((a.x-b.x)*aspect,a.y-b.y))));
      expect(minGap).toBeGreaterThan(.009);
    }
  });

  it('reduces tilt without changing flight speed or direction',() => {
    const w=world(), standard=launch(w), reduced=launch(w);
    for (const [sim,less] of [[standard,false],[reduced,true]] as const)
      fly(sim,w,{forward:1,right:.4},2,60,less);
    expect(reduced.position).toEqual(standard.position);
    expect(Math.abs(reduced.pitch)).toBeLessThan(Math.abs(standard.pitch)/3);
    expect(Math.abs(reduced.roll)).toBeLessThan(Math.abs(standard.roll)/3);
  });
});

it('projects even the largest selection to clear chart travel, with the same bounded work as an oversize request',()=>{
  const traces=[2**20,2**1023].map(scale=>{
    const height=vi.fn(flat.heightIn), w=new DroneWorld(chart,{groundY:flat.groundY,heightIn:height},new DroneSolids());
    const sim=new DroneSimulation(),origin=new Vector3(0,60,0);
    expect(sim.place(w,origin,0,.35,lens)).toBeNull();height.mockClear();
    expect(sim.advance(w,{...neutral,forward:1,boost:true},look,.1,lens,false,scale)).toBe('limited');
    const calls=height.mock.calls.length;
    expect(calls).toBeLessThan(200);expect(sim.reason).toBe('boundary');
    expect(sim.position.z).toBeLessThan(-995);expect(w.inside(sim.position.x,sim.position.z)).toBe(true);
    expect(sim.telemetry(w,'limited').speed).toBe(0);
    const cam=new PerspectiveCamera();sim.frame(cam,lens);
    expect([...cam.matrixWorld.elements,sim.pitch,sim.roll].every(Number.isFinite)).toBe(true);
    const stopped=sim.position.clone();sim.advance(w,neutral,look,.1,lens,false,scale);expect(sim.position).toEqual(stopped);
    sim.advance(w,{...neutral,lift:1},look,.1,lens,false,scale);
    expect(sim.position.y).toBeCloseTo(748.2);expect(sim.eye.y+ROTOR_CLEARANCE).toBeLessThanOrEqual(FLIGHT_CEILING_ASL_M);
    return {stopped,calls};
  });
  expect(traces[1]).toEqual(traces[0]);
});

it.each(['solid','terrain','boom'] as const)('checks the whole %s sweep before advancing even when the endpoint is clear',kind=>{
  const ground={groundY:flat.groundY,heightIn:(x0:number,_z0:number,x1:number)=>kind==='terrain'&&x0<=85.01&&x1>=85 ? 100 : 0};
  const w=new DroneWorld(chart,ground,new DroneSolids()),sim=new DroneSimulation(),from=new Vector3(0,60,0);
  expect(sim.place(w,from,0,.35,lens)).toBeNull();const eye=sim.eye.clone();
  if(kind!=='terrain'){
    const wall=new Mesh(new BoxGeometry(.02,kind==='solid'?100:.1,kind==='solid'?18:.1));
    wall.position.copy(kind==='solid'?from:from.clone().lerp(eye,.5)).setX(85);w.solids.addRoot(wall);
  }
  const beyond=from.clone().setX(170);
  expect(w.contact(beyond,beyond)).toBeNull();
  expect(w.constraint(from,beyond)).toBe(kind==='boom'?null:kind);
  const status=sim.advance(w,{...neutral,right:1},look,.1,lens,false,2**1023);
  expect(status).not.toBe('flying');
  if(kind==='boom')expect(sim.reason).toBe('camera');
  // The lens may shorten/raise slightly at the boom-only obstacle, but cannot
  // emerge on its far side with an unchecked intermediate sweep.
  expect(sim.position.x).toBeGreaterThan(80);expect(sim.position.x).toBeLessThan(kind==='boom'?90:85);
  expect(w.contact(from,sim.position)).toBeNull();expect(w.boomClear(from,eye,sim.position,sim.eye)).toBe(true);
  expect(w.contact(eye,sim.eye,.28)).toBeNull();expect(sim.velocity.length()).toBe(0);
});

it('sweeps the rotor volume through a thin, transformed instance and does not seal the street alongside a rotated block',() => {
  const solids=new DroneSolids(), mesh=new InstancedMesh(new BoxGeometry(.06,30,30),undefined,1);
  mesh.setMatrixAt(0,new Matrix4().makeRotationY(Math.PI/4)); const group=new Group();
  group.position.set(13,20,7); group.add(mesh); solids.addRoot(group);
  const a=new Vector3(-3,20,7), b=new Vector3(27,20,7);
  expect(solids.intersects(a,b,.8)).toBe(true);
  expect(solids.intersects(a,a,.8)).toBe(false); expect(solids.intersects(b,b,.8)).toBe(false);
  expect(solids.intersects(new Vector3(20,20,0),new Vector3(23,20,2),.8)).toBe(false);
});

it('never cuts the boom, its return path, or the rotors through a facade during a boosted sideways pass and turn',() => {
  const w=world(), sim=launch(w);
  const wall=new Mesh(new BoxGeometry(55,80,.08)); wall.position.set(0,20,-12); w.solids.addRoot(wall);
  let limited=false;
  for (let i=0;i<220;i++) {
    const from = sim.position.clone(), eye=sim.eye.clone();
    const status=sim.advance(w,{...neutral,right:1,turn:i<110? .45:0,boost:true},look,1/30,lens,false,4);
    limited ||= status!=='flying';
    expect(w.contact(from,sim.position)).toBeNull();
    expect(w.contact(eye,sim.eye,.28)).toBeNull();
    expect(w.contact(sim.position,sim.eye)).toBeNull();
    expect(w.boomClear(from,eye,sim.position,sim.eye)).toBe(true);
  }
  expect(limited).toBe(true);
});

it('cannot tunnel through a missed-by-point-sampling ridge, the sea floor, or the uncharted crest notch',() => {
  const ground={groundY:flat.groundY,heightIn:(x0:number,z0:number,x1:number,z1:number)=>
    x0<=.99 && x1>=.98 && z0<=.52 && z1>=.51 ? 8 : .05};
  const w=new DroneWorld(chart,ground,new DroneSolids());
  expect(w.contact(new Vector3(-5,5,0),new Vector3(7,5,0))).toBe('limited');
  expect(w.contact(new Vector3(-5,12,0),new Vector3(7,12,0))).toBeNull();
  expect(w.contact(new Vector3(-50,5,0),new Vector3(-50,.80,0))).toBe('limited');
  expect(w.contact(new Vector3(999,20,700),new Vector3(1002,20,700))).toBe('limited');
  expect(w.contact(new Vector3(999,20,590),new Vector3(1002,20,590))).toBeNull();
});

it('launches above crest-height ground, stops at the independent 750 m envelope, and can strafe or descend from it',()=>{
  const w=new DroneWorld(chart,{heightIn:()=>543,groundY:()=>543},new DroneSolids());
  for (const [aspect,mobile] of [[390/844,true],[16/9,false]] as const) {
    const l=flightLens(aspect,mobile), sim=launch(w,l);
    let status: ReturnType<DroneSimulation['advance']>='loading';
    for (let i=0; i<160; i++) status=sim.advance(w,{...neutral,lift:1,boost:true},look,.1,l,false);
    expect(status).toBe('limited'); expect(sim.velocity.y).toBe(0);
    expect(sim.position.y).toBeCloseTo(748.2,6); expect(sim.eye.y).toBeGreaterThan(sim.position.y);
    expect(sim.eye.y+ROTOR_CLEARANCE).toBeLessThanOrEqual(FLIGHT_CEILING_ASL_M);
    expect(w.contact(sim.position,sim.eye)).toBeNull();
    const atLimit=sim.position.clone(), above=atLimit.clone().setY(749.3);
    expect(w.contact(atLimit,above)).toBe('limited');
    for (let i=0; i<12; i++) sim.advance(w,{...neutral,lift:1,right:1},look,.1,l,false);
    expect(sim.position.distanceTo(atLimit)).toBeGreaterThan(5); expect(sim.position.y).toBe(atLimit.y);
    for (let i=0; i<12; i++) sim.advance(w,{...neutral,lift:-1},look,.1,l,false);
    expect(sim.position.y).toBeLessThan(atLimit.y-5);
  }
});
