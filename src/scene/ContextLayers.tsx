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
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const roofRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const roof = roofRef.current;
    if (!body || !roof || !visible) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const roofColor = new THREE.Color();

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      dummy.position.set(b.pos[0], b.pos[1], b.pos[2]);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.size[0], b.size[1], b.size[2]);
      dummy.updateMatrix();
      body.setMatrixAt(i, dummy.matrix);

      // Warm Mediterranean Tirat Carmel facade palette (cream, sand, off-white, pale ochre)
      const v = 0.80 + ((i * 37) % 16) * 0.01;
      color.setRGB(v, v * 0.96, v * 0.89);
      body.setColorAt(i, color);

      // Distinct rooftop gravel / terracotta cap so western city reads realistically from balconies
      const roofY = b.pos[1] + b.size[1] * 0.5 + 0.16;
      dummy.position.set(b.pos[0], roofY, b.pos[2]);
      dummy.scale.set(b.size[0] * 0.96, 0.34, b.size[2] * 0.96);
      dummy.updateMatrix();
      roof.setMatrixAt(i, dummy.matrix);
      if (b.h <= 7.5 && i % 3 === 0) {
        roofColor.set('#9c563a'); // Terracotta tiled low-rise roof
      } else {
        const rv = 0.62 + ((i * 19) % 12) * 0.015;
        roofColor.setRGB(rv, rv * 0.98, rv * 0.95); // Flat Mediterranean gravel/solar roof
      }
      roof.setColorAt(i, roofColor);
    }
    body.instanceMatrix.needsUpdate = true;
    roof.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (roof.instanceColor) roof.instanceColor.needsUpdate = true;
  }, [buildings, visible]);

  if (!visible || buildings.length === 0) return null;

  return (
    <group name="osm-existing-group">
      <instancedMesh
        ref={bodyRef}
        name="osm-existing-buildings"
        args={[undefined, undefined, buildings.length]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color="#efe9dc"
          roughness={0.88}
          clippingPlanes={clippingPlanes}
          clipShadows
        />
      </instancedMesh>
      <instancedMesh
        ref={roofRef}
        name="osm-existing-roofs"
        args={[undefined, undefined, buildings.length]}
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.92} clippingPlanes={clippingPlanes} />
      </instancedMesh>
    </group>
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
  const { pines, cypresses, olives } = useMemo(() => {
    const p: TreeTuple[] = [];
    const c: TreeTuple[] = [];
    const o: TreeTuple[] = [];
    for (const tr of trees) {
      if (tr[5] === 1) c.push(tr);
      else if (tr[5] === 2) o.push(tr);
      else p.push(tr);
    }
    return { pines: p, cypresses: c, olives: o };
  }, [trees]);

  const trunks = useMemo(() => [...pines, ...olives], [pines, olives]);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const pineLowRef = useRef<THREE.InstancedMesh>(null);
  const pineTopRef = useRef<THREE.InstancedMesh>(null);
  const cypressRef = useRef<THREE.InstancedMesh>(null);
  const oliveRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    if (!visible) return;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // Warm timber trunks for Aleppo pines & olive shade trees
    if (trunkRef.current) {
      trunks.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        const trunkH = h * 0.45;
        dummy.position.set(x, y + trunkH * 0.5 - 0.3, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(Math.max(0.24, r * 0.12), trunkH + 0.6, Math.max(0.24, r * 0.12));
        dummy.updateMatrix();
        trunkRef.current!.setMatrixAt(i, dummy.matrix);
      });
      trunkRef.current.instanceMatrix.needsUpdate = true;
    }

    // Two-lobe spreading Aleppo pine crowns (rich Carmel forest silhouettes)
    if (pineLowRef.current && pineTopRef.current) {
      pines.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        const rot = (i * 1.7) % 6.28;
        dummy.position.set(x, y + h * 0.54, z);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.set(r * 1.05, h * 0.36, r * 0.95);
        dummy.updateMatrix();
        pineLowRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.27 + ((i % 7) - 3) * 0.008, 0.35, 0.21 + (i % 5) * 0.016);
        pineLowRef.current!.setColorAt(i, col);

        // Sunlit upper spreading umbrella lobe
        dummy.position.set(x + Math.cos(rot) * 0.45, y + h * 0.78, z + Math.sin(rot) * 0.45);
        dummy.scale.set(r * 0.78, h * 0.28, r * 0.74);
        dummy.updateMatrix();
        pineTopRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.26 + ((i % 7) - 3) * 0.008, 0.38, 0.28 + (i % 5) * 0.018);
        pineTopRef.current!.setColorAt(i, col);
      });
      pineLowRef.current.instanceMatrix.needsUpdate = true;
      pineTopRef.current.instanceMatrix.needsUpdate = true;
      if (pineLowRef.current.instanceColor) pineLowRef.current.instanceColor.needsUpdate = true;
      if (pineTopRef.current.instanceColor) pineTopRef.current.instanceColor.needsUpdate = true;
    }

    // Tall slender Mediterranean cypresses
    if (cypressRef.current) {
      cypresses.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        dummy.position.set(x, y + h * 0.52, z);
        dummy.rotation.set(0, (i * 0.9) % 6.28, 0);
        dummy.scale.set(r * 0.62, h * 0.95, r * 0.62);
        dummy.updateMatrix();
        cypressRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.32 + ((i % 5) - 2) * 0.007, 0.36, 0.18 + (i % 4) * 0.018);
        cypressRef.current!.setColorAt(i, col);
      });
      cypressRef.current.instanceMatrix.needsUpdate = true;
      if (cypressRef.current.instanceColor) cypressRef.current.instanceColor.needsUpdate = true;
    }

    // Silvery-green Mediterranean olive & street-side shade trees
    if (oliveRef.current) {
      olives.forEach((tr, i) => {
        const [x, y, z, r, h] = tr;
        dummy.position.set(x, y + h * 0.65, z);
        dummy.rotation.set(0, (i * 2.1) % 6.28, 0);
        dummy.scale.set(r * 0.95, h * 0.42, r * 0.9);
        dummy.updateMatrix();
        oliveRef.current!.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.24 + ((i % 5) - 2) * 0.01, 0.28, 0.33 + (i % 4) * 0.02);
        oliveRef.current!.setColorAt(i, col);
      });
      oliveRef.current.instanceMatrix.needsUpdate = true;
      if (oliveRef.current.instanceColor) oliveRef.current.instanceColor.needsUpdate = true;
    }
  }, [pines, cypresses, olives, trunks, visible]);

  if (!visible || trees.length === 0) return null;

  return (
    <group name="carmel-trees">
      {trunks.length > 0 && (
        <instancedMesh ref={trunkRef} args={[undefined, undefined, trunks.length]} castShadow>
          <cylinderGeometry args={[0.7, 1.0, 1, 5]} />
          <meshStandardMaterial color="#6e543e" roughness={0.95} clippingPlanes={clippingPlanes} />
        </instancedMesh>
      )}
      {pines.length > 0 && (
        <>
          <instancedMesh ref={pineLowRef} args={[undefined, undefined, pines.length]} castShadow receiveShadow>
            <icosahedronGeometry args={[1, 1]} />
            <meshStandardMaterial color="#ffffff" roughness={0.9} flatShading clippingPlanes={clippingPlanes} />
          </instancedMesh>
          <instancedMesh ref={pineTopRef} args={[undefined, undefined, pines.length]} castShadow>
            <icosahedronGeometry args={[1, 1]} />
            <meshStandardMaterial color="#ffffff" roughness={0.88} flatShading clippingPlanes={clippingPlanes} />
          </instancedMesh>
        </>
      )}
      {cypresses.length > 0 && (
        <instancedMesh ref={cypressRef} args={[undefined, undefined, cypresses.length]} castShadow>
          <coneGeometry args={[1, 1, 7]} />
          <meshStandardMaterial color="#ffffff" roughness={0.9} flatShading clippingPlanes={clippingPlanes} />
        </instancedMesh>
      )}
      {olives.length > 0 && (
        <instancedMesh ref={oliveRef} args={[undefined, undefined, olives.length]} castShadow receiveShadow>
          <icosahedronGeometry args={[1, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.88} flatShading clippingPlanes={clippingPlanes} />
        </instancedMesh>
      )}
    </group>
  );
}

