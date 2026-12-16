// @vitest-environment node
import { BoxGeometry, Group, Mesh, PerspectiveCamera, PlaneGeometry, Scene, type Camera, type Object3D } from 'three';
import { expect, it, vi } from 'vitest';
import type { Plot1961, SceneMetadata } from '../types';
import { useDrone } from '../store/drone';
import { DroneFlightPass } from './DroneFlight';

it('draws once with the untouched explorer camera while waiting, isolates the flight lens, and drops it on root loss or exit',()=>{
  const scene=new Scene(), normal=new PerspectiveCamera(35,1.3,1,12000);
  let roots=new Map<string,Object3D>();
  normal.position.set(-238,210,-85); normal.lookAt(12,85,-43); normal.rotateZ(.03); normal.updateMatrixWorld();
  const saved=normal.toJSON(), gl={render:vi.fn<(_:Scene,camera:Camera)=>void>()};
  const chart={site_bounds_local:[-100,-100,100,100],regional_bounds_local:[-300,-300,300,300],site_grid_step_m:10,
    regional_grid_step_m:30,carmel_peak_m:120,carmel_crest:{bounds_local:[300,-300,600,300],grid_step_m:30,peak_m:120},
    proposed_stats:{site_z_proposed_range:[0,0],site_z_existing_range:[0,0]}} as SceneMetadata['terrain'];
  for (const key of ['site-existing','terrain-regional','terrain-carmel-crest','osm-complex-buildings','osm-instances']) {
    const obj= key.startsWith('osm-') ? new Mesh(new BoxGeometry()) :
      new Mesh(new PlaneGeometry(200,200).rotateX(-Math.PI/2));
    if (key.startsWith('osm-')) obj.position.x=125;
    if (key==='terrain-carmel-crest') obj.position.x=450;
    roots.set(key,obj); scene.add(obj);
  }
  const ship=new Group(); scene.add(ship);
  // An unrelated registered object covering the entire launch must never be treated as a solid.
  roots.set('virtual-flight-airframe',new Mesh(new BoxGeometry(500,500,500)));
  const city=roots.get('osm-instances')!; city.removeFromParent();
  const clock={elapsedTime:0}, size={width:1280,height:720};
  const frame={gl,scene,camera:normal,clock,size} as unknown as Parameters<DroneFlightPass['draw']>[0];
  const pass=new DroneFlightPass(chart,'existing',[]), plot={plot:'1',centroid_3js:[-48,0,-28],buildings:[]} as unknown as Plot1961;
  const get=useDrone.getState, sample=vi.spyOn(get(),'setTelemetry');
  let frames=0;
  const draw=()=>{ frames++; clock.elapsedTime+=1/60; pass.draw(frame,1/60,roots,ship,plot,false,false); };
  try {
    get().enter(); get().setInput('keys',{forward:1});
    draw(); expect(gl.render).toHaveBeenLastCalledWith(scene,normal); expect(ship.visible).toBe(false);
    scene.add(city); draw();
    const flight=gl.render.mock.lastCall![1], home=ship.position.clone();
    expect(flight).not.toBe(normal); expect(ship.visible).toBe(true);
    for (let i=0;i<20;i++) draw();
    expect(ship.position).toEqual(home); // Loading-time input did not leak into flight.
    get().adjustSpeed(1);get().adjustSpeed(1);get().setInput('keys',{forward:1});sample.mockClear();
    for (let i=0;i<60;i++) draw();
    expect(ship.position.distanceTo(home)).toBeGreaterThan(36);expect(get().telemetry.speed).toBeGreaterThan(36);
    expect(sample.mock.calls.length).toBeGreaterThan(2); expect(sample.mock.calls.length).toBeLessThanOrEqual(5);
    get().brake(); const stopped=ship.position.clone(); draw(); draw(); expect(ship.position).toEqual(stopped);
    roots=new Map(roots).set('unrelated-annotation',new Group()); draw();
    expect(ship.position).toEqual(stopped); expect(gl.render.mock.lastCall![1]).toBe(flight);
    get().setPaused(true); get().setInput('keys',{lift:1}); draw(); expect(ship.position).toEqual(stopped);
    get().setPaused(false); get().home(); draw(); expect(ship.position).toEqual(home);
    city.removeFromParent(); draw(); expect(ship.visible).toBe(false); expect(gl.render.mock.lastCall![1]).toBe(normal);
    expect(get().telemetry).toMatchObject({status:'loading',height:null,speed:null,heading:null,distance:null});
    clock.elapsedTime+=16; draw(); expect(get().telemetry).toMatchObject({status:'blocked',height:null,speed:null});
    scene.add(city); draw(); expect(gl.render.mock.lastCall![1]).toBe(flight);
    get().exit(); draw(); expect(gl.render.mock.lastCall![1]).toBe(normal); expect(ship.visible).toBe(false);
    expect(gl.render).toHaveBeenCalledTimes(frames); expect(normal.toJSON()).toEqual(saved);
  } finally { get().exit(); sample.mockRestore(); }
});
