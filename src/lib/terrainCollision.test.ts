import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Object3D, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SEA_SURFACE_Y } from './coast';
import { setTerrainNormals } from '../scene/terrainMaps';
import { CAMERA_CLEARANCE_M, constrainFreeCamera, MAX_ALTITUDE_M, TerrainElevationIndex } from './terrainCollision';
import type { SceneMetadata } from '../types';

const dir = resolve('public', 'data');
const meta: SceneMetadata = JSON.parse(readFileSync(resolve(dir, 'scene-metadata.json'), 'utf8'));
const roots = new Map<string, Object3D>();
let proposed: TerrainElevationIndex, existing: TerrainElevationIndex;
beforeAll(async () => {
  const loader = new GLTFLoader();
  for (const [key, file] of [['site-proposed', 'site-proposed'], ['site-existing', 'site-existing'], ['terrain-regional', 'regional'], ['terrain-carmel-crest', 'carmel-crest']]) {
    const bytes = Uint8Array.from(readFileSync(resolve(dir, `terrain-${file}.glb`)));
    roots.set(key, (await loader.parseAsync(bytes.buffer, '')).scene);
  }
  proposed = new TerrainElevationIndex(meta.terrain, 'proposed', roots);
  existing = new TerrainElevationIndex(meta.terrain, 'existing', roots);
});

it('samples the actual graded streets, natural ground, stitched seam, ridge, beach and sea', () => {
  expect(proposed.groundY(3.93, 247.22)).toBeCloseTo(94.87203, 4);
  expect(existing.groundY(3.93, 247.22)).toBeCloseTo(98.07826, 4);
  expect(proposed.groundY(100, 70)).toBeCloseTo(127.27840, 4);
  expect(proposed.groundY(319, -110)).toBeCloseTo(237.41959, 4);
  expect(proposed.groundY(321, -111)).toBeCloseTo(237.88039, 4);
  expect(proposed.groundY(340, -110)).toBeCloseTo(240.56038, 4);
  expect(proposed.groundY(1840, 1060)).toBeCloseTo(351.72049, 4);
  expect(proposed.groundY(-2548, 0)).toBeCloseTo(0.32344, 4); // First coastal half-cell.
  expect(proposed.groundY(-3000, 0)).toBe(SEA_SURFACE_Y); // Seabed is at -14.
  expect(proposed.groundY(-6000, 0)).toBe(SEA_SURFACE_Y); // Beyond the land mesh.
});

it('matches a barycentric interior sample of every shipped terrain triangle', () => {
  let worst = 0;
  for (const [key, root] of roots) {
    const terrain = key === 'site-existing' ? existing : proposed;
    root.traverse(obj => {
      if (!(obj instanceof Mesh)) return;
      const { index, attributes: { position: p } } = obj.geometry;
      for (let i = 0; i < index!.count; i += 3) {
        const a = index!.getX(i), b = index!.getX(i+1), c = index!.getX(i+2);
        const x = .2*p.getX(a) + .3*p.getX(b) + .5*p.getX(c);
        const z = .2*p.getZ(a) + .3*p.getZ(b) + .5*p.getZ(c);
        const y = .2*p.getY(a) + .3*p.getY(b) + .5*p.getY(c);
        worst = Math.max(worst, Math.abs(terrain.groundY(x,z) - Math.max(SEA_SURFACE_Y, y)));
      }
    });

  }
  expect(worst).toBeLessThan(1e-6);
});

it('gives both sides of the physical 4.44 km join identical positions and lighting normals', () => {
  const { terrain } = meta;
  const [,s,e,n] = terrain.regional_bounds_local;
  const seams = ['terrain-regional','terrain-carmel-crest'].map(key => {
    const rim = new Map<number, number[]>();
    roots.get(key)!.traverse(obj => {
      if (!(obj instanceof Mesh)) return;
      setTerrainNormals(obj.geometry, terrain);
      const { position: p, normal } = obj.geometry.attributes;
      for (let i=0; i<p.count; i++) {
        const north = -p.getZ(i);
        if (p.getX(i) === e && north >= s && north <= n) {
          rim.set(north, [p.getY(i), ...new Vector3().fromBufferAttribute(normal, i).toArray()]);
        }
      }
    });
    return rim;
  });
  expect(seams[0].size).toBe(149);
  expect(seams[1]).toEqual(seams[0]);
  for (const [,x,y,z] of seams[0].values()) expect(Math.hypot(x,y,z)).toBeCloseTo(1,6);
});

