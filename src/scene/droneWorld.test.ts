// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Group, Vector3 } from 'three';
import { expect, it } from 'vitest';
import type { SceneMetadata, TreeTuple } from '../types';
import { buildDroneWorld, DroneSolids, droneRootKeys } from './droneWorld';

it('does not mistake a registered placeholder with no geometry for a ready physical layer',() => {
  const {terrain}:SceneMetadata=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
  const expected=new Map(droneRootKeys('proposed').map(k=>[k,new Group()]));
  expect(buildDroneWorld(terrain,expected,'proposed',[])).toBeNull();
});

it('uses only existing-tree source codes and their existing ground datum',()=>{
  const existing=new DroneSolids(), proposed=new DroneSolids();
  const sample: TreeTuple[]=[[1,90,2,2,9,0,2,52],[-8,71,10,3,7,0,0]];
  existing.addTrees(sample,'existing'); proposed.addTrees(sample,'proposed');
  const hit=(s:DroneSolids,x:number,y:number,z:number)=>s.intersects(new Vector3(x,y,z),new Vector3(x,y,z),.8);
  expect(hit(existing,1,58,2)).toBe(true); expect(hit(proposed,1,58,2)).toBe(false);
  expect(hit(proposed,-8,75,10)).toBe(true); expect(hit(existing,-8,75,10)).toBe(false);
});
