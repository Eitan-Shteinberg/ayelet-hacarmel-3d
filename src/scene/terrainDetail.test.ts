// @vitest-environment node
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {BufferGeometry,Float32BufferAttribute,Group,Mesh,Ray,Raycaster,Vector3} from 'three';
import {expect,it,vi} from 'vitest';
import {SCENIC_STOPS} from '../lib/scenicStops';
import {detailWindow} from '../lib/geo';
import {SEA_SURFACE_Y} from '../lib/coast';
import type {SceneMetadata} from '../types';
import type {FlightFix,Point3} from '../store/flightGuide';
import {SettledGaze,TerrainDetailRay} from './terrainDetail';

const dir=resolve('public','data');
const {terrain}:SceneMetadata=JSON.parse(readFileSync(resolve(dir,'scene-metadata.json'),'utf8'));
const {site_bounds_local:site,regional_bounds_local:region}=terrain;
const fix=(eye:Point3,target:Point3)=>({eye,target} as FlightFix);

it('projects past the chase target to the first actual fitted face, including a ridge on an upward ray',()=>{
  const scene=new Group(),g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([
    -30,-80,70,-30,90,0,-30,-80,-70,
     340,-80,70,340,90,0,340,-80,-70,
  ],3));
  scene.position.set(-1100,110,30);scene.add(new Mesh(g));
  const picker=new TerrainDetailRay([scene],site,region);
  const x=-1300;
  expect(picker.tile(fix([x,120,30],[x+5,120.4,30]))).toEqual(detailWindow(-1130,-30,171,site,region));
  expect(picker.tile(fix([x,120,30],[x-5,120.4,30]))).toBeNull();
  expect(picker.tile(fix([x,120,30],[x,120,30]))).toBeNull();
  expect(picker.tile(fix([-2300,120,30],[-2200,120,30]))).toBeNull();
});

it('agrees with Three raycasting at stops and along the shipped ridge-to-sea corridor, with bounded warm face work',async()=>{
  const loader=new GLTFLoader();
  const roots=await Promise.all(['site-proposed','regional','carmel-crest'].map(async name=>
    (await loader.parseAsync(Uint8Array.from(readFileSync(resolve(dir,`terrain-${name}.glb`))).buffer,'')).scene));
  const picker=new TerrainDetailRay(roots,site,region), native=new Raycaster(), eyes:Vector3[]=[];
  const points=SCENIC_STOPS.map(s=>new Vector3(...s.point));
  for(let i=1;i<points.length;i++)for(let j=0;j<8;j++)eyes.push(points[i-1].clone().lerp(points[i],j/8));
  eyes.push(points.at(-1)!);
  const probes=eyes.flatMap(eye=>[.12,.36,.78].map(dip=>
    fix(eye.toArray(),eye.clone().add(new Vector3(eye.x < -2500 ? 1 : -1,-dip,.06)).toArray())));
  const expected=probes.map(({eye,target})=>{
    native.ray.origin.fromArray(eye);
    native.ray.direction.fromArray(target).sub(native.ray.origin).normalize();
    native.far=800;
    const h=native.intersectObjects(roots,true)[0];
    return h && h.point.y>SEA_SURFACE_Y ? detailWindow(h.point.x,-h.point.z,h.distance,site,region) : null;
  });
  expect(expected.some(Boolean)).toBe(true);expect(expected.some(t=>!t)).toBe(true);
  // Count actual narrow-phase calls, not elapsed milliseconds (host-dependent).
  let count=0,max=0;
  const original=Ray.prototype.intersectTriangle;
  const spy=vi.spyOn(Ray.prototype,'intersectTriangle').mockImplementation(function(this:Ray,...args){
    count++;return original.apply(this,args);
  });
  try {
    probes.forEach((f,i)=>{
      count=0;expect(picker.tile(f)).toEqual(expected[i]);max=Math.max(max,count);spy.mockClear();
    });
    expect(max).toBeLessThan(16000);
    console.info(`Ridge-to-sea display probes: ${probes.length}; maximum candidate triangles: ${max}.`);
  } finally {spy.mockRestore();}
  const project=vi.fn((f:FlightFix)=>picker.tile(f));
  const gaze=new SettledGaze(), still=probes.find((_,i)=>expected[i])!;
  for(let i=0;i<80;i++)gaze.sample(i*.2,fix([i*12,140,0],[i*12+3,139,0]),project);
  expect(project).not.toHaveBeenCalled();
  for(let i=0;i<300;i++)gaze.sample(16+i*.2,still,project);
  expect(project).toHaveBeenCalledTimes(1); // One trace for a full minute at hover.
});
