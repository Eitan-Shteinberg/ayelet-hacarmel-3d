import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Line, useGLTF } from '@react-three/drei';
import type { OsmBuildingInstance, PlotBadge, Project1961Data, TreeTuple } from '../types';
import { showApprovedNearby, useAppStore } from '../store/useAppStore';
import { GlbAsset,GlbErrorBoundary } from './GlbErrorBoundary';
import {DEFAULT_LAYERS} from '../lib/geo';
import {useDrone} from '../store/drone';
import { useOccluder } from './Occluders';
import { CityContext } from './CityContext';
import { ProposedInfrastructure } from './ProposedInfrastructure';
import { Project1961Buildings } from './Project1961Buildings';
import { useArchTextures, type ArchTextures } from './useArchTextures';
import { makeVegetationGeometry, plantNoise, SPECIES, type Species } from './vegetationGeometry';
import { measureSceneViewport, type SceneViewport } from '../lib/sceneViewport';
import { buildingOutline } from '../lib/projectFit';
import { visiblePlotLabels, type PlotLabel } from '../lib/plotLabels';
import { projectLabel } from '../lib/nearbyLabels';

const BASE = import.meta.env.BASE_URL;
const ApprovedNearbyLayer = lazy(() => import('./ApprovedNearbyLayer'));
const WORLD_VEC = new THREE.Vector3();
const STATIC_CONTEXT = [
  ['buildings-planned-other','otherPlanned'], ['buildings-public','publicSites'], ['retaining-walls','retainingWalls'],
] as const;

function staticMaterial(source: THREE.Material, textures: ArchTextures) {
  const mat = (source as THREE.MeshStandardMaterial).clone();
  // The GLBs carry opaque PBR finishes and metre UVs. Reuse the hero building's
  // 2.4 m ashlar tile/bump pair (eight 30 cm courses); never alter glTF-cache materials.
  if (mat.name.endsWith('ashlar') || mat.name === 'arcade-pier') {
    mat.map = textures.stone;
    mat.bumpMap = textures.stoneBump;
    mat.bumpScale = 0.012;
  } else if (mat.name === 'neighbor-plaster') {
    mat.map = textures.plaster;
  } else if (mat.name === 'terrace-slab') {
    mat.map = textures.deck;
  } else if (mat.name === 'vault-metal') {
    mat.map = textures.roofTiles;
  }
  mat.clipShadows = true;
  return mat;
}

interface ContextLayersProps {
  loadContext?: boolean;
  reference?: boolean;
  photoStudyOpen?: boolean;
  p1961: Project1961Data;
  p1960: Project1961Data;
  duskFactor: number;
  solarAltitude: number;
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[];
  badges: PlotBadge[];
  badgeElMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
  clippingPlanes: THREE.Plane[];
}

function StaticGlbLayer({
  url,
  name,
  clippingPlanes,
}: {
  url: string;
  name: string;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(url);
  const occluder = useOccluder(name);
  const textures = useArchTextures();

  const { cloned, materials } = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.name = name;
    const copies = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const copy = (src: THREE.Material) => {
      if (!copies.has(src)) copies.set(src, staticMaterial(src, textures));
      return copies.get(src)!;
    };
    c.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.name = name;
        m.castShadow = true;
        m.receiveShadow = true;
        m.material = Array.isArray(m.material) ? m.material.map(copy) : copy(m.material);
      }
    });
    return { cloned: c, materials: [...copies.values()] };
  }, [gltf.scene, name, textures]);

  useEffect(() => () => materials.forEach(m => m.dispose()), [materials]);
  useEffect(() => {
    materials.forEach((mat) => {
      mat.clippingPlanes = clippingPlanes;
      mat.needsUpdate = true;
    });
  }, [materials, clippingPlanes]);

  return <primitive ref={occluder} object={cloned} />;
}

