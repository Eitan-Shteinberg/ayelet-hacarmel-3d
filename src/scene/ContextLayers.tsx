import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import type { OsmBuildingInstance, PlotBadge, TreeTuple } from '../types';
import { useAppStore } from '../store/useAppStore';
import { GlbErrorBoundary } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';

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
  const occluder = useOccluder('osm-instances');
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
    <group name="osm-existing-group" ref={occluder}>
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
      <OsmExistingInstanced
        buildings={osmBuildings}
        visible={layers.osmExisting}
        clippingPlanes={clippingPlanes}
      />
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <StaticGlbLayer
            url={`${BASE}data/osm-complex.glb`}
            name="osm-complex-buildings"
            visible={layers.osmExisting}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>
      <CarmelTreesInstanced
        trees={trees}
        visible={layers.trees}
        clippingPlanes={clippingPlanes}
      />
      <PlotBadgesProjector badges={badges} elMapRef={badgeElMapRef} />
    </group>
  );
}
