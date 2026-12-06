import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { BoxGeometry, Mesh, PerspectiveCamera, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { NearbyLabelsOverlay } from '../components/NearbyLabelsOverlay';
import { TerrainElevationIndex } from '../lib/terrainCollision';
import type { ExistingPlace, NearbyDirectory } from '../lib/nearby';
import { useAppStore } from '../store/useAppStore';
import type { SceneMetadata } from '../types';
import { NearbyProjector } from './NearbyProjector';

type Frame = {camera: PerspectiveCamera; clock:{elapsedTime:number}; controls:{target:Vector3};
  size:{width:number;height:number;left:number;top:number}};
let frame: (s: Frame) => void;
vi.mock('@react-three/fiber', () => ({useFrame: (fn: typeof frame) => {frame=fn;}}));
vi.mock('./Occluders', () => ({useOccluderRoots: () => roots}));
const roots = new Map<string,Object3D>(), dir = resolve('public','data');
const meta: SceneMetadata = JSON.parse(readFileSync(resolve(dir,'scene-metadata.json'),'utf8'));
let ground: TerrainElevationIndex;
beforeAll(async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const [key,name] of [['site-proposed','terrain-site-proposed'],['terrain-regional','terrain-regional'],
    ['terrain-carmel-crest','terrain-carmel-crest'],['osm-complex-buildings','osm-complex']]) {
    const bytes = Uint8Array.from(readFileSync(resolve(dir,`${name}.glb`)));
    roots.set(key,(await loader.parseAsync(bytes.buffer,'')).scene);
  }
  ground = new TerrainElevationIndex(meta.terrain,'proposed',roots);
});
afterEach(() => { roots.delete('test-wall'); useAppStore.setState(useAppStore.getInitialState()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([true,false])('keeps clear onscreen labels painted for every motion frame (mobile=%s)', mobile => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const count = mobile ? 3 : 6, width = mobile ? 390 : 1280, height = mobile ? 844 : 720;
  const ref = {name_en:'Reference',name_he:'נקודה',pos_local:[0,0] as [number,number],lat:0,lon:0};
  const places: ExistingPlace[] = Array.from({length:count}, (_,i) => {
    const z = (i-(count-1)/2)*27;
    return {...ref,name_en:`Label ${i}`,id:`test-${i}`,kind:'landmark',status:'existing',in_model:true,pos_local:[215,-z],
      y_asl_m:ground.groundY(215,z)+3,verified_date:'2026-01-01',source:'fixture',source_url:'https://example.org/'};
  });
  const directory: NearbyDirectory = {verified_date:'2026-01-01',places,planned_streets:[],neighborhood_center:ref,departure:ref,
    regional_bounds_local:meta.terrain.regional_bounds_local,route4:[],coastline:[],attribution:'test'};
  useAppStore.setState({chooserOpen:false, cameraPreset:'overview', sunHour:12, lang:'en', nearbyEnabled:true});
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const labelRefs = {current:new Map<string,HTMLButtonElement>()}, plotBadgeRefs = {current:new Map<string,HTMLDivElement>()};
  const camera = new PerspectiveCamera(65,width/height,.6,25000);
  const target = new Vector3(215,ground.groundY(215,0)+7,0);
  const middle = Math.floor(count/2);
  const blockedZ = 75, ratio = (85-45)/(215-45);
  const wall = new Mesh(new BoxGeometry(2,100,5));
  wall.position.set(85,ground.groundY(85,blockedZ)+20, blockedZ*(1-ratio)-places[middle].pos_local[1]*ratio);
  roots.set('test-wall',wall);
  const s = {camera,controls:{target},size:{width,height,left:0,top:0},clock:{elapsedTime:0}};
  const move = (z: number, x = 45) => {
    camera.position.set(x, ground.groundY(x,z)+20, z);
    camera.lookAt(target); s.clock.elapsedTime += 1/60; act(() => frame(s));
  };
  const anchor = new Vector3(215,places[middle].y_asl_m!+4,-places[middle].pos_local[1]);
  const terrainClearance = () => {
    let min = Infinity;
    const point = new Vector3();
    for (let t=.01; t<1; t+=.01) {
      point.lerpVectors(camera.position,anchor,t);
      min = Math.min(min,point.y-ground.groundY(point.x,point.z));
    }
    return min;
  };
  try {
    act(() => root.render(h(Fragment,null,h(NearbyLabelsOverlay,{directory,labelRefs}),
      h(NearbyProjector,{directory,labelRefs,plotBadgeRefs,isMobile:mobile,terrain:meta.terrain}))));
    const buttons = [...labelRefs.current.values()];
    for (const el of buttons) Object.defineProperties(el,{offsetWidth:{value:40},offsetHeight:{value:24}});
    for (let i=0;i<60;i++) move(-12);
    expect(buttons.filter(b=>b.tabIndex===0)).toHaveLength(count);
    expect(terrainClearance()).toBeGreaterThan(0);
    expect(terrainClearance()).toBeLessThan(8); // Grazing the real slope, not labels in the sky.
    const initial = buttons[0].style.transform;
    for (let i=1;i<=120;i++) {
      move(-12+Math.sin(i/18)*11 + i*.12);
      expect(buttons.filter(b=>b.tabIndex===0),`frame ${i}`).toHaveLength(count);
    }
    expect(buttons[0].style.transform).not.toBe(initial);
    for (let i=1;i<=60;i++) move(20+(blockedZ-20)*i/60);
    for (let i=0;i<30;i++) move(blockedZ);
    expect(terrainClearance()).toBeGreaterThan(0); // Only the wall obscures this label.
    expect(buttons[middle].tabIndex).toBe(-1);
    expect(buttons.some(b=>b.tabIndex===0)).toBe(true);
    for (let i=0;i<30;i++) move(-12);
    expect(buttons[middle].tabIndex).toBe(0);
    for (let i=0;i<30;i++) move(0,650);
    expect(terrainClearance()).toBeLessThan(-5); // The regional ridge now sits between eye and badge.
    expect(Math.abs(anchor.clone().project(camera).x)).toBeLessThan(.8);
    expect(buttons[middle].tabIndex).toBe(-1);
    for (let i=0;i<30;i++) move(-12);
    expect(buttons[middle].tabIndex).toBe(0);
  } finally {act(() => root.unmount()); host.remove(); wall.geometry.dispose();}
});
