import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Html, useGLTF } from '@react-three/drei';
import type { OsmBuildingInstance, PlotBadge, TreeTuple } from '../types';
import { useAppStore } from '../store/useAppStore';

const BASE = import.meta.env.BASE_URL;

interface ContextLayersProps {
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[];
  badges: PlotBadge[];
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
  return <primitive object={cloned} />;
}

function OsmExistingInstanced({
  buildings,
  visible,
  clippingPlanes,
}: {
  buildings: OsmBuildingInstance[];
  visible: boolean;
  clippingPlanes: THREE.Plane[];
}) {
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh || !visible) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      dummy.position.set(b.pos[0], b.pos[1], b.pos[2]);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.size[0], b.size[1], b.size[2]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      // Subtle realistic shade variation across Tirat Carmel neighborhood
      const shade = 0.78 + ((i * 37) % 15) * 0.01;
      color.setRGB(shade, shade * 0.98, shade * 0.94);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [buildings, visible]);

  if (!visible || buildings.length === 0) return null;

  return (
    <instancedMesh
      ref={ref}
      name="osm-existing-buildings"
      args={[undefined, undefined, buildings.length]}
      castShadow
      receiveShadow
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color="#d9d5cc"
        roughness={0.88}
        clippingPlanes={clippingPlanes}
        clipShadows
      />
    </instancedMesh>
  );
}

function CarmelTreesInstanced({
  trees,
  visible,
  clippingPlanes,
}: {
  trees: TreeTuple[];
  visible: boolean;
  clippingPlanes: THREE.Plane[];
}) {
  const { pines, cypresses } = useMemo(() => {
    const p: TreeTuple[] = [];
    const c: TreeTuple[] = [];
    for (const tr of trees) {
      if (tr[5] === 1) c.push(tr);
      else p.push(tr);
    }
    return { pines: p, cypresses: c };
  }, [trees]);

  const pineRef = useRef<THREE.InstancedMesh>(null);
  const cypressRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    if (pineRef.current && visible) {
      pines.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        dummy.position.set(x, y + h * 0.55, z);
        dummy.rotation.set(0, (i * 1.7) % 6.28, 0);
        dummy.scale.set(r, h * 0.6, r);
        dummy.updateMatrix();
        pineRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.28 + ((i % 7) - 3) * 0.008, 0.34, 0.25 + (i % 5) * 0.02);
        pineRef.current!.setColorAt(i, col);
      });
      pineRef.current.instanceMatrix.needsUpdate = true;
      if (pineRef.current.instanceColor) pineRef.current.instanceColor.needsUpdate = true;
    }

    if (cypressRef.current && visible) {
      cypresses.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        dummy.position.set(x, y + h * 0.5, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(r * 0.55, h, r * 0.55);
        dummy.updateMatrix();
        cypressRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.32 + ((i % 5) - 2) * 0.007, 0.36, 0.20 + (i % 4) * 0.02);
        cypressRef.current!.setColorAt(i, col);
      });
      cypressRef.current.instanceMatrix.needsUpdate = true;
      if (cypressRef.current.instanceColor) cypressRef.current.instanceColor.needsUpdate = true;
    }
  }, [pines, cypresses, visible]);

  if (!visible || trees.length === 0) return null;

  return (
    <group name="carmel-trees">
      {pines.length > 0 && (
        <instancedMesh ref={pineRef} args={[undefined, undefined, pines.length]} castShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <meshStandardMaterial
            color="#ffffff"
            roughness={0.92}
            clippingPlanes={clippingPlanes}
          />
        </instancedMesh>
      )}
      {cypresses.length > 0 && (
        <instancedMesh ref={cypressRef} args={[undefined, undefined, cypresses.length]} castShadow>
          <coneGeometry args={[1, 1, 6]} />
          <meshStandardMaterial
            color="#ffffff"
            roughness={0.92}
            clippingPlanes={clippingPlanes}
          />
        </instancedMesh>
      )}
    </group>
  );
}

function PlotBadgesLayer({ badges }: { badges: PlotBadge[] }) {
  const layers = useAppStore((s) => s.layers);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const selectPlot = useAppStore((s) => s.selectPlot);

  // Hide badges in first-person balcony POV so view to the sea is totally clean
  if (!layers.plotBadges || cameraPreset.startsWith('balcony')) return null;

  const visibleBadges = badges.filter((b) => {
    if (b.group === 'lottery_1961') return layers.p1961;
    if (b.group === 'lottery_1960') return layers.p1960;
    if (b.group === 'commercial_public' || b.group === 'public_institution') return layers.publicSites;
    return false; // Keep map crisp — show hero 1961, 1960, and civic landmarks 801/201
  });

  return (
    <group name="plot-badges">
      {visibleBadges.map((b) => {
        const is1961 = b.group === 'lottery_1961';
        const is1960 = b.group === 'lottery_1960';
        const isSelected = is1961 && selectedPlot === b.plot;

        const cls = is1961
          ? isSelected
            ? 'bg-sky-500 text-white ring-2 ring-white scale-110 shadow-lg shadow-sky-500/40'
            : 'bg-blue-600/95 text-white hover:bg-sky-500 shadow-md border border-blue-300/60'
          : is1960
            ? 'bg-amber-600/90 text-white border border-amber-200/50 shadow'
            : 'bg-teal-700/90 text-white border border-teal-200/50 shadow';

        return (
          <Html
            key={`badge-${b.plot}`}
            position={b.pos_3js}
            center
            distanceFactor={380}
            zIndexRange={[10, 0]}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (is1961) selectPlot(b.plot);
              }}
              className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold leading-none whitespace-nowrap transition-transform ${
                is1961 ? 'cursor-pointer' : 'cursor-default pointer-events-none opacity-85'
              } ${cls}`}
              title={`${b.plot} (${b.prototype})`}
            >
              {b.plot}
              {is1961 && <span className="ms-1 opacity-80 font-medium text-[9px]">•{b.units}</span>}
            </button>
          </Html>
        );
      })}
    </group>
  );
}

export function ContextLayers({ osmBuildings, trees, badges, clippingPlanes }: ContextLayersProps) {
  const layers = useAppStore((s) => s.layers);

  return (
    <group name="context-layers">
      <Suspense fallback={null}>
        <StaticGlbLayer
          url={`${BASE}data/buildings-1960.glb`}
          name="buildings-1960"
          visible={layers.p1960}
          clippingPlanes={clippingPlanes}
        />
      </Suspense>
      <Suspense fallback={null}>
        <StaticGlbLayer
          url={`${BASE}data/buildings-planned-other.glb`}
          name="buildings-planned-other"
          visible={layers.otherPlanned}
          clippingPlanes={clippingPlanes}
          opacity={0.86}
        />
      </Suspense>
      <Suspense fallback={null}>
        <StaticGlbLayer
          url={`${BASE}data/buildings-public.glb`}
          name="buildings-public"
          visible={layers.publicSites}
          clippingPlanes={clippingPlanes}
        />
      </Suspense>
      <Suspense fallback={null}>
        <StaticGlbLayer
          url={`${BASE}data/retaining-walls.glb`}
          name="retaining-walls"
          visible={layers.retainingWalls}
          clippingPlanes={clippingPlanes}
        />
      </Suspense>
      <OsmExistingInstanced
        buildings={osmBuildings}
        visible={layers.osmExisting}
        clippingPlanes={clippingPlanes}
      />
      <CarmelTreesInstanced
        trees={trees}
        visible={layers.trees}
        clippingPlanes={clippingPlanes}
      />
      <PlotBadgesLayer badges={badges} />
    </group>
  );
}