function PlantBatch({ kind, trees, clippingPlanes, existing }: {
  kind: Species; trees: TreeTuple[]; clippingPlanes: THREE.Plane[]; existing: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => makeVegetationGeometry(kind), [kind]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D(), tint = new THREE.Color();
    trees.forEach(([x, y, z, r, h, , , existingY], i) => {
      dummy.position.set(x, existing ? existingY ?? y : y, z);
      dummy.rotation.y = plantNoise(x, z, 17) * 2 * Math.PI;
      dummy.scale.set(r, h, r*(0.78 + 0.22*plantNoise(x, z, 231)));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const tone = 0.82 + 0.35*plantNoise(x, z, 443);
      const warm = 0.92 + 0.16*plantNoise(x, z, 751);
      mesh.setColorAt(i, tint.setRGB(tone*warm, tone, tone/warm));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [trees, existing]);
  return (
    <instancedMesh ref={ref} name={SPECIES[kind]} args={[geometry, undefined, trees.length]}
      castShadow={kind === 0 || kind === 2} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.96} clippingPlanes={clippingPlanes} clipShadows />
    </instancedMesh>
  );
}

function CarmelTreesInstanced({ trees, visible, clippingPlanes, existing }: {
  trees: TreeTuple[]; visible: boolean; clippingPlanes: THREE.Plane[]; existing: boolean;
}) {
  const batches = useMemo(() => SPECIES.map((_, kind) => trees.filter(t => t[5] === kind &&
    (!existing || (t[6] ?? 0) >= 2))), [trees, existing]); // CAD and proposed street planting are not existing trees.
  if (!visible) return null;
  return <group name="carmel-trees">
    {batches.map((batch, kind) => batch.length ? (
      <PlantBatch key={kind} kind={kind as Species} trees={batch} clippingPlanes={clippingPlanes} existing={existing}/>
    ) : null)}
  </group>;
}

export function PlotBadgesProjector({
  badges,
  elMapRef,
}: {
  badges: PlotBadge[];
  elMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
}) {
  const byPlot = useMemo(() => new Map(badges.map((b) => [b.plot, b])), [badges]);
  const memory=useMemo(()=>({at:-Infinity,signature:'',viewport:null as SceneViewport|null,visible:new Set<string>(),
    hits:new Map<string,[number,number]>()}),[byPlot]);

  useFrame(({ camera, size, clock }) => {
    const map = elMapRef.current;
    if (map.size === 0) return;
    const s=useAppStore.getState(),{width,height,left,top}=size;
    const signature=[width,height,left,top,map.size,s.lang,s.toolsOpen,s.nearbyPanelOpen,s.helpOpen,s.sheetSnap,s.selectedPlot,
      s.chooserOpen,s.provenanceOpen,s.activeProject].join('|');
    if(!memory.viewport||signature!==memory.signature||clock.elapsedTime-memory.at>=.1) {
      memory.viewport=measureSceneViewport(size);memory.at=clock.elapsedTime;memory.signature=signature;
      memory.hits.clear();
      map.forEach((el,id)=>memory.hits.set(id,[el.offsetWidth,el.offsetHeight]));
    }
    camera.updateWorldMatrix(true,false);
    const candidates:PlotLabel[]=[];
    map.forEach((el,id)=>{
      const b=byPlot.get(id),hit=memory.hits.get(id);
      if(!b||!hit?.[0]||!hit[1])return;
      const at=projectLabel(WORLD_VEC.fromArray(b.pos_3js),camera,width,height);
      if(!at)return;
      const rank=el.contains(document.activeElement)||el.matches(':hover,:active')?0:s.selectedPlot===id?1:
        b.group.startsWith('lottery_')?(s.activeProject==='both'||b.group===`lottery_${s.activeProject}`?2:3):4;
      candidates.push({id,...at,width:hit[0],height:hit[1],rank});
    });
    const visible=visiblePlotLabels(candidates,memory.viewport,memory.visible);
    map.forEach((el,id)=>{
      if(!visible.has(id)&&el.dataset.tf!=='H'){
        el.style.visibility='hidden';el.style.opacity='0';el.dataset.tf='H';
      }
    });
    for(const p of candidates)if(visible.has(p.id)) {
      const el=map.get(p.id)!;
      const tf = `translate3d(${(left+p.x).toFixed(1)}px,${(top+p.y).toFixed(1)}px,0) translate(-50%,-50%)`;
      if (el.dataset.tf !== tf) {
        el.style.visibility = 'visible';
        el.style.opacity = '1';
        el.style.transform = tf;
        el.dataset.tf = tf;
      }
    }
    memory.visible=visible;
  });

  return null;
}

function MapSelection({p1960,p1961}:{p1960:Project1961Data;p1961:Project1961Data}) {
  const selected=useAppStore(s=>s.cameraPreset==='overview'?s.selectedPlot:null);
  const code=useAppStore(s=>s.selectedBuildingCode),apt=useAppStore(s=>s.selectedAptId);
  const layers=useAppStore(s=>s.layers);
  const lines=useMemo(()=>{
    if(!selected)return [];
    const data=[p1961,p1960].find(p=>p.plots.some(pl=>pl.plot===selected));
    const plot=data?.plots.find(p=>p.plot===selected);
    if(!plot||!(data===p1961?layers.p1961:layers.p1960))return [];
    const active=code??plot.apartments.find(a=>a.id===apt)?.building;
    return plot.buildings.filter(b=>!active||b.code===active).map(b=>({id:b.id,points:buildingOutline(b)}));
  },[selected,code,apt,p1961,p1960,layers]);
  return <>{lines.map(l=><Line key={l.id} name="selected-building-map-outline" points={l.points} segments
    color="#ffffff" lineWidth={2.5} depthTest={false} depthWrite={false} renderOrder={5} raycast={()=>null}/>)}</>;
}

export function ContextLayers({
  p1961, p1960, duskFactor, reference=false, photoStudyOpen=false, loadContext=true,
  solarAltitude,
  osmBuildings,
  trees,
  badges,
  badgeElMapRef,
  clippingPlanes,
}: ContextLayersProps) {
  const flying=useDrone(s=>s.active);
  const layers = useAppStore(s=>flying?DEFAULT_LAYERS:s.layers);
  const approvedNearby = useAppStore(showApprovedNearby);
  const proposed = useAppStore(s => !reference && s.terrainMode === 'proposed');

  return (
    <group name="context-layers">
      {!flying && approvedNearby && proposed && !photoStudyOpen && loadContext && <GlbErrorBoundary name="approved-nearby.json">
        <Suspense fallback={null}><ApprovedNearbyLayer clippingPlanes={clippingPlanes} /></Suspense>
      </GlbErrorBoundary>}
      {proposed && <group name="proposed-buildout">
        <Project1961Buildings data={p1961} variant="1961" clippingPlanes={clippingPlanes} duskFactor={duskFactor} />
        <Project1961Buildings data={p1960} variant="1960" clippingPlanes={clippingPlanes} duskFactor={duskFactor} />
        {!flying&&<MapSelection p1960={p1960} p1961={p1961}/>}
        {loadContext && layers.proposedInfrastructure && <GlbErrorBoundary name="proposed-infrastructure.json">
          <Suspense fallback={null}>
            <ProposedInfrastructure altitude={solarAltitude} clippingPlanes={clippingPlanes} />
          </Suspense>
        </GlbErrorBoundary>}
        {loadContext && STATIC_CONTEXT.map(([name, layer]) => {
          const url = `${BASE}data/${name}.glb`;
          return layers[layer] && <GlbAsset key={name} url={url}>{effective=>
            <StaticGlbLayer url={effective} name={name} clippingPlanes={clippingPlanes}/>}</GlbAsset>;
        })}
      </group>}
      {loadContext && <><CityContext
        buildings={osmBuildings}
        visible={reference || layers.osmExisting}
        clippingPlanes={clippingPlanes}
      />
      <CarmelTreesInstanced
        trees={trees}
        visible={reference || layers.trees}
        existing={!proposed}
        clippingPlanes={clippingPlanes}
      /></>}
      {!reference && !flying && <PlotBadgesProjector badges={badges} elMapRef={badgeElMapRef} />}
    </group>
  );
}