function PlotBadgesLayer({ badges }: { badges: PlotBadge[] }) {
  const layers = useAppStore((s) => s.layers);
  const activeProject = useAppStore((s) => s.activeProject);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const planMode = useAppStore((s) => s.planMode);
  const selectPlot = useAppStore((s) => s.selectPlot);

  // Keep <Html> portals mounted and toggle visibility via CSS to avoid React 19 / drei portal unmount races
  const globalHidden = !layers.plotBadges || cameraPreset.startsWith('balcony');

  return (
    <group name="plot-badges">
      {badges.map((b) => {
        const is1961 = b.group === 'lottery_1961';
        const is1960 = b.group === 'lottery_1960';
        const isInteractive = is1961 || is1960;
        const isSelected = isInteractive && selectedPlot === b.plot;

        const isVisible =
          !globalHidden &&
          (is1961
            ? layers.p1961 && (activeProject === '1961' || layers.contextBadges)
            : is1960
              ? layers.p1960 && (activeProject === '1960' || layers.contextBadges)
              : layers.contextBadges &&
                (b.group === 'commercial_public' || b.group === 'public_institution') &&
                layers.publicSites);

        const cls = is1961
          ? isSelected
            ? 'bg-sky-500 text-white ring-2 ring-white scale-110 shadow-lg shadow-sky-500/40'
            : planMode === 'sheves_2026'
              ? 'bg-amber-600/95 text-white hover:bg-amber-500 shadow-md border border-amber-200/80'
              : 'bg-blue-600/95 text-white hover:bg-sky-500 shadow-md border border-blue-300/60'
          : is1960
            ? isSelected
              ? 'bg-amber-400 text-slate-950 ring-2 ring-white scale-110 shadow-lg shadow-amber-500/40'
              : planMode === 'sheves_2026'
                ? 'bg-emerald-600/95 text-white hover:bg-emerald-500 shadow-md border border-emerald-200/80'
                : 'bg-amber-600/95 text-white hover:bg-amber-500 shadow-md border border-amber-200/70'
            : 'bg-teal-700/90 text-white border border-teal-200/50 shadow';

        return (
          <Html
            key={`badge-${b.plot}`}
            position={b.pos_3js}
            center
            distanceFactor={380}
            zIndexRange={[10, 0]}
            style={{ display: isVisible ? 'block' : 'none', pointerEvents: isVisible ? 'auto' : 'none' }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isInteractive) selectPlot(b.plot);
              }}
              className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold leading-none whitespace-nowrap transition-transform ${
                isInteractive ? 'cursor-pointer' : 'cursor-default pointer-events-none opacity-85'
              } ${cls}`}
              title={`${b.plot} (${b.prototype})`}
            >
              {b.plot}
              {isInteractive && <span className="ms-1 opacity-85 font-medium text-[9px]">•{b.units}</span>}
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
