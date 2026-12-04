import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SceneMetadata } from '../types';
import { OrthographicCamera, Vector3 } from 'three';
import { computeSolarPosition } from './solar';
import { fitSunShadow } from './shadow';

it('adds 1 km of low eastern caster depth without widening or moving the XY texel grid', () => {
  const points = [-55,65].flatMap(x => [85,145].flatMap(y => [-120,90].map(z => new Vector3(x,y,z))));
  for (const resolution of [1024,2048]) for (const [hour, expected] of [[7,1000],[7.75,1000],[12,220],[17,220]]) {
    const direction = computeSolarPosition('equinox', hour).direction, sun = new Vector3(...direction);
    const fit = fitSunShadow(points, direction, resolution);
    expect(fit.upstream).toBe(expected);
    const right = new Vector3().crossVectors(new Vector3(0,1,0),sun).normalize(), up = new Vector3().crossVectors(sun,right);
    for (const [axis, extent] of [[right,fit.width],[up,fit.height]] as const) {
      const projected = points.map(p => p.dot(axis));
      const min = Math.min(...projected), max = Math.max(...projected);
      expect(extent).toBeCloseTo(max-min+36, 9);
      const texel = extent/resolution;
      expect(fit.target.dot(axis)/texel).toBeCloseTo(Math.round((min+max)/(2*texel)), 9);
    }
    const camera = new OrthographicCamera(-fit.width/2,fit.width/2, fit.height/2,-fit.height/2,fit.near,fit.far);
    camera.position.copy(fit.eye); camera.lookAt(fit.target); camera.updateMatrixWorld(true);
    const front = points.reduce((a,b) => a.dot(sun) > b.dot(sun) ? a : b);
    const caster = (dist: number) => front.clone().addScaledVector(sun, dist).project(camera);
    expect(Math.max(...caster(expected-1).toArray().map(Math.abs))).toBeLessThan(1);
    expect(caster(expected+1).z).toBeLessThan(-1);
  }
});

it('includes the measured interior high point when low eastern sunlight aligns it with a site receiver', () => {
  const { terrain }: SceneMetadata = JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'), 'utf8'));
  const high = terrain.carmel_crest.interior_high_point;
  const top = new Vector3(high.local_en[0],high.m,-high.local_en[1]), receiver = new Vector3(0,95,0);
  const dir = top.clone().sub(receiver).normalize().toArray();
  const points = [receiver, receiver.clone().add(new Vector3(25,5,20))];
  const old = fitSunShadow(points, dir, 1024);
  const fit = fitSunShadow(points, dir, 1024, terrain.carmel_crest);
  const camera = new OrthographicCamera(-fit.width/2,fit.width/2,fit.height/2,-fit.height/2,fit.near,fit.far);
  camera.position.copy(fit.eye); camera.lookAt(fit.target); camera.updateMatrixWorld(true);
  expect(fit.upstream).toBeGreaterThan(7000);
  expect(Math.max(...top.project(camera).toArray().map(Math.abs))).toBeLessThan(1);
  expect([fit.width,fit.height]).toEqual([old.width,old.height]);
});