it('uses a conservative bound for an unavailable layer without treating the regional hole as sea', () => {
  const pending = new TerrainElevationIndex(meta.terrain, 'existing', new Map([
    ['terrain-regional', roots.get('terrain-regional')!], ['site-proposed', roots.get('site-proposed')!],
  ]));
  expect(pending.ready).toBe(false);
  expect(pending.groundY(100, 70)).toBeGreaterThanOrEqual(existing.groundY(100, 70));
  expect(pending.groundY(100, 70)).toBeGreaterThan(240);
  expect(pending.groundY(340, -110)).toBe(existing.groundY(340, -110));
  const missingRegion = new TerrainElevationIndex(meta.terrain, 'proposed', new Map([['site-proposed', roots.get('site-proposed')!]]));
  expect(missingRegion.groundY(1840, 1060)).toBeGreaterThanOrEqual(351.72049);
  expect(missingRegion.groundY(100, 70)).toBe(proposed.groundY(100, 70));
});

it('clears both high points at their true heights and only uses the loading ceiling inside the crest', () => {
  const { carmel_crest: crest } = meta.terrain;
  const loading = new TerrainElevationIndex(meta.terrain, 'proposed', new Map([...roots].filter(([key]) => key !== 'terrain-carmel-crest')));
  for (const [[x,n], h] of [[crest.peak_local_en, crest.peak_m], [crest.interior_high_point.local_en, crest.interior_high_point.m]] as const) {
    expect(proposed.groundY(x,-n)).toBeCloseTo(h, 3);
    expect(loading.groundY(x,-n)).toBeGreaterThanOrEqual(h);
    const eye = new Vector3(x, h-10, -n), target = eye.clone().add(new Vector3(3,0,0));
    constrainFreeCamera(proposed, eye, target);
    expect(eye.y).toBeGreaterThanOrEqual(h+CAMERA_CLEARANCE_M-.001);
  }
  expect(loading.groundY(1950, -3000)).toBe(SEA_SURFACE_Y); // Unmodeled NW notch, not an oversized blanket floor.
  expect(loading.groundY(1840,1060)).toBeCloseTo(351.72049, 4);
});

it('protects the entire footprint and short view segment, even when point samples would miss a peak', () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    -2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2, .8, 90, .7,
  ], 3));
  geometry.setIndex([0,1,4, 1,2,4, 2,3,4, 3,0,4]);
  const root = new Group();
  root.add(new Mesh(geometry));
  root.position.set(1, 25, 0);
  const index = new TerrainElevationIndex(meta.terrain, 'proposed', new Map([['site-proposed', root]]));
  const eye = new Vector3(1, 1, 0), target = new Vector3(16, 0, 0);
  expect(index.groundY(1.8, .7)).toBeCloseTo(115, 4);
  expect(index.groundY(1, 0)).toBeLessThan(112);
  expect(index.cameraFloor(eye, target)).toBeCloseTo(115 + CAMERA_CLEARANCE_M, 5);
  eye.x = -1.5; // Peak no longer in centre square; still in the short forward segment.
  expect(index.cameraFloor(eye, target)).toBeCloseTo(115 + CAMERA_CLEARANCE_M, 5);
});

