import { Suspense, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useAppStore } from '../store/useAppStore';

const BASE = import.meta.env.BASE_URL;

// Exact EPSG:2039 site patch bbox: E0 + [-260, +320], N0 + [-480, +480]
const ESRI_SAT_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export' +
  '?bbox=197933,739314,198513,740274&bboxSR=2039&imageSR=2039&size=1536,2048&format=jpg&f=image';

interface TerrainLayerProps {
  clippingPlanes: THREE.Plane[];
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
        loaded.anisotropy = 4;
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

function SiteTerrainMesh({
  glbUrl,
  texUrl,
  satelliteTex,
  clippingPlanes,
}: {
  glbUrl: string;
  texUrl: string;
  satelliteTex: THREE.Texture | null;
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
        mesh.name = 'terrain-site';
        mesh.geometry.computeVertexNormals();
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.9,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
      }
    });
    return clone;
  }, [gltf.scene]);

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

  return <primitive object={clonedScene} />;
}

function RegionalTerrainMesh({ clippingPlanes }: { clippingPlanes: THREE.Plane[] }) {
  const gltf = useGLTF(`${BASE}data/terrain-regional.glb`);

  const clonedScene = useMemo(() => {
    const clone = gltf.scene.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.name = 'terrain-regional';
        mesh.geometry.computeVertexNormals();
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.material = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.94,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
      }
    });
    return clone;
  }, [gltf.scene]);

  useEffect(() => {
    clonedScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.clippingPlanes = clippingPlanes;
        mat.needsUpdate = true;
      }
    });
  }, [clonedScene, clippingPlanes]);

  return <primitive object={clonedScene} />;
}

export function TerrainLayer({ clippingPlanes }: TerrainLayerProps) {
  const terrainMode = useAppStore((s) => s.terrainMode);
  const satelliteOverlay = useAppStore((s) => s.satelliteOverlay);
  const satTex = useExternalTexture(satelliteOverlay ? ESRI_SAT_URL : null);

  return (
    <group name="terrain-root">
      <Suspense fallback={null}>
        {terrainMode === 'proposed' ? (
          <SiteTerrainMesh
            key="site-proposed"
            glbUrl={`${BASE}data/terrain-site-proposed.glb`}
            texUrl={`${BASE}data/terrain-site-proposed.webp`}
            satelliteTex={satTex}
            clippingPlanes={clippingPlanes}
          />
        ) : (
          <SiteTerrainMesh
            key="site-existing"
            glbUrl={`${BASE}data/terrain-site-existing.glb`}
            texUrl={`${BASE}data/terrain-site-existing.webp`}
            satelliteTex={satTex}
            clippingPlanes={clippingPlanes}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        <RegionalTerrainMesh clippingPlanes={clippingPlanes} />
      </Suspense>

      {/* Mediterranean Sea horizon plane at Y = 0.0 m extending far west */}
      <mesh
        name="mediterranean-sea"
        position={[-7200, -0.15, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow={false}
      >
        <planeGeometry args={[9500, 14000]} />
        <meshStandardMaterial
          color="#1e6b9c"
          roughness={0.28}
          metalness={0.22}
          clippingPlanes={clippingPlanes}
        />
      </mesh>
    </group>
  );
}
