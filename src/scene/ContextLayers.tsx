import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import type { OsmBuildingInstance, PlotBadge, Project1961Data, TreeTuple } from '../types';
import { showApprovedNearby, useAppStore } from '../store/useAppStore';
import { GlbErrorBoundary } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';
import { CityContext } from './CityContext';
import { ProposedInfrastructure } from './ProposedInfrastructure';
import { Project1961Buildings } from './Project1961Buildings';
import { useArchTextures, type ArchTextures } from './useArchTextures';
import { makeVegetationGeometry, plantNoise, SPECIES, type Species } from './vegetationGeometry';

const BASE = import.meta.env.BASE_URL;
const ApprovedNearbyLayer = lazy(() => import('./ApprovedNearbyLayer'));
const PROJ_VEC = new THREE.Vector3();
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

function PlotBadgesProjector({
  badges,
  elMapRef,
}: {
  badges: PlotBadge[];
  elMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
}) {
  const byPlot = useMemo(() => new Map(badges.map((b) => [b.plot, b])), [badges]);

  useFrame(({ camera, size }) => {
    const map = elMapRef.current;
    if (map.size === 0) return;

    const halfW = size.width * 0.5;
    const halfH = size.height * 0.5;

    map.forEach((el, plotId) => {
      const b = byPlot.get(plotId);
      if (!b) return;
      WORLD_VEC.set(b.pos_3js[0], b.pos_3js[1], b.pos_3js[2]);
      PROJ_VEC.copy(WORLD_VEC).project(camera);

      // Behind camera or clipped outside NDC frustum
      if (PROJ_VEC.z > 1 || PROJ_VEC.z < -1) {
        if (el.dataset.tf !== 'H') {
          el.style.opacity = '0';
          el.style.visibility = 'hidden';
          el.dataset.tf = 'H';
        }
        return;
      }

      const sx = PROJ_VEC.x * halfW + halfW;
      const sy = -PROJ_VEC.y * halfH + halfH;
      if (sx < -60 || sx > size.width + 60 || sy < -40 || sy > size.height + 40) {
        if (el.dataset.tf !== 'H') {
          el.style.opacity = '0';
          el.style.visibility = 'hidden';
          el.dataset.tf = 'H';
        }
        return;
      }

      const tf = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`;
      if (el.dataset.tf !== tf) {
        el.style.visibility = 'visible';
        el.style.opacity = '1';
        el.style.transform = tf;
        el.dataset.tf = tf;
      }
    });
  });

  return null;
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
  const layers = useAppStore((s) => s.layers);
  const approvedNearby = useAppStore(showApprovedNearby);
  const proposed = useAppStore(s => !reference && s.terrainMode === 'proposed');

  return (
    <group name="context-layers">
      {approvedNearby && proposed && !photoStudyOpen && loadContext && <GlbErrorBoundary>
        <Suspense fallback={null}><ApprovedNearbyLayer clippingPlanes={clippingPlanes} /></Suspense>
      </GlbErrorBoundary>}
      {proposed && <group name="proposed-buildout">
        <Project1961Buildings data={p1961} variant="1961" clippingPlanes={clippingPlanes} duskFactor={duskFactor} />
        <Project1961Buildings data={p1960} variant="1960" clippingPlanes={clippingPlanes} duskFactor={duskFactor} />
        {loadContext && layers.proposedInfrastructure && <GlbErrorBoundary>
          <Suspense fallback={null}>
            <ProposedInfrastructure altitude={solarAltitude} clippingPlanes={clippingPlanes} />
          </Suspense>
        </GlbErrorBoundary>}
        {loadContext && STATIC_CONTEXT.map(([name, layer]) => {
          const url = `${BASE}data/${name}.glb`;
          return layers[layer] && <GlbErrorBoundary key={name} glbUrl={url}>
            <Suspense fallback={null}>
              <StaticGlbLayer url={url} name={name} clippingPlanes={clippingPlanes} />
            </Suspense>
          </GlbErrorBoundary>;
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
      {!reference && <PlotBadgesProjector badges={badges} elMapRef={badgeElMapRef} />}
    </group>
  );
}
