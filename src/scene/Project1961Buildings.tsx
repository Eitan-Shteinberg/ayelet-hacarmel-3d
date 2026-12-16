import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeElements, ThreeEvent } from '@react-three/fiber';
import type { BuildingVolume, Project1961Data, ProjectId } from '../types';
import { useAppStore } from '../store/useAppStore';
import {useDrone} from '../store/drone';
import {useExploration} from '../store/exploration';
import { flightOwnerData, useFlightIdentification } from '../lib/flightIdentification';
import { sameModeledFloor, useFloorPointer } from '../components/FloorPointerSurface';
import { useArchTextures, type ArchTextures } from './useArchTextures';
import { useOccluder } from './Occluders';
import { bayFinishes, boxParts, commonAreaFinishes, facadeDetails, garageAprons, greenRoofDetails, prototypeFamily } from './buildingGeometry';
import { buildingPickOwners, type BuildingPick } from './buildingPickOwners';
import { pergolaBeams } from '../lib/pergola';

interface Project1961BuildingsProps {
  data: Project1961Data;
  variant?: ProjectId;
  clippingPlanes: THREE.Plane[];
  duskFactor: number;
}

interface BoxInstance {
  pos: [number, number, number];
  scale: [number, number, number];
  rotY: number;
  tint?: string;
  owner?: BuildingPick;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
type SlotHandlers = Pick<ThreeElements['mesh'], 'onPointerDown' | 'onClick' | 'onPointerMove' | 'onPointerOut'>;
type HitOwner = (hit: Pick<THREE.Intersection,'instanceId'|'faceIndex'>) => BuildingPick | undefined;

// BoxGeometry UVs span 0..1 even after the mesh/instance is scaled. Pass face
// dimensions in metres to both maps without cloning textures per facade.
function metreBoxMapping(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      #ifdef USE_MAP
        mat4 boxMatrix = modelMatrix;
        #ifdef USE_INSTANCING
          boxMatrix = modelMatrix * instanceMatrix;
        #endif
        vec3 span = vec3(length(boxMatrix[0].xyz), length(boxMatrix[1].xyz), length(boxMatrix[2].xyz));
        vec2 face = abs(normal.x) > .5 ? span.zy : (abs(normal.y) > .5 ? span.xz : span.xy);
        vMapUv = (mapTransform * vec3(uv * face, 1.)).xy;
        #ifdef USE_BUMPMAP
          vBumpMapUv = (bumpMapTransform * vec3(uv * face, 1.)).xy;
        #endif
      #endif`);
  };
}

