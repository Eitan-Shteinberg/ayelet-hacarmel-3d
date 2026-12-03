import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import type { OsmBuildingInstance, PlotBadge, TreeTuple } from '../types';
import { useAppStore } from '../store/useAppStore';
import { GlbErrorBoundary } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';
import { CityContext } from './CityContext';
import { makeVegetationGeometry, plantNoise, SPECIES, type Species } from './vegetationGeometry';

const BASE = import.meta.env.BASE_URL;
const PROJ_VEC = new THREE.Vector3();
const WORLD_VEC = new THREE.Vector3();

interface ContextLayersProps {
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[];
  badges: PlotBadge[];
  badgeElMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
  clippingPlanes: THREE.Plane[];
}

function StaticGlbLayer({
  url,
  name,
  visible,
  clippingPlanes,
  opacity = 1,
}: {
  url: string;
  name: string;
  visible: boolean;
  clippingPlanes: THREE.Plane[];
  opacity?: number;
}) {
  const gltf = useGLTF(url);
  const occluder = useOccluder(name);

  const cloned = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.name = name;
        m.geometry.computeVertexNormals();
        m.castShadow = true;
        m.receiveShadow = true;
        m.material = new THREE.MeshStandardMaterial({
          vertexColors: true,
          flatShading: true,
          roughness: 0.76,
          metalness: 0.04,
          transparent: opacity < 1,
          opacity,
          side: THREE.DoubleSide,
        });
      }
    });
    return c;
  }, [gltf.scene, name, opacity]);

  useEffect(() => {
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.clippingPlanes = clippingPlanes;
        mat.clipShadows = true;
        mat.needsUpdate = true;
      }
    });
  }, [cloned, clippingPlanes]);

  if (!visible) return null;
  return <primitive ref={occluder} object={cloned} />;
}

function PlantBatch({ kind, trees, clippingPlanes }: {
  kind: Species; trees: TreeTuple[]; clippingPlanes: THREE.Plane[];
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => makeVegetationGeometry(kind), [kind]);
  const existing = useAppStore(s => s.terrainMode === 'existing');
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

function CarmelTreesInstanced({ trees, visible, clippingPlanes }: {
  trees: TreeTuple[]; visible: boolean; clippingPlanes: THREE.Plane[];
}) {
  const batches = useMemo(() => SPECIES.map((_, kind) => trees.filter(t => t[5] === kind)), [trees]);
  if (!visible) return null;
  return <group name="carmel-trees">
    {batches.map((batch, kind) => batch.length ? (
      <PlantBatch key={kind} kind={kind as Species} trees={batch} clippingPlanes={clippingPlanes} />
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

      const dist = Math.max(60, camera.position.distanceTo(WORLD_VEC));
      const sc = THREE.MathUtils.clamp(420 / dist, 0.82, 1.06);
      const tf = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%) scale(${sc.toFixed(3)})`;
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
  osmBuildings,
  trees,
  badges,
  badgeElMapRef,
  clippingPlanes,
}: ContextLayersProps) {
  const layers = useAppStore((s) => s.layers);

  return (
    <group name="context-layers">
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <StaticGlbLayer
            url={`${BASE}data/buildings-planned-other.glb`}
            name="buildings-planned-other"
            visible={layers.otherPlanned}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <StaticGlbLayer
            url={`${BASE}data/buildings-public.glb`}
            name="buildings-public"
            visible={layers.publicSites}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <StaticGlbLayer
            url={`${BASE}data/retaining-walls.glb`}
            name="retaining-walls"
            visible={layers.retainingWalls}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>
      <CityContext
        buildings={osmBuildings}
        visible={layers.osmExisting}
        clippingPlanes={clippingPlanes}
      />
      <CarmelTreesInstanced
        trees={trees}
        visible={layers.trees}
        clippingPlanes={clippingPlanes}
      />
      <PlotBadgesProjector badges={badges} elMapRef={badgeElMapRef} />
    </group>
  );
}
