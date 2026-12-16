import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { OsmBuildingInstance } from '../types';
import { GlbAsset } from './GlbErrorBoundary';
import {versionedAsset} from '../lib/assetRevision';
import { useOccluder } from './Occluders';
import { registerCityFaces, registerCityInstances, type CityFaceRange } from '../lib/cityEvidence';
import { ScenicDisplay } from './displayQuality';

const DATA = `${import.meta.env.BASE_URL}data/`;
const CITY_GLB = `${DATA}osm-complex.glb`;
type CityMaterialProps = { map: THREE.Texture | null; clippingPlanes: THREE.Plane[] };
// The bundled image contains four 3.2 m bays and two 3.1 m storeys; match CityFacades' exported UVs.
const BAY_REPEAT_M = 12.8, STOREY_REPEAT_M = 6.2;

function boxFacadeUv(shader: Parameters<THREE.MeshStandardMaterial['onBeforeCompile']>[0]) {
  shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
    #include <uv_vertex>
    #if defined(USE_MAP) && defined(USE_INSTANCING)
      float wallLength = abs(normal.x) > .5 ? length(instanceMatrix[2].xyz) : length(instanceMatrix[0].xyz);
      float wallHeight = length(instanceMatrix[1].xyz);
      vMapUv = vec2(uv.x * wallLength / ${BAY_REPEAT_M}, (uv.y - 1.) * wallHeight / ${STOREY_REPEAT_M});
    #endif`);
}

// Wall images are representative, not facade surveys. Let the actual footprint and cap read
// at city scale; retain subdued, metre-scale material close up and contact just below the eaves.
function scenicFacade(shader: Parameters<THREE.MeshStandardMaterial['onBeforeCompile']>[0]) {
  boxFacadeUv(shader);
  shader.vertexShader='varying float cityBelowRoof;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    #ifdef USE_INSTANCING
      cityBelowRoof=(.5-position.y)*length(instanceMatrix[1].xyz);
    #else
      cityBelowRoof=(1.-uv.y)*${STOREY_REPEAT_M};
    #endif`);
  shader.fragmentShader='varying float cityBelowRoof;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
    #ifdef USE_MAP
      vec3 finish=texture2D(map,vMapUv).rgb;
      float detail=.48*(1.-smoothstep(70.,340.,length(vViewPosition)));
      diffuseColor.rgb*=mix(vec3(.79,.77,.72),finish,detail);
      diffuseColor.rgb*=mix(.90,1.,smoothstep(0.,.85,cityBelowRoof));
    #endif`);
}

type RoofStyle = NonNullable<OsmBuildingInstance['roof_style']>;
const CORE_BASE = .04, CORE_TOP = 2.4; // Same cap coordinates as pipeline/city_mesh.py (inside the height estimate).

