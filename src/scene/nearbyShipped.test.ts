import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PerspectiveCamera, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { nearbyCandidates, NearbyRoadIndex } from '../lib/nearbyLabels';
import { constrainFreeCamera, TerrainElevationIndex } from '../lib/terrainCollision';
import { attachNearbyGeometry, decodeNearbyDirectory } from '../lib/useNearbyDirectory';
import type { SceneMetadata } from '../types';
import { NearbyLabelDepth } from './nearbyOcclusion';

it('projects only the documented planning badge at each shipped street eye above the actual road surface', async () => {
  const file = (name: string) => resolve('public','data',name);
  const meta: SceneMetadata = JSON.parse(readFileSync(file('scene-metadata.json'),'utf8'));
  const data = (name: string) => JSON.parse(readFileSync(file(name),'utf8'));
  const directory = attachNearbyGeometry(decodeNearbyDirectory(data('local-wayfinding.json')),data('local-wayfinding-geometry.json'));
  const roots = new Map<string,Object3D>(), loader = new GLTFLoader();
  for (const [key,name] of [['site-proposed','terrain-site-proposed'],['terrain-regional','terrain-regional'],
    ['roundabouts','roundabouts'],['retaining-walls','retaining-walls'],['buildings-planned-other','buildings-planned-other'],
    ['buildings-public','buildings-public']]) {
    const bytes = Uint8Array.from(readFileSync(file(`${name}.glb`)));
    roots.set(key,(await loader.parseAsync(bytes.buffer,'')).scene);
  }
  const ground = new TerrainElevationIndex(meta.terrain,'proposed',roots);
  const roads = new NearbyRoadIndex(directory), depth = new NearbyLabelDepth(roots,ground);
  for (const [preset,id] of [['street3_eye','planned-street-3'],['street5_eye','planned-street-5']] as const) {
    const pose = meta.camera_presets[preset], camera = new PerspectiveCamera(46,390/844,.6,25000);
    const aim = new Vector3(...pose.target);
    camera.position.fromArray(pose.pos); constrainFreeCamera(ground,camera.position,aim); camera.lookAt(aim); camera.updateMatrixWorld();
    const labels = nearbyCandidates(directory,roads,camera,(x,z) => ground.groundY(x,z),390,844,true,
      camera.position.distanceTo(aim),'all',null,null,new Map());
    expect(labels.map(c=>c.id),preset).toEqual([id]);
    expect(depth.hidesLabel(camera.position,labels[0].world),preset).toBe(false);
  }
});
