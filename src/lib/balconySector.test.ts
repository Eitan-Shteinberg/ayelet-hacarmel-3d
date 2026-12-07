import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { FAN_DEGREES, nearshoreTarget, type Coast } from './coast';
import { analyzeSightline, nearshoreFrameMask } from './sightline';
import { hitHeightSource, registerCityFaces, registerCityInstances, type CityFaceRange } from './cityEvidence';
import type { Project1961Data, SceneMetadata } from '../types';

const load = (name: string) => JSON.parse(readFileSync(resolve('public','data',name),'utf8'));
const meta: SceneMetadata = load('scene-metadata.json');
const p: Project1961Data = load('project1961-architecture.json');
const eye = { ...p.plots[0].apartments[0], balcony_world_3js: [0,10,0] as [number,number,number] };
const coast: Coast = [[-1000,-2000],[-1000,2000]];

it('keeps the entire 48-degree sector within mapped coverage from every shipped balcony and scenario', () => {
  for (const project of [p,load('project1960-architecture.json') as Project1961Data]) {
    for (const plot of [...project.plots,...project.sheves_scenario!.plots]) for (const apt of plot.apartments) {
      const [x,,z] = apt.balcony_world_3js;
      for (const offset of FAN_DEGREES) expect(nearshoreTarget(x,z,offset,meta.terrain.coastline_local_en,plot.ew_angle_deg)?.bearingDeg)
        .toBeCloseTo(270-plot.ew_angle_deg-offset,7);
    }
  }
});

it('splits the stable rotated sector from the water samples actually in a portrait or landscape frame', () => {
  const { rays, result } = analyzeSightline(eye,coast,new Map(),[],15)!;
  expect(result.rays.map(r => r.bearingDeg)).toEqual([279,271,263,255,247,239,231]);
  const cam = new PerspectiveCamera(46,390/844,.6,25000);
  cam.position.fromArray(eye.balcony_world_3js); cam.lookAt(new Vector3(...rays[3].water));
  expect(nearshoreFrameMask(cam,rays)).toBe(0b0011100);
  cam.aspect = 844/390; cam.updateProjectionMatrix();
  expect(nearshoreFrameMask(cam,rays)).toBe(127);
  cam.lookAt(50,10,0);
  expect(nearshoreFrameMask(cam,rays)).toBe(0);
  expect(result.clearRays).toBe(7);
});

it('labels the actual nearest city height source; a crown on a clear ray never becomes a structural blockage', () => {
  const city = new InstancedMesh(new BoxGeometry(2,30,2), undefined, 2);
  city.setMatrixAt(0,new Matrix4().makeTranslation(-100,9,0));
  city.setMatrixAt(1,new Matrix4().makeTranslation(-200,9,0));
  registerCityInstances(city,[{height_source:'class_prior'},{height_source:'osm_height'}]);
  const root = new Group().add(city);
  const analysis = analyzeSightline(eye,coast,new Map([['osm-instances',root]]),['osm-instances'],0,
    [[-100,5,14,2,6,2,3]])!;
  expect(analysis.result.rays[3]).toMatchObject({ clear:false, estimatedHeight:true, heightSource:'class_prior', blockerKind:'city', treeOnClearRay:false });
  expect(analysis.result.clearRays).toBe(6);
  expect(analysis.result.treesInClearRays).toBe(1);
  expect(analysis.result.treesChecked).toBe(true);
  expect(analysis.result.rays[4].treeOnClearRay).toBe(true);
  registerCityInstances(city,[{height_source:'osm_levels'},{height_source:'class_prior'}]);
  expect(analyzeSightline(eye,coast,new Map([['osm-instances',root]]),['osm-instances'])!.result.rays[3])
    .toMatchObject({heightSource:'osm_levels',estimatedHeight:false});
  registerCityInstances(city,[{height_source:'si5281_floors'},{height_source:'osm_height'}]);
  expect(analyzeSightline(eye,coast,new Map([['osm-instances',root]]),['osm-instances'])!.result.rays[3])
    .toMatchObject({heightSource:'si5281_floors',estimatedHeight:true});
  registerCityInstances(city,[{height_source:'gba_lod1_ml'},{height_source:'osm_height'}]);
  expect(analyzeSightline(eye,coast,new Map([['osm-instances',root]]),['osm-instances'])!.result.rays[3])
    .toMatchObject({heightSource:'gba_lod1_ml',estimatedHeight:true});
  registerCityInstances(city,[{height_source:'xplan_statutory_max'},{height_source:'osm_height'}]);
  expect(analyzeSightline(eye,coast,new Map([['osm-instances',root]]),['osm-instances'])!.result.rays[3])
    .toMatchObject({heightSource:'xplan_statutory_max',estimatedHeight:true});
});

it('maps roof and façade triangle IDs through their separate merged ranges', () => {
  const mesh = new Mesh(new BoxGeometry(2,2,2));
  const ray = new Raycaster(new Vector3(3,0,0), new Vector3(-1,0,0));
  const hit = ray.intersectObject(mesh)[0];
  const records = [
    {height_source:'osm_height', first_wall_triangle:0, wall_triangles:6, first_roof_triangle:0, roof_triangles:2},
    {height_source:'glo30_residual', first_wall_triangle:6, wall_triangles:6, first_roof_triangle:2, roof_triangles:10},
  ];
  registerCityFaces(mesh,records,false); expect(hitHeightSource({...hit,faceIndex:3})).toBe('osm_height');
  registerCityFaces(mesh,records,true); expect(hitHeightSource({...hit,faceIndex:3})).toBe('glo30_residual');
});

it('covers every delivered merged city triangle with the correct footprint’s height evidence', async () => {
  const bytes = Uint8Array.from(readFileSync(resolve('public','data','osm-complex.glb')));
  const {scene,parser} = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer,'');
  expect(parser.json.extensionsRequired).toContain('EXT_meshopt_compression');
  const records: CityFaceRange[] = scene.userData.complex_buildings;
  let groups = 0;
  scene.traverse(obj => {
    if (!(obj instanceof Mesh)) return;
    groups++;
    const positions=obj.geometry.getAttribute('position'), indices=obj.geometry.index;
    expect(positions.count).toBeGreaterThan(0);
    expect(positions.array.every(Number.isFinite)).toBe(true);
    expect(indices).not.toBeNull();
    expect(indices!.array.every((n:number)=>Number.isInteger(n)&&n>=0&&n<positions.count)).toBe(true);
    const roof = !obj.geometry.hasAttribute('uv');
    const first = roof ? 'first_roof_triangle' : 'first_wall_triangle', count = roof ? 'roof_triangles' : 'wall_triangles';
    let face = 0;
    for (const record of records) {
      expect(record[first]).toBe(face);
      expect(record.height_source).toBeTruthy();
      face += record[count];
    }
    expect(face).toBe((obj.geometry.index?.count ?? obj.geometry.getAttribute('position').count)/3);
  });
  expect(groups).toBe(2);
});
