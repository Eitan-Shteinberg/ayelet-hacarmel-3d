import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MathUtils, Vector3, type Object3D } from 'three';
import { photos } from './photoReferences';
import { photoViewport, referenceCamera } from './photoMatch';
import { TerrainElevationIndex } from './terrainCollision';
import type { SceneMetadata } from '../types';
import { photoSun } from './solar';

it('registers the two licensed 4:3 photographs to the existing meshes, independently of the navigable camera', async () => {
  const dir = resolve('public','data'), loader = new GLTFLoader(), roots = new Map<string,Object3D>();
  const meta: SceneMetadata = JSON.parse(readFileSync(resolve(dir,'scene-metadata.json'),'utf8'));
  for (const [id,file] of [['site-existing','site-existing'],['terrain-regional','regional'],['terrain-carmel-crest','carmel-crest']]) {
    const bytes = Uint8Array.from(readFileSync(resolve(dir,`terrain-${file}.glb`)));
    roots.set(id,(await loader.parseAsync(bytes.buffer,'')).scene);
  }
  const terrain = new TerrainElevationIndex(meta.terrain,'existing',roots);
  const credits = readFileSync(resolve('public','photo-references','CREDITS.txt'),'utf8');
  for (const p of photos) {
    const c=p.camera, g=terrain.groundY(p.station.east,-p.station.north);
    expect(g).toBeCloseTo(p.id==='east' ? 232.17 : 476.12,1);
    const lens=referenceCamera(p,g)!;
    expect(lens.position.toArray()).toEqual([p.station.east,c.eyeASL,-p.station.north]);
    expect(referenceCamera(p,c.eyeASL+1)).toBeNull();
    expect(lens.aspect).toBe(p.width/p.height);
    expect(MathUtils.radToDeg(2*Math.atan(c.sensorHeightMm/(2*c.focalMm)))).toBeCloseTo(lens.fov,1);
    const gaze = lens.getWorldDirection(new Vector3());
    expect(MathUtils.radToDeg(Math.atan2(gaze.x,-gaze.z))+ (gaze.x<0 ? 360 : 0)).toBeCloseTo(c.heading,8);
    expect(MathUtils.radToDeg(Math.asin(gaze.y))).toBeCloseTo(c.pitch,8);
    expect(lens.up.toArray()).toEqual([0,1,0]);
    expect(credits).toContain(p.image); expect(credits).toContain(p.author); expect(credits).toContain(p.licenseUrl);
    expect(credits).toContain(p.originalSha256); expect(credits).toContain(p.source);
    const sun = photoSun(p.taken.replace(' ','T')+p.utcOffset,p.station.lat,p.station.lon,'clear');
    expect(Math.abs(sun.azimuthCompassDeg - (p.id==='east' ? 233 : 194))).toBeLessThan(1.5);
    expect(Math.abs(sun.altitudeDeg - (p.id==='east' ? 30 : 43))).toBeLessThan(1);
  }
});

it.each([[390,844],[1280,720]])('uses the photo rectangle, not a crop of the viewport, at %d × %d', (width,height) => {
  const availableHeight = height-200, w=Math.min(width,availableHeight*4/3), h=w*3/4;
  const left=(width-w)/2, top=60+(availableHeight-h)/2;
  const r=photoViewport({left,bottom:top+h,width:w,height:h},{left:0,top:0,height});
  expect(r.width/r.height).toBeCloseTo(4/3,10);
  expect([r.x,height-r.y-r.height]).toEqual([left,top]);
  // The same photo-relative 28.7%/16.7% point stays there after projection/resizing.
  const camera = referenceCamera(photos[0],232.17)!;
  const control = new Vector3(.287*2-1,1-.167*2,.99).unproject(camera).project(camera);
  expect((r.x+(1+control.x)*r.width/2-left)/w).toBeCloseTo(.287,9);
  expect((height-r.y-(1+control.y)*r.height/2-top)/h).toBeCloseTo(.167,9);
});
