import { Suspense, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useAppStore } from '../store/useAppStore';
import { MediterraneanSea } from './MediterraneanSea';
import { GlbErrorBoundary } from './GlbErrorBoundary';

const BASE = import.meta.env.BASE_URL;

// Exact EPSG:2039 site bbox: E0 + [-260, +320], N0 + [-480, +480]
const ESRI_SITE_SAT_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export' +
  '?bbox=197933,739314,198513,740274&bboxSR=2039&imageSR=2039&size=1536,2048&format=jpg&f=image';

// Exact EPSG:2039 regional bbox: E0 + [-3500, +2000], N0 + [-2200, +2200]
const ESRI_REG_SAT_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export' +
  '?bbox=194693,737594,200193,741994&bboxSR=2039&imageSR=2039&size=1536,1280&format=jpg&f=image';

interface TerrainLayerProps {
  clippingPlanes: THREE.Plane[];
  sunDirection: [number, number, number];
  sunColor: string;
  skyHorizonColor: string;
}

function useExternalTexture(url: string | null) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!url) {
      setTex(null);
      return;
    }
    let alive = true;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      url,
      (loaded) => {
        if (!alive) {
          loaded.dispose();
          return;
        }
        // glTF 2.0 UVs exported by trimesh have v=0 at top (North) -> flipY must be false
        loaded.flipY = false;
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.anisotropy = 8;
        loaded.needsUpdate = true;
        setTex(loaded);
      },
      undefined,
      () => {
        if (alive) setTex(null);
      }
    );
    return () => {
      alive = false;
    };
  }, [url]);

  useEffect(() => {
    return () => {
      tex?.dispose();
    };
  }, [tex]);

  return tex;
}

function TexturedTerrainMesh({
  glbUrl,
  texUrl,
  satelliteTex,
  name,
  clippingPlanes,
}: {
  glbUrl: string;
  texUrl: string;
  satelliteTex: THREE.Texture | null;
  name: string;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  const baseTex = useExternalTexture(texUrl);
  const activeTex = satelliteTex ?? baseTex;

  const clonedScene = useMemo(() => {
    const clone = gltf.scene.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.name = name;
        mesh.geometry.computeVertexNormals();
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.92,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
      }
    });
    return clone;
  }, [gltf.scene, name]);

  useEffect(() => {
    clonedScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.map = activeTex;
        mat.clippingPlanes = clippingPlanes;
        mat.needsUpdate = true;
      }
    });
  }, [clonedScene, activeTex, clippingPlanes]);

  const flyToPoint = useAppStore((s) => s.flyToPoint);

  return (
    <primitive
      object={clonedScene}
      onDoubleClick={(e: { stopPropagation: () => void; point: THREE.Vector3 }) => {
        e.stopPropagation();
        flyToPoint([e.point.x, e.point.y, e.point.z]);
      }}
    />
  );
}

function RoundaboutsMesh({ clippingPlanes }: { clippingPlanes: THREE.Plane[] }) {
  const gltf = useGLTF(`${BASE}data/roundabouts.glb`);
  const cloned = useMemo(() => {
    const c = gltf.scene.clone(true);
    c.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.name = 'roundabouts';
        m.geometry.computeVertexNormals();
        m.castShadow = true;
        m.receiveShadow = true;
        m.material = new THREE.MeshStandardMaterial({
          vertexColors: true,
          flatShading: true,
          roughness: 0.86,
        });
      }
    });
    return c;
  }, [gltf.scene]);

  useEffect(() => {
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.clippingPlanes = clippingPlanes;
        mat.needsUpdate = true;
      }
    });
  }, [cloned, clippingPlanes]);

  return <primitive object={cloned} />;
}

export function TerrainLayer({
  clippingPlanes,
  sunDirection,
  sunColor,
  skyHorizonColor,
}: TerrainLayerProps) {
  const terrainMode = useAppStore((s) => s.terrainMode);
  const satelliteOverlay = useAppStore((s) => s.satelliteOverlay);
  const siteSatTex = useExternalTexture(satelliteOverlay ? ESRI_SITE_SAT_URL : null);
  const regSatTex = useExternalTexture(satelliteOverlay ? ESRI_REG_SAT_URL : null);

  return (
    <group name="terrain-root">
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          {terrainMode === 'proposed' ? (
            <TexturedTerrainMesh
              key="site-proposed"
              name="terrain-site"
              glbUrl={`${BASE}data/terrain-site-proposed.glb`}
              texUrl={`${BASE}data/terrain-site-proposed.webp`}
              satelliteTex={siteSatTex}
              clippingPlanes={clippingPlanes}
            />
          ) : (
            <TexturedTerrainMesh
              key="site-existing"
              name="terrain-site"
              glbUrl={`${BASE}data/terrain-site-existing.glb`}
              texUrl={`${BASE}data/terrain-site-existing.webp`}
              satelliteTex={siteSatTex}
              clippingPlanes={clippingPlanes}
            />
          )}
        </Suspense>
      </GlbErrorBoundary>

      {terrainMode === 'proposed' && (
        <GlbErrorBoundary>
          <Suspense fallback={null}>
            <RoundaboutsMesh clippingPlanes={clippingPlanes} />
          </Suspense>
        </GlbErrorBoundary>
      )}

      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <TexturedTerrainMesh
            name="terrain-regional"
            glbUrl={`${BASE}data/terrain-regional.glb`}
            texUrl={`${BASE}data/terrain-regional.webp`}
            satelliteTex={regSatTex}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>

      <MediterraneanSea
        sunDirection={sunDirection}
        sunColor={sunColor}
        skyHorizonColor={skyHorizonColor}
        clippingPlanes={clippingPlanes}
      />
    </group>
  );
}
