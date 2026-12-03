import { Suspense, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useAppStore } from '../store/useAppStore';
import { MediterraneanSea } from './MediterraneanSea';
import { GlbErrorBoundary } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';
import { imageryExport } from '../lib/geo';
import type { SceneMetadata } from '../types';

const BASE = import.meta.env.BASE_URL;

interface TerrainLayerProps {
  terrain: SceneMetadata['terrain'];
  clippingPlanes: THREE.Plane[];
  sunDirection: [number, number, number];
  sunColor: string;
  skyHorizonColor: string;
}

function useExternalTexture(url: string | null, relief = false) {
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
        if (relief) {
          loaded.wrapS = loaded.wrapT = THREE.RepeatWrapping;
          loaded.colorSpace = THREE.NoColorSpace;
        } else {
          loaded.colorSpace = THREE.SRGBColorSpace;
        }
        loaded.anisotropy = 8;
        loaded.needsUpdate = true;
        setTex(loaded);
      },
      undefined,
      error => {
        console.warn(`Terrain texture unavailable: ${url}`, error);
        if (alive) setTex(null);
      }
    );
    return () => {
      alive = false;
    };
  }, [url, relief]);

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
  bumpTex,
  name,
  clippingPlanes,
}: {
  glbUrl: string;
  texUrl: string;
  satelliteTex: THREE.Texture | null;
  bumpTex: THREE.Texture | null;
  name: string;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  const occluder = useOccluder(name);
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
        const material = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.92,
          metalness: 0.0,
          side: THREE.DoubleSide,
          bumpScale: 0.035,
        });
        material.onBeforeCompile = shader => {
          shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
            #include <uv_vertex>
            #ifdef USE_BUMPMAP
              vBumpMapUv = (modelMatrix * vec4(position, 1.0)).xz / 4.0;
            #endif`);
        };
        mesh.material = material;
      }
    });
    return clone;
  }, [gltf.scene, name]);

  useEffect(() => {
    clonedScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.map = activeTex;
        mat.bumpMap = bumpTex;
        mat.clippingPlanes = clippingPlanes;
        mat.needsUpdate = true;
      }
    });
  }, [clonedScene, activeTex, bumpTex, clippingPlanes]);

  useEffect(() => () => clonedScene.traverse(obj => {
    if (obj instanceof THREE.Mesh) obj.material.dispose();
  }), [clonedScene]);

  const flyToPoint = useAppStore((s) => s.flyToPoint);

  return (
    <primitive
      ref={occluder}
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
  const occluder = useOccluder('roundabouts');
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

  return <primitive ref={occluder} object={cloned} />;
}

export function TerrainLayer({
  terrain,
  clippingPlanes,
  sunDirection,
  sunColor,
  skyHorizonColor,
}: TerrainLayerProps) {
  const terrainMode = useAppStore((s) => s.terrainMode);
  const satelliteOverlay = useAppStore((s) => s.satelliteOverlay);
  const zoning = useAppStore(s => s.visualStyle === 'zoning');
  const relief = useExternalTexture(zoning ? null : `${BASE}data/textures/terrain-detail-bump.webp`, true);
  const siteSatTex = useExternalTexture(satelliteOverlay ? imageryExport(terrain.site_bounds_local, 2) : null);
  const regSatTex = useExternalTexture(satelliteOverlay ? imageryExport(terrain.regional_bounds_local, 8 / 30) : null);

  return (
    <group name="terrain-root">
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <TexturedTerrainMesh
            key={terrainMode}
            name={`site-${terrainMode}`}
            glbUrl={`${BASE}data/terrain-site-${terrainMode}.glb`}
            texUrl={`${BASE}data/${zoning ? 'terrain-site' : 'ground'}-${terrainMode}.webp`}
            satelliteTex={siteSatTex}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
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
            texUrl={`${BASE}data/terrain-regional${terrainMode === 'proposed' ? '-proposed' : ''}.webp`}
            satelliteTex={regSatTex}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>

      <MediterraneanSea
        coast={terrain.coastline_local_en}
        sunDirection={sunDirection}
        sunColor={sunColor}
        skyHorizonColor={skyHorizonColor}
      />
    </group>
  );
}
