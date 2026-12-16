// @vitest-environment node
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {act,createElement as h,Fragment} from 'react';
import {createRoot,extend} from '@react-three/fiber';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {expect,it,vi} from 'vitest';
import {computeSolarPosition} from '../lib/solar';
import {hitHeightSource} from '../lib/cityEvidence';
import type {OsmBuildingInstance,SceneMetadata} from '../types';
import {CityContext} from './CityContext';
import {MediterraneanSea} from './MediterraneanSea';
import {ScenicDisplay} from './displayQuality';
import {Occluders} from './Occluders';

let city:{scene:THREE.Object3D};
vi.mock('@react-three/drei',()=>({useGLTF:()=>city}));
const file=(name:string)=>readFileSync(resolve('public','data',name));

it('changes display finishes without changing shipped footprint, instance, roof or sea geometry and restores the legacy finish',async()=>{
  const {terrain}:SceneMetadata=JSON.parse(file('scene-metadata.json').toString());
  const buildings:OsmBuildingInstance[]=JSON.parse(file('osm-buildings.json').toString());
  city=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(Uint8Array.from(file('osm-complex.glb')).buffer,'');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);extend(THREE);
  const texture=new THREE.Texture();
  vi.spyOn(THREE.TextureLoader.prototype,'load').mockImplementation((_url,loaded)=>{loaded?.(texture);return texture;});
  const root=createRoot({} as HTMLCanvasElement),scene=new THREE.Scene();
  const gl={render:vi.fn(),setPixelRatio(){},setSize(){}},solar=computeSolarPosition('equinox',17.5),clippingPlanes:THREE.Plane[]=[];
  try {
    await root.configure({gl:gl as unknown as THREE.WebGLRenderer,scene,frameloop:'never',dpr:1,size:{width:800,height:600,top:0,left:0}});
    const draw=(scenic:boolean)=>act(async()=>{root.render(h(ScenicDisplay.Provider,{value:scenic},h(Occluders,{children:h(Fragment,null,
      h(CityContext,{buildings,clippingPlanes,visible:true}),
      h(MediterraneanSea,{coast:terrain.coastline_local_en,regionalWest:terrain.regional_bounds_local[0],solar,scenic}))})));});
    const meshes=()=>{
      const result:THREE.Mesh[]=[];scene.traverse(o=>{if(o instanceof THREE.Mesh)result.push(o);});return result;
    };
    const instance=(name:string)=>scene.getObjectByName(name) as THREE.InstancedMesh;
    const color=(mesh:THREE.InstancedMesh,i:number)=>{const c=new THREE.Color();mesh.getColorAt(i,c);return c.toArray();};
    await draw(false);
    const original=meshes().map(m=>m.geometry.uuid);
    const body=instance('osm-existing-buildings'),roof=instance('osm-existing-flat-roofs');
    const matrices=body.instanceMatrix.array.slice(),legacy=color(roof,0);
    const sea=scene.getObjectByName('mediterranean-sea') as THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
    const shore=sea.geometry.attributes.position,first=terrain.coastline_local_en[0][1],last=terrain.coastline_local_en.at(-1)![1];
    for(let i=0;i<shore.count;i++) {
      if(-shore.getZ(i)<first || -shore.getZ(i)>last)expect(shore.getX(i)).toBeLessThanOrEqual(terrain.regional_bounds_local[0]);
    }
    const hit=()=>hitHeightSource({object:body,instanceId:1} as THREE.Intersection);
    expect(hit()).toBe(buildings[1].height_source);
    expect(color(roof,1)).not.toEqual(legacy);
    await draw(true);
    expect(sea.material.uniforms.uScenic.value).toBe(true);
    expect(meshes().map(m=>m.geometry.uuid)).toEqual(original);
    expect(body.instanceMatrix.array).toEqual(matrices);
    expect(scene.getObjectByName('osm-existing-solar-roofs')).toBeUndefined();
    expect(scene.getObjectByName('osm-existing-terracotta-roofs')).toBeUndefined();
    expect(color(roof,0)).toEqual(color(roof,1));
    const known=buildings.findIndex(b=>b.light_roof);
    expect(known).toBeGreaterThan(0);expect(color(roof,known)[0]).toBeGreaterThan(color(roof,0)[0]);
    expect(hit()).toBe(buildings[1].height_source);
    await draw(false);
    expect(color(roof,0)).toEqual(legacy);expect(color(roof,1)).not.toEqual(legacy);
    expect(sea.material.uniforms.uScenic.value).toBe(false);expect(gl.render).not.toHaveBeenCalled();
  } finally {await act(async()=>root.unmount());vi.restoreAllMocks();vi.unstubAllGlobals();}
});