describe('free-camera clearance', () => {
  it('pulls a buried hillside pivot along the original sight ray without lifting the eye', () => {
    const eye = new Vector3(-150, 180, -110), pivot = new Vector3(200, 160, -110);
    const gaze = pivot.clone().sub(eye).normalize();
    expect(eye.y - proposed.groundY(eye.x, eye.z)).toBeGreaterThan(100);
    const applied = constrainFreeCamera(proposed, eye, pivot);
    expect(applied).toBe(0);
    expect(eye.y).toBe(180);
    expect(pivot.clone().sub(eye).normalize().distanceTo(gaze)).toBeLessThan(1e-12);
    expect(pivot.x).toBeLessThan(200);
    expect(pivot.y).toBeCloseTo(proposed.groundY(pivot.x, pivot.z), 2);
  });

  it('applies the full requested descent until the eye footprint, not the uphill pivot, hits its floor', () => {
    const eye = new Vector3(-150, 220, -110), pivot = new Vector3(200, 0, -110);
    pivot.y = proposed.groundY(pivot.x, pivot.z) - 1;
    const gaze = pivot.clone().sub(eye).normalize();
    const floor = proposed.cameraFloor(eye, pivot);
    expect(constrainFreeCamera(proposed, eye, pivot, -16)).toBe(-16);
    expect(pivot.clone().sub(eye).normalize().distanceTo(gaze)).toBeLessThan(1e-12);
    expect(constrainFreeCamera(proposed, eye, pivot, -200)).toBeCloseTo(floor - 204, 9);
    expect(eye.y).toBe(floor);
    expect(constrainFreeCamera(proposed, eye, pivot, -1)).toBe(0);
    expect(pivot.clone().sub(eye).normalize().distanceTo(gaze)).toBeLessThan(1e-12);
    expect(pivot.distanceTo(eye)).toBeGreaterThanOrEqual(2);
    expect(pivot.y).toBeGreaterThanOrEqual(proposed.groundY(pivot.x,pivot.z)-1);
  });

  it('hits the visible front of a narrow ridge before a second hill hiding the target', () => {
    const strip = new BufferGeometry(), vertices: number[] = [], faces: number[] = [];
    for (const [x,y] of [[0,0],[5.11,0],[5.12,20],[5.13,0],[15,0],[20,15],[22,15]]) {
      const i = vertices.length / 3;
      vertices.push(x,y,-4,x,y,4);
      if (i) faces.push(i-2,i-1,i, i-1,i+1,i);
    }
    strip.setAttribute('position', new Float32BufferAttribute(vertices,3));
    strip.setIndex(faces);
    const index = new TerrainElevationIndex(meta.terrain,'proposed',new Map([['site-proposed',new Mesh(strip)]]));
    const eye = new Vector3(0,10,0), pivot = new Vector3(20,10,0);
    constrainFreeCamera(index,eye,pivot);
    expect(pivot.x).toBeGreaterThan(5.10);
    expect(pivot.x).toBeLessThan(5.12);
    expect(pivot.y).toBe(10);
  });

  it('restores a safe eye and pivot after orbit, pan, zoom and uphill flight', () => {
    const eye = new Vector3(), pivot = new Vector3();
    for (const x of [-2700, -2000, -100, 100, 318, 321, 340, 900, 1840]) {
      eye.set(x, -25, -110);
      pivot.set(x+25, -40, -110);
      constrainFreeCamera(proposed, eye, pivot);
      expect(eye.y).toBeGreaterThanOrEqual(proposed.cameraFloor(eye, pivot)-1e-8);
      expect(pivot.y).toBeGreaterThanOrEqual(proposed.groundY(pivot.x, pivot.z)-1-1e-8);
      const height = eye.y;
      constrainFreeCamera(proposed, eye, pivot);
      expect(eye.y).toBeCloseTo(height, 10); // No drift on successive frames.
    }
  });

  it('allows low coastal flight, preserves gaze during ascent/descent and stops at both limits', () => {
    const eye = new Vector3(-3000, 18, 0), pivot = new Vector3(-2980, 17, -10);
    const gaze = pivot.clone().sub(eye);
    for (let frame = 0; frame < 60; frame++) {
      expect(constrainFreeCamera(proposed, eye, pivot, 48/60)).toBeCloseTo(.8);
    }
    expect(eye.y).toBeCloseTo(66);
    expect(pivot.clone().sub(eye).distanceTo(gaze)).toBeLessThan(1e-9);
    constrainFreeCamera(proposed, eye, pivot, -999);
    expect(eye.y).toBeCloseTo(SEA_SURFACE_Y + CAMERA_CLEARANCE_M);
    expect(constrainFreeCamera(proposed, eye, pivot, -5)).toBeCloseTo(0);
    constrainFreeCamera(proposed, eye, pivot, 2000);
    expect(eye.y).toBe(MAX_ALTITUDE_M);
    expect(constrainFreeCamera(proposed, eye, pivot, 2)).toBe(0);
    expect(pivot.clone().sub(eye).distanceTo(gaze)).toBeLessThan(1e-9);
  });

  it('protects the eye in section view without moving a valid underground section pivot', () => {
    const eye = new Vector3(330, 350, -100), pivot = new Vector3(340, 10, -110);
    constrainFreeCamera(proposed, eye, pivot, 0, true);
    expect(eye.y).toBe(350);
    expect(pivot.y).toBe(10);
    constrainFreeCamera(proposed, eye, pivot);
    expect(pivot.x).toBeLessThan(340);
    const clearance = pivot.y - proposed.groundY(pivot.x,pivot.z);
    expect(clearance).toBeGreaterThanOrEqual(0);
    expect(clearance).toBeLessThan(0.01);
  });
});