function roofGeometry(style: RoofStyle) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  type Point = [number, number, number];
  const square = (r: number, y: number): Point[] =>
    [[-r, y, r], [r, y, r], [r, y, -r], [-r, y, -r]];
  const face = (corners: Point[], tint: Point | number) => {
    const i = positions.length / 3;
    for (const p of corners) {
      positions.push(...p);
      if (typeof tint === 'number') colors.push(tint, tint, tint);
      else colors.push(...tint);
    }
    indices.push(i, i + 1, i + 2);
    if (corners.length === 4) indices.push(i, i + 2, i + 3);
  };
  const base = square(.5, 0);
  if (style === 'terracotta') {
    const west: Point = [-.33, 1, 0], east: Point = [.33, 1, 0];
    face([base[0], base[1], east, west], 1);
    face([base[1], base[2], east], .94);
    face([base[2], base[3], west, east], .96);
    face([base[3], base[0], west], .94);
  } else {
    const edge = square(.5, .48), lip = square(.481, .48), deck = square(.481, .04);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face([base[i], base[j], edge[j], edge[i]], .96);
      face([edge[i], edge[j], lip[j], lip[i]], 1);
      face([lip[i], lip[j], deck[j], deck[i]], .80);
    }
    face(deck, .79);
    if (style === 'solar') {
      for (let i = -1; i <= 1; i++) {
        const x = i * .15;
        face([[x - .068, .13, .14], [x + .068, .13, .14], [x + .068, .39, -.14], [x - .068, .39, -.14]],
          [.14, .21, .29]);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function CityRoofs({ buildings, style, clippingPlanes }: {
  buildings: OsmBuildingInstance[]; style: RoofStyle; clippingPlanes: THREE.Plane[];
}) {
  const capRef = useRef<THREE.InstancedMesh>(null);
  const scenic=useContext(ScenicDisplay);
  const geom = useMemo(() => roofGeometry(style), [style]);
  useEffect(() => () => geom.dispose(), [geom]);
  useLayoutEffect(() => {
    const cap = capRef.current;
    if (!cap) return;
    registerCityInstances(cap, buildings);
    const d = new THREE.Object3D(), color = new THREE.Color();
    buildings.forEach((b, i) => {
      d.position.fromArray(b.pos);
      d.position.y += b.size[1] / 2;
      const turnRidge = style === 'terracotta' && b.size[0] < b.size[2];
      d.rotation.set(0, b.rotY + (turnRidge ? Math.PI / 2 : 0), 0);
      d.scale.set(b.size[turnRidge ? 2 : 0], style === 'terracotta' ? (b.roof_rise ?? 1) : 1, b.size[turnRidge ? 0 : 2]);
      d.updateMatrix();
      cap.setMatrixAt(i, d.matrix);
      const v = (scenic ? 0 : (i * 19 % 12) * .007) + (b.light_roof ? .09 : 0);
      cap.setColorAt(i, style === 'terracotta' ? color.setRGB(.49 + v, .19 + v / 2, .105 + v / 3)
        : color.setRGB(.66 + v, .62 + v, .56 + v));
    });
    cap.instanceMatrix.needsUpdate = true;
    if (cap.instanceColor) cap.instanceColor.needsUpdate = true;
    cap.computeBoundingSphere();
  }, [buildings, style,scenic]);
  return <instancedMesh ref={capRef} name={`osm-existing-${style}-roofs`} args={[geom, undefined, buildings.length]} castShadow receiveShadow>
    <meshStandardMaterial vertexColors roughness={.92} clippingPlanes={clippingPlanes} clipShadows />
  </instancedMesh>;
}

function CityCores({buildings,clippingPlanes}:{buildings:(OsmBuildingInstance & {core:NonNullable<OsmBuildingInstance['core']>})[];
  clippingPlanes:THREE.Plane[]}) {
  const ref=useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(()=>{
    const mesh=ref.current;
    if(!mesh)return;
    registerCityInstances(mesh,buildings);
    const tmp=new THREE.Object3D();
    buildings.forEach((b,i)=>{
      const [x,z,w,d]=b.core;
      tmp.position.set(x,b.pos[1]+b.size[1]/2+(CORE_BASE+CORE_TOP)/2,z);
      tmp.scale.set(w,CORE_TOP-CORE_BASE,d);tmp.rotation.set(0,b.rotY,0);tmp.updateMatrix();
      mesh.setMatrixAt(i,tmp.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
  },[buildings]);
  return <instancedMesh ref={ref} name="osm-existing-schematic-roof-cores" args={[undefined,undefined,buildings.length]} castShadow receiveShadow>
    <boxGeometry args={[1,1,1]}/><meshStandardMaterial color="#cbc8bc" roughness={.92} clippingPlanes={clippingPlanes} clipShadows/>
  </instancedMesh>;
}

function CityInstances({ buildings, map, clippingPlanes }: CityMaterialProps & { buildings: OsmBuildingInstance[] }) {
  const scenic=useContext(ScenicDisplay);
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const occluder = useOccluder('osm-instances');
  const cores=useMemo(()=>buildings.filter((b):b is OsmBuildingInstance & {core:NonNullable<OsmBuildingInstance['core']>}=>!!b.core),[buildings]);
  const roofGroups = useMemo(() => {
    const groups: Record<RoofStyle, OsmBuildingInstance[]> = { flat: [], solar: [], terracotta: [] };
    for (const b of buildings) groups[b.roof_style ?? 'flat'].push(b);
    return groups;
  }, [buildings]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    registerCityInstances(body, buildings);
    const d = new THREE.Object3D(), color = new THREE.Color();
    buildings.forEach((b, i) => {
      d.position.fromArray(b.pos);
      d.rotation.set(0, b.rotY, 0);
      d.scale.fromArray(b.size);
      d.updateMatrix();
      body.setMatrixAt(i, d.matrix);
      const shade = scenic ? .94 : b.h >= 18 ? .9 + (i % 7)*.012 : .86 + (i * 37 % 13) * .01;
      body.setColorAt(i, color.setRGB(shade, shade * .98, shade * (b.h >= 18 ? .97 : .94)));
    });
    body.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    body.computeBoundingSphere();
  }, [buildings,scenic]);

  return <group name="osm-existing-group" ref={occluder}>
    <instancedMesh ref={bodyRef} name="osm-existing-buildings" args={[undefined, undefined, buildings.length]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial key={`${map?.uuid ?? 'untextured'}-${scenic}`} map={map} roughness={.9}
        onBeforeCompile={scenic ? scenicFacade : boxFacadeUv} color={map ? '#ffffff' : '#e5dfce'} clippingPlanes={clippingPlanes} clipShadows />
    </instancedMesh>
    {(['flat', 'solar', 'terracotta'] as const).map(style => roofGroups[style].length > 0 &&
      <CityRoofs key={style} style={style} buildings={roofGroups[style]} clippingPlanes={clippingPlanes} />)}
    {cores.length>0&&<CityCores buildings={cores} clippingPlanes={clippingPlanes}/>}
  </group>;
}

function CityFootprints({url, map, clippingPlanes }: CityMaterialProps & {url:string}) {
  const scenic=useContext(ScenicDisplay);
  const { scene } = useGLTF(url);
  const occluder = useOccluder('osm-complex-buildings');
  const { clone, walls, roofs } = useMemo(() => {
    const walls = new THREE.MeshStandardMaterial({ roughness: .9, flatShading: true, vertexColors: true });
    const roofs = new THREE.MeshStandardMaterial({ roughness: .94, vertexColors: true, flatShading: true });
    const clone = scene.clone(true);
    const features: CityFaceRange[] = scene.userData.complex_buildings;
    clone.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.material = obj.geometry.hasAttribute('uv') ? walls : roofs;
        registerCityFaces(obj, features, obj.material === roofs);
        obj.name = 'osm-complex-buildings';
        obj.castShadow = obj.receiveShadow = true;
      }
    });
    return { clone, walls, roofs };
  }, [scene]);
  useLayoutEffect(() => {
    walls.onBeforeCompile=scenic ? scenicFacade : THREE.Material.prototype.onBeforeCompile;
    walls.map = map;
    walls.color.set(map ? '#ffffff' : '#e5dfce');
    for (const m of [walls, roofs]) {
      m.clippingPlanes = clippingPlanes;
      m.clipShadows = true;
      m.needsUpdate = true;
    }
  }, [map, clippingPlanes, walls, roofs,scenic]);
  useEffect(() => () => { walls.dispose(); roofs.dispose(); }, [walls, roofs]);
  return <primitive ref={occluder} object={clone} />;
}

export function CityContext({ buildings, visible, clippingPlanes }: {
  buildings: OsmBuildingInstance[]; visible: boolean; clippingPlanes: THREE.Plane[];
}) {
  const [map, setMap] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let active = true;
    const texture = new THREE.TextureLoader().load(versionedAsset(`${DATA}textures/city-facade.webp`), tex => {
      if (!active) return;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      setMap(tex);
    }, undefined, err => console.warn('City facade texture unavailable; retaining solid walls and occluders.', err));
    return () => { active = false; texture.dispose(); };
  }, []);
  if (!visible) return null;
  return <>
    {buildings.length > 0 && <CityInstances buildings={buildings} map={map} clippingPlanes={clippingPlanes} />}
    <GlbAsset url={CITY_GLB}>{url=><CityFootprints url={url} map={map} clippingPlanes={clippingPlanes}/>}</GlbAsset>
  </>;
}