// Show interior light on the opaque exterior glazing. Changing the facade's
// boxes (even just splitting a pane) would change the sightline ray hits.
function maskLitBay(material: THREE.MeshPhysicalMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vLitBay;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vLitBay = vec3(uv, -2.0);
      #ifdef USE_INSTANCING
        if (normal.x < -0.9 && length(instanceMatrix[0].xyz) < 0.2 && length(instanceMatrix[2].xyz) > 1.0) {
          float seed = fract(dot(floor(instanceMatrix[3].xyz * 8.0), vec3(0.1031, 0.1137, 0.1379)));
          vLitBay.z = (floor(seed * 3.0) + 0.5) / 3.0;
        }
      #endif`);
    shader.fragmentShader = 'varying vec3 vLitBay;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float edge = clamp(fwidth(vLitBay.x), 0.009, 0.10);
      float bay = 1.0 - smoothstep(0.156 - edge, 0.156 + edge, abs(vLitBay.x - vLitBay.z));
      totalEmissiveRadiance *= bay * (0.65 + 0.35 * vLitBay.y);`);
  };
}

function toWorldBox(
  cx: number,
  cn: number,
  angleRad: number,
  uc: number,
  yc: number,
  vc: number,
  du: number,
  dy: number,
  dv: number
): BoxInstance {
  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);
  const wx = cx + uc * ca - vc * sa;
  const wz = -cn - uc * sa - vc * ca;
  return {
    pos: [wx, yc, wz],
    scale: [Math.max(0.02, du), Math.max(0.02, dy), Math.max(0.02, dv)],
    rotY: angleRad,
  };
}

function InstancedBoxes({
  items,
  material,
  castShadow = false,
  receiveShadow = false,
  name,
  decorative = false,
  handlers,
  highlighted,
  sharedOwner,
}: {
  items: BoxInstance[];
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  name?: string;
  decorative?: boolean;
  handlers?: SlotHandlers;
  highlighted?: ReadonlySet<string>;
  sharedOwner?: BuildingPick;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh || items.length === 0) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.pos[0], it.pos[1], it.pos[2]);
      dummy.rotation.set(0, it.rotY, 0);
      dummy.scale.set(it.scale[0], it.scale[1], it.scale[2]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.tint) mesh.setColorAt(i, color.set(it.tint));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh || !highlighted) return;
    const accent = new THREE.Color('#c0e0e5'), base = new THREE.Color('white');
    for (let i = 0; i < items.length; i++) mesh.setColorAt(i, highlighted.has(items[i].owner?.id ?? '') ? accent : base);
    mesh.instanceColor!.needsUpdate = true;
  }, [items, highlighted]);

  if (items.length === 0) return null;
  return (
    <instancedMesh
      ref={ref}
      name={name}
      userData={{ sightlineOccluder: !decorative, ...flightOwnerData(sharedOwner ?? (hit => items[hit.instanceId ?? -1]?.owner)) }}
      args={[UNIT_BOX, undefined, items.length]}
      material={material}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      {...handlers}
    />
  );
}

function createVaultGeometry(du: number, dv: number, archH: number, segments = 10): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-du / 2, 0);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = -du / 2 + t * du;
    const y = archH * Math.pow(Math.sin(Math.PI * t), 0.85) * (0.75 + 0.35 * t);
    shape.lineTo(u, y);
  }
  shape.lineTo(du / 2, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: dv,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -dv / 2);
  geo.computeVertexNormals();
  return geo;
}

function VaultRoofMesh({
  vol,
  cx,
  cn,
  angleRad,
  material,
  handlers,
  owner,
}: {
  vol: BuildingVolume;
  cx: number;
  cn: number;
  angleRad: number;
  material: THREE.Material;
  handlers?: SlotHandlers;
  owner: BuildingPick;
}) {
  const du = vol.u1 - vol.u0;
  const dv = vol.v1 - vol.v0;
  const uc = 0.5 * (vol.u0 + vol.u1);
  const vc = 0.5 * (vol.v0 + vol.v1);
  const archH = vol.arch_h ?? 3.2;

  const geo = useMemo(() => createVaultGeometry(du, dv, archH, 10), [du, dv, archH]);
  useEffect(() => () => geo.dispose(), [geo]);

  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);
  const wx = cx + uc * ca - vc * sa;
  const wz = -cn - uc * sa - vc * ca;

  return (
    <mesh
      position={[wx, vol.y0, wz]}
      rotation={[0, angleRad, 0]}
      geometry={geo}
      userData={flightOwnerData(owner)}
      material={material}
      castShadow
      receiveShadow
      {...handlers}
    />
  );
}

interface InteractiveSlab {
  plotId: string;
  slotId: string;
  owner: BuildingPick;
  isZoneG: boolean;
  boxes: BoxInstance[];
}

interface RoofItem {
  key: string;
  owner: BuildingPick;
  vol: BuildingVolume;
  cx: number;
  cn: number;
  angleRad: number;
}

const ProjectBuildingsInner = memo(function ProjectBuildingsInner({
  data,
  variant,
  textures,
  clippingPlanes,
  glazing,
}: {
  data: Project1961Data;
  variant: ProjectId;
  textures: ArchTextures;
  clippingPlanes: THREE.Plane[];
  glazing: { window: THREE.MeshPhysicalMaterial; alcove: THREE.MeshStandardMaterial };
}) {
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedBuilding=useAppStore(s=>s.selectedBuildingCode);
  const canMark=useExploration(s=>s.enabled),pilot=useDrone(s=>s.active),balcony=useAppStore(s=>s.cameraPreset.startsWith('balcony'));
  const picked=useFlightIdentification(s=>s.picked);
  const outline=useMemo(()=>{
    if(pilot ? !picked : !canMark||balcony)return null;
    const b=data.plots.find(p=>p.plot===(pilot?picked?.plot:selectedPlot))?.buildings.find(b=>b.code===(pilot?picked?.building:selectedBuilding));
    if(!b)return null;
    const positions:number[]=[],[cx,cn]=b.center_local,c=Math.cos(b.angle_rad),s=Math.sin(b.angle_rad);
    for(const v of b.volumes){
      if(v.kind!=='unit_slab'||v.y1===undefined)continue;
      const u0=v.balcony_u0??v.u0,points=[[u0,v.v0],[v.u1,v.v0],[v.u1,v.v1],[u0,v.v1]];
      for(let i=0;i<4;i++)for(const [u,n] of [points[i],points[(i+1)%4]])
        positions.push(cx+c*u-s*n,v.y1+.09,-cn-s*u-c*n);
    }
    return positions.length?new Float32Array(positions):null;
  },[canMark,pilot,picked,balcony,selectedPlot,selectedBuilding,data]);
  const occluder = useOccluder(`project-${variant}`);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const hoveredAptId = useAppStore((s) => s.hoveredAptId);
  const visualStyle = useAppStore((s) => s.visualStyle);
  const floorPointer = useFloorPointer();
  const slots = useMemo(() => new Map(data.plots.flatMap(p => p.apartments.map(apt => [apt.id, apt] as const))), [data]);
  const pickOwners = useMemo(() => new Map(data.plots.flatMap(plot => plot.buildings.map(b =>
    [b, buildingPickOwners(plot, b)] as const))), [data]);
  const hoveredFloor = hoveredAptId && floorPointer?.hover?.id === hoveredAptId ? slots.get(hoveredAptId) : undefined;
  const highlighted = useMemo(() => new Set([...slots.values()].filter(apt => sameModeledFloor(hoveredFloor, apt))
    .map(apt => apt.id)), [slots, hoveredFloor]);
  useEffect(() => () => {
    if (floorPointer?.hover && data.plots.some(p => p.plot === floorPointer.hover!.plot)) floorPointer.reset();
  }, [floorPointer, data]);

  const isZoning = visualStyle === 'zoning';
  const is1960 = variant === '1960';

  const mats = useMemo(() => {
    const mkStd = (opts: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ ...opts, clippingPlanes, clipShadows: true });
    const mkPhys = (opts: THREE.MeshPhysicalMaterialParameters) =>
      new THREE.MeshPhysicalMaterial({ ...opts, clippingPlanes, clipShadows: true });

    const materials = {
      stone: mkStd({
        color: isZoning ? (is1960 ? '#92400e' : '#1e3a8a') : is1960 ? '#d8c5a8' : '#e2dac7',
        map: isZoning ? null : textures.stone,
        bumpMap: isZoning ? null : textures.stoneBump,
        bumpScale: 0.012,
        roughness: 0.88,
      }),
      wallBase: mkStd({
        color: isZoning ? (is1960 ? '#d97706' : '#2563eb') : is1960 ? '#f4ecde' : '#f7f3eb',
        map: isZoning ? null : textures.plaster,
        roughness: isZoning ? 0.45 : 0.78,
        transparent: isZoning,
        opacity: isZoning ? 0.84 : 1.0,
      }),
      wallBaseG: mkStd({
        color: isZoning ? (is1960 ? '#d97706' : '#4338ca') : is1960 ? '#f4ecde' : '#f7f3eb',
        map: isZoning ? null : textures.plaster,
        roughness: isZoning ? 0.45 : 0.78,
        transparent: isZoning,
        opacity: isZoning ? 0.84 : 1.0,
      }),
      wallPlotSelected: mkStd({
        color: isZoning ? (is1960 ? '#f59e0b' : '#3b82f6') : '#ffffff',
        map: isZoning ? null : textures.plaster,
        roughness: 0.72,
      }),
      wallHovered: mkStd({
        color: isZoning?'#38bdf8':'#e9e9df',
        map:isZoning?null:textures.plaster,
        emissive: '#0284c7', emissiveIntensity: isZoning?.22:.035,
        roughness: isZoning?.5:.78,
      }),
      wallSelected: mkStd({
        color: isZoning?'#0284c7':'#e2e8dd',
        map:isZoning?null:textures.plaster,
        emissive: '#0369a1', emissiveIntensity: isZoning?.35:.055,
        roughness: isZoning?.45:.78,
      }),
      cornice: mkStd({ color: is1960 ? '#dfd2bc' : '#e0d8c8', roughness: 0.7 }),
      deck: mkStd({
        color: isZoning ? (is1960 ? '#fbbf24' : '#60a5fa') : is1960 ? '#ebe1ce' : '#ede6d8',
        map: isZoning ? null : textures.deck,
        roughness: 0.82,
      }),
      balconyGlass: mkPhys({
        color: '#9cc6dc',
        roughness: 0.08,
        metalness: 0.12,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      }),
      frame: mkStd({ color: '#334155', roughness: 0.4, metalness: 0.65 }),
      garageDark: mkStd({ color: '#171e29', roughness: 0.85 }),
      detail: mkStd({ color: 'white', roughness: .88 }),
      forecourt: mkStd({ vertexColors: true, roughness: .94 }),
      shrub: mkStd({ color: '#5c8546', roughness: 0.94 }),
      planter: mkStd({ color: '#d8cfbe', roughness: 0.88 }),
      roof: mkStd({
        color: isZoning ? (is1960 ? '#b45309' : '#1d4ed8') : is1960 ? '#c98856' : '#d8cfc4',
        map: isZoning ? null : textures.roofTiles,
        roughness: isZoning ? 0.5 : 0.54,
        metalness: isZoning ? 0.1 : 0.22,
      }),
    };
    for (const mat of [materials.stone, materials.wallBase, materials.wallBaseG, materials.wallPlotSelected, materials.wallHovered, materials.wallSelected, materials.deck]) {
      metreBoxMapping(mat);
    }
    return materials;
  }, [isZoning, is1960, textures, clippingPlanes]);

  useEffect(() => {
    return () => {
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [mats]);

  const compiled = useMemo(() => {
    const stone: BoxInstance[] = [];
    const cornice: BoxInstance[] = [];
    const deck: BoxInstance[] = [];
    const alcove: BoxInstance[] = [];
    const windowGlass: BoxInstance[] = [];
    const balconyGlass: BoxInstance[] = [];
    const frame: BoxInstance[] = [];
    const garageDark: BoxInstance[] = [];
    const shrub: BoxInstance[] = [];
    const planter: BoxInstance[] = [];
    const details: BoxInstance[] = [];
    const slabs: InteractiveSlab[] = [];
    const roofs: RoofItem[] = [];

    for (const plot of data.plots) {
      const isZoneG = plot.statutory.zone.includes('ג');
      for (const bldg of plot.buildings) {
        const [cx, cn] = bldg.center_local;
        const ang = bldg.angle_rad;
        const family = prototypeFamily(bldg.prototype);
        const owners = pickOwners.get(bldg)!;
        bldg.volumes.forEach((vol, idx) => {
          const owner = owners.forVolume(vol);
          const detail = ([u, y, v, du, dy, dv, tint]: ReturnType<typeof facadeDetails>[number]) =>
            details.push({ ...toWorldBox(cx, cn, ang, u, y, v, du, dy, dv), tint, owner });
          const push = (
            arr: BoxInstance[],
            uc: number, yc: number, vc: number,
            du: number, dy: number, dv: number
          ) => {
            const box = toWorldBox(cx, cn, ang, uc, yc, vc, du, dy, dv);
            box.owner = owner;
            arr.push(box);
          };
          if (!isZoning) commonAreaFinishes(family, vol, bldg).forEach(detail);
          if (vol.kind === 'podium_green_roof') {
            if (!isZoning) greenRoofDetails(vol, bldg.volumes).forEach(detail);
            return;
          }
          if (vol.kind === 'vault_roof') {
            roofs.push({
              key: `${plot.plot}-${bldg.code}-r${idx}`,
              owner,
              vol,
              cx,
              cn,
              angleRad: ang,
            });
            return;
          }

          const du = vol.u1 - vol.u0;
          const dv = vol.v1 - vol.v0;
          const uc = 0.5 * (vol.u0 + vol.u1);
          const vc = 0.5 * (vol.v0 + vol.v1);
          const y1 = vol.y1 ?? vol.y0 + 3.0;
          const dy = y1 - vol.y0;
          const yc = 0.5 * (vol.y0 + y1);

          if (vol.kind === 'foundation' || vol.kind === 'core') {
            push(stone, uc, yc, vc, du, dy, dv);
            return;
          }

          if (vol.kind === 'parking') {
            if (!vol.garage) {
              push(stone, uc, yc, vc, du, dy, dv);
            } else {
              const sign = vol.garage_side === 'east' ? 1 : -1;
              const face = sign === 1 ? vol.u1 : vol.u0, reveal = .18;
              const mouth = face-sign*reveal/2, clearW = dv-.60, clearH = dy-.17;
              push(stone, uc-sign*reveal/2, yc, vc, du-reveal, dy, dv);
              for (const v of [vol.v0+.15, vol.v1-.15])
                push(stone, mouth, vol.y0+clearH/2, v, reveal, clearH, .30);
              push(planter, mouth, y1-.085, vc, reveal, .17, dv);
              push(deck, mouth, vol.y0-.05, vc, reveal, .10, clearW);
              push(garageDark, face-sign*(reveal-.03), vol.y0+clearH/2, vc, .06, clearH, clearW);
              if (!isZoning) for (const f of [.28,.57,.86])
                push(frame, face-sign*(reveal-.07), vol.y0+clearH*f, vc, .035, .045, clearW-.10);
            }
            return;
          }

          const slotId = vol.slot_id ?? `${plot.plot}-${bldg.code}-${idx}`;
          const boxes = boxParts({ ...vol, y0: vol.y0+.03, y1: y1-.03 }, vol.garage_recess)
            .map(p => toWorldBox(cx, cn, ang, (p.u0+p.u1)/2, (p.y0+p.y1)/2, (p.v0+p.v1)/2,
              p.u1-p.u0, p.y1-p.y0, p.v1-p.v0));
          slabs.push({ plotId: plot.plot, slotId, owner, isZoneG, boxes });
          boxParts({ u0: vol.u0-.1, u1: vol.u1+.1, v0: vol.v0-.1, v1: vol.v1+.1,
            y0: vol.y0+.02, y1: vol.y0+.26 }, vol.garage_recess).forEach(p =>
              push(cornice, (p.u0+p.u1)/2, (p.y0+p.y1)/2, (p.v0+p.v1)/2, p.u1-p.u0, p.y1-p.y0, p.v1-p.v0));

          const hasBalcony = vol.balcony_u0 !== undefined && vol.balcony_u1 !== undefined;
          const bDu = hasBalcony ? vol.balcony_u1! - vol.balcony_u0! : 0;
          const bUc = hasBalcony ? 0.5 * (vol.balcony_u0! + vol.balcony_u1!) : 0;

          if (!isZoning) {
            facadeDetails(family, vol).forEach(detail);
            bayFinishes(family, vol).forEach(detail);
            const glassW = dv * 0.8;
            const glassH = dy * 0.74;
            const glassY = vol.y0 + 0.28 + glassH * 0.5;
            push(alcove, vol.u0 + 0.04, glassY, vc, 0.14, glassH - 0.12, glassW - 0.16);
            push(windowGlass, vol.u0 - 0.05, glassY, vc, 0.05, glassH, glassW);
            push(frame, vol.u0 - 0.07, vol.y0 + 0.28 + glassH, vc, 0.12, 0.1, glassW + 0.12);
            push(frame, vol.u0 - 0.07, vol.y0 + 0.28, vc, 0.12, 0.08, glassW + 0.12);
            for (const mf of [-0.5, -0.17, 0.17, 0.5]) {
              push(frame, vol.u0 - 0.07, glassY, vc + mf * glassW, 0.1, glassH, 0.08);
            }
            if (du > 6) {
              push(windowGlass, uc, vol.y0 + dy * 0.58, vol.v1 + 0.04, du * 0.36, dy * 0.44, 0.08);
              push(windowGlass, uc, vol.y0 + dy * 0.58, vol.v0 - 0.04, du * 0.36, dy * 0.44, 0.08);
            }
          }

          if (hasBalcony && bDu > 0.5) {
            push(deck, bUc, vol.y0 - 0.14, vc, bDu, 0.28, dv);
            push(cornice, vol.balcony_u0! + 0.12, vol.y0 + 0.14, vc, 0.24, 0.28, dv);
            if (isZoning) {
              push(cornice, vol.balcony_u0! + 0.12, vol.y0 + 0.68, vc, 0.18, 0.84, dv);
            } else {
              push(balconyGlass, vol.balcony_u0! + 0.12, vol.y0 + 0.68, vc, 0.04, 0.8, dv - 0.16);
              push(frame, vol.balcony_u0! + 0.12, vol.y0 + 1.10, vc, 0.08, 0.06, dv);
              push(planter, vol.balcony_u0! + 0.42, vol.y0 + 0.18, vc, 0.42, 0.36, dv * 0.72);
              push(shrub, vol.balcony_u0! + 0.42, vol.y0 + 0.46, vc, 0.38, 0.24, dv * 0.68);
            }
            push(cornice, bUc, vol.y0 + 0.55, vol.v1 - 0.1, bDu, 1.1, 0.2);
            push(cornice, bUc, vol.y0 + 0.55, vol.v0 + 0.1, bDu, 1.1, 0.2);

            if (!isZoning) for (const beam of pergolaBeams(vol)) push(frame, ...beam);
          }
        });
      }
    }

    return {
      stone,
      cornice,
      deck,
      alcove,
      windowGlass,
      balconyGlass,
      frame,
      garageDark,
      shrub,
      planter,
      details,
      slabs,
      roofs,
    };
  }, [data, isZoning, pickOwners]);
  const approach = useMemo(() => {
    const ranges: { end: number; owner: BuildingPick }[] = [];
    const geometry = garageAprons([...pickOwners.keys()], (building, end) =>
      ranges.push({ end, owner: pickOwners.get(building)!.shared }));
    const owner: HitOwner = ({ faceIndex }) => faceIndex == null ? undefined : ranges.find(r => faceIndex < r.end)?.owner;
    return { geometry, owner };
  }, [pickOwners]);
  useEffect(() => () => approach.geometry.dispose(), [approach]);

  const visibleHit = (e: ThreeEvent<MouseEvent>) => !clippingPlanes.some(p => p.distanceToPoint(e.point) < 0);
  // Resolve the frontmost visible surface itself; a slab behind it may be a different dwelling.
  function slotHandlers(slot: BuildingPick | BoxInstance[] | HitOwner | undefined): SlotHandlers | undefined {
    if (!slot || !floorPointer) return;
    const owner: HitOwner = typeof slot === 'function' ? slot :
      Array.isArray(slot) ? e => slot[e.instanceId ?? -1]?.owner : () => slot;
    return {
      onPointerMove: e => {
        const apt = owner(e);
        if (!apt) return;
        if (!visibleHit(e)) { floorPointer.out(apt); return; }
        e.stopPropagation();
        floorPointer.over(apt, e.nativeEvent);
      },
      onPointerOut: e => { const apt = owner(e); if (apt) floorPointer.out(apt); },
      onPointerDown: e => {
        const apt = owner(e);
        if (!apt || !visibleHit(e)) return;
        e.stopPropagation();
        floorPointer.down(apt, e.nativeEvent);
      },
      onClick: e => {
        const apt = owner(e);
        if (!apt || !visibleHit(e)) return;
        e.stopPropagation();
        floorPointer.click(apt, e.nativeEvent);
      },
    };
  }

  return (
    <>{outline&&<lineSegments name="selected-modeled-building-outline" raycast={()=>{}}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[outline,3]}/></bufferGeometry>
      <lineBasicMaterial color="#fbbf24" clippingPlanes={clippingPlanes} depthWrite={false}/>
    </lineSegments>}<group ref={occluder} name={`project-${variant}-buildings`}>
      <InstancedBoxes name={`p${variant}-stone`} items={compiled.stone} material={mats.stone}
        handlers={slotHandlers(compiled.stone)} castShadow receiveShadow />
      <InstancedBoxes name={`p${variant}-cornice`} items={compiled.cornice} material={mats.cornice}
        highlighted={highlighted} handlers={slotHandlers(compiled.cornice)} receiveShadow />
      <InstancedBoxes name={`p${variant}-deck`} items={compiled.deck} material={mats.deck}
        highlighted={highlighted} handlers={slotHandlers(compiled.deck)} castShadow receiveShadow />
      <InstancedBoxes name={`p${variant}-alcove`} items={compiled.alcove} material={glazing.alcove}
        highlighted={highlighted} handlers={slotHandlers(compiled.alcove)} />
      <InstancedBoxes name={`p${variant}-glass`} items={compiled.windowGlass} material={glazing.window}
        highlighted={highlighted} handlers={slotHandlers(compiled.windowGlass)} />
      <InstancedBoxes name={`p${variant}-balcony-glass`} items={compiled.balconyGlass} material={mats.balconyGlass}
        highlighted={highlighted} handlers={slotHandlers(compiled.balconyGlass)} />
      <InstancedBoxes name={`p${variant}-frames`} items={compiled.frame} material={mats.frame}
        highlighted={highlighted} handlers={slotHandlers(compiled.frame)} castShadow />
      <InstancedBoxes name={`p${variant}-garage`} items={compiled.garageDark} material={mats.garageDark} handlers={slotHandlers(compiled.garageDark)} />
      <mesh name={`p${variant}-forecourts`} geometry={approach.geometry} material={mats.forecourt} userData={flightOwnerData(approach.owner)}
        receiveShadow {...slotHandlers(approach.owner)} />
      <InstancedBoxes name={`p${variant}-prototype-finishes`} items={compiled.details} material={mats.detail}
        decorative castShadow receiveShadow handlers={slotHandlers(compiled.details)} />
      <InstancedBoxes name={`p${variant}-planter`} items={compiled.planter} material={mats.planter} handlers={slotHandlers(compiled.planter)} receiveShadow />
      <InstancedBoxes name={`p${variant}-shrub`} items={compiled.shrub} material={mats.shrub} handlers={slotHandlers(compiled.shrub)} />

      {compiled.roofs.map((r) => (
        <VaultRoofMesh
          key={`${data.total_units}-${r.key}`}
          vol={r.vol}
          cx={r.cx}
          cn={r.cn}
          angleRad={r.angleRad}
          material={mats.roof}
          owner={r.owner}
          handlers={slotHandlers(r.owner)}
        />
      ))}

      {compiled.slabs.map((s) => {
        const apt = s.owner;
        const isSel = s.slotId === selectedAptId;
        const isHov = s.slotId === hoveredAptId || sameModeledFloor(hoveredFloor, apt.id ? apt : undefined);
        const mat = isHov
          ? mats.wallHovered
          : isSel
            ? mats.wallSelected
            : selectedPlot === s.plotId
              ? mats.wallPlotSelected
              : s.isZoneG
                ? mats.wallBaseG
                : mats.wallBase;
        const handlers = slotHandlers(apt);
        if (s.boxes.length > 1) return (
          <InstancedBoxes key={s.slotId} name={`apt-${s.slotId}`} items={s.boxes} material={mat}
            sharedOwner={apt} handlers={handlers} castShadow receiveShadow />
        );
        const box = s.boxes[0];
        return (
          <mesh
            key={s.slotId}
            name={`apt-${s.slotId}`}
            geometry={UNIT_BOX}
            userData={flightOwnerData(apt)}
            material={mat}
            position={box.pos}
            rotation={[0, box.rotY, 0]}
            scale={box.scale}
            castShadow
            receiveShadow
            {...handlers}
          />
        );
      })}
    </group></>
  );
});

export function Project1961Buildings({
  data,
  variant = '1961',
  clippingPlanes,
  duskFactor,
}: Project1961BuildingsProps) {
  const showLayer = useAppStore((s) => (variant === '1960' ? s.layers.p1960 : s.layers.p1961));
  const flying=useDrone(s=>s.active);
  const textures = useArchTextures();
  const glazing = useMemo(() => {
    const window = new THREE.MeshPhysicalMaterial({
      color: '#1e3a52', roughness: 0.08, metalness: 0.18, reflectivity: 0.92,
      emissive: '#ffbd85', emissiveIntensity: 0, clippingPlanes, clipShadows: true,
    });
    maskLitBay(window);
    const alcove = new THREE.MeshStandardMaterial({
      color: '#d9cbb3', emissive: '#f5deb3', emissiveIntensity: 0.14, roughness: 0.9, clippingPlanes, clipShadows: true,
    });
    return { window, alcove };
  }, [clippingPlanes]);
  useLayoutEffect(() => {
    glazing.window.emissiveIntensity = 0.36 * duskFactor;
    glazing.alcove.emissiveIntensity = 0.14 + 0.22 * duskFactor;
  }, [glazing, duskFactor]);
  useEffect(() => () => { glazing.window.dispose(); glazing.alcove.dispose(); }, [glazing]);
  if (!showLayer&&!flying) return null;

  return (
    <ProjectBuildingsInner
      key={`${variant}-${data.total_units}`}
      data={data}
      variant={variant}
      textures={textures}
      clippingPlanes={clippingPlanes}
      glazing={glazing}
    />
  );
}
