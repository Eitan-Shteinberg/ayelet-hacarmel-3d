import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useAppStore } from '../store/useAppStore';
import { MediterraneanSea } from './MediterraneanSea';
import { GlbErrorBoundary } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';
import { AERIAL_PIXELS_PER_METRE, detailWindow, imageryExport, type BoundsEN } from '../lib/geo';
import { setTerrainNormals, terrainSurface } from './terrainMaps';
import type { SceneMetadata } from '../types';
import type { SolarPosition3D } from '../lib/solar';

const BASE = import.meta.env.BASE_URL;

interface TerrainLayerProps {
  terrain: SceneMetadata['terrain'];
  clippingPlanes: THREE.Plane[];
  solar: SolarPosition3D;
}

function useExternalTexture(url: string | null, relief = false) {
  const [result, setResult] = useState<{ url: string; texture: THREE.Texture | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let texture: THREE.Texture | null = null;
    let objectUrl: string | null = null;
    (async () => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(bytes);
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      if (controller.signal.aborted) return;
      texture = new THREE.Texture(image);
      texture.flipY = false;
      if (relief) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = relief ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      setResult({ url, texture, failed: false });
    })().catch(error => {
      if (controller.signal.aborted) return;
      console.warn(`Terrain texture unavailable: ${url}`, error);
      setResult({ url, texture: null, failed: true });
    }).finally(() => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    });
    return () => {
      controller.abort();
      texture?.dispose();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setResult(null);
    };
  }, [url, relief]);
  return result?.url === url ? result : null;
}

function useDetailWindow(enabled: boolean, site: BoundsEN, region: BoundsEN) {
  const [tile, setTile] = useState<BoundsEN | null>(null);
  const last = useRef({ key: '', since: 0, sampled: -1, applied: '' });
  useEffect(() => {
    if (!enabled) { setTile(null); last.current = { key: '', since: 0, sampled: -1, applied: '' }; }
  }, [enabled]);
  useFrame(({ clock, camera, controls }) => {
    const now = clock.elapsedTime, state = last.current;
    if (!enabled || now - state.sampled < 0.2) return;
    state.sampled = now;
    if (!controls || !('target' in controls) || !(controls.target instanceof THREE.Vector3)) return;
    const t = controls.target;
    const next = detailWindow(t.x, -t.z, camera.position.distanceTo(t), site, region);
    const key = next?.join(',') ?? '';
    if (key !== state.key) { state.key = key; state.since = now; }
    if (key !== state.applied && now-state.since > 0.5) { state.applied = key; setTile(next); }
  });
  return enabled ? tile : null;
}

function TexturedTerrainMesh({
  glbUrl,
  texUrl,
  satelliteTex,
  bumpTex,
  roadTex, terrain, detailTex = null, detailBounds = null,
  name,
  clippingPlanes,
}: {
  glbUrl: string;
  texUrl: string;
  satelliteTex: THREE.Texture | null;
  bumpTex: THREE.Texture | null;
  roadTex: THREE.Texture | null;
  terrain: SceneMetadata['terrain'];
  detailTex?: THREE.Texture | null;
  detailBounds?: BoundsEN | null;
  name: string;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  const occluder = useOccluder(name);
  const baseTex = useExternalTexture(texUrl);
  const activeTex = satelliteTex ?? baseTex?.texture ?? null;
  const surface = useMemo(terrainSurface, []);

  const clonedScene = useMemo(() => {
    const clone = gltf.scene.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.name = name;
        setTerrainNormals(mesh.geometry, terrain);
        mesh.receiveShadow = true;
        mesh.castShadow = name.startsWith('site-');
        mesh.material = surface.material;
      }
    });
    return clone;
  }, [gltf.scene, name, surface, terrain]);

  useLayoutEffect(() => {
    surface.material.map = activeTex;
    surface.material.bumpMap = bumpTex;
    surface.material.clippingPlanes = clippingPlanes;
    surface.material.needsUpdate = true;
  }, [surface, activeTex, bumpTex, clippingPlanes]);
  useLayoutEffect(() => {
    surface.setOverlays(roadTex, terrain.roads_overlay.bounds_local, detailTex, detailBounds, !satelliteTex);
  }, [surface, roadTex, terrain, detailTex, detailBounds, satelliteTex]);
  useEffect(() => () => surface.material.dispose(), [surface]);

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

const TerrainGround = memo(function TerrainGround({ terrain, clippingPlanes }: Omit<TerrainLayerProps, 'solar'>) {
  const terrainMode = useAppStore((s) => s.terrainMode);
  const satelliteOverlay = useAppStore((s) => s.satelliteOverlay);
  const zoning = useAppStore(s => s.visualStyle === 'zoning');
  const setAerialStatus = useAppStore(s => s.setAerialStatus);
  const relief = useExternalTexture(zoning ? null : `${BASE}data/textures/terrain-detail-bump.webp`, true)?.texture ?? null;
  const needsRoads = satelliteOverlay && terrainMode === 'proposed';
  const roads = useExternalTexture(needsRoads ? `${BASE}data/roads-overlay.webp` : null);
  const site = useExternalTexture(satelliteOverlay ? imageryExport(terrain.site_bounds_local, AERIAL_PIXELS_PER_METRE) : null);
  const region = useExternalTexture(satelliteOverlay ? imageryExport(terrain.regional_bounds_local, 8 / 30) : null);
  const tile = useDetailWindow(satelliteOverlay, terrain.site_bounds_local, terrain.regional_bounds_local);
  const detail = useExternalTexture(tile ? imageryExport(tile, AERIAL_PIXELS_PER_METRE) : null);
  const canShowAerial = satelliteOverlay && (!needsRoads || !!roads?.texture);
  const status = site?.failed || region?.failed || roads?.failed || detail?.failed ? 'fallback'
    : canShowAerial && site?.texture && region?.texture ? 'ready' : 'loading';
  useEffect(() => { if (satelliteOverlay) setAerialStatus(status); }, [satelliteOverlay, status, setAerialStatus]);

  return (
    <>
      <GlbErrorBoundary>
        <Suspense fallback={null}>
          <TexturedTerrainMesh
            key={terrainMode}
            name={`site-${terrainMode}`}
            glbUrl={`${BASE}data/terrain-site-${terrainMode}.glb`}
            texUrl={`${BASE}data/${zoning ? 'terrain-site' : 'ground'}-${terrainMode}.webp`}
            satelliteTex={canShowAerial ? site?.texture ?? null : null}
            roadTex={canShowAerial && site?.texture ? roads?.texture ?? null : null}
            terrain={terrain}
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
            satelliteTex={canShowAerial ? region?.texture ?? null : null}
            roadTex={canShowAerial && region?.texture ? roads?.texture ?? null : null}
            terrain={terrain}
            detailTex={canShowAerial && region?.texture ? detail?.texture ?? null : null}
            detailBounds={tile}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
        </Suspense>
      </GlbErrorBoundary>

    </>
  );
});

export function TerrainLayer({ terrain, clippingPlanes, solar }: TerrainLayerProps) {
  return (
    <group name="terrain-root">
      <TerrainGround terrain={terrain} clippingPlanes={clippingPlanes} />
      <MediterraneanSea coast={terrain.coastline_local_en} regionalWest={terrain.regional_bounds_local[0]} solar={solar} />
    </group>
  );
}
