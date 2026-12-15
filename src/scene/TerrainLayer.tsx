import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useAppStore } from '../store/useAppStore';
import { MediterraneanSea } from './MediterraneanSea';
import { GlbAsset } from './GlbErrorBoundary';
import { useOccluder } from './Occluders';
import { AERIAL_PIXELS_PER_METRE, REGIONAL_PREVIEW_PIXELS_PER_METRE, detailWindow, groundPresentation, imageryExport, regionalPixelsPerMetre, type BoundsEN } from '../lib/geo';
import { setTerrainNormals, terrainMaps, terrainSurface } from './terrainMaps';
import type { SceneMetadata } from '../types';
import type { SolarPosition3D } from '../lib/solar';
import { fetchBlobWithRetry } from '../lib/fetchRetry';
import {useDrone} from '../store/drone';

const BASE = import.meta.env.BASE_URL;
const DATA = `${BASE}data/`;
const ROUNDABOUTS = `${DATA}roundabouts.glb`;
const REGIONAL = `${DATA}terrain-regional.glb`;
const REMOTE_IMAGERY_TIMEOUT_MS = 60_000;

interface TerrainLayerProps {
  loadContext?: boolean;
  onCoreMounted?: () => void;
  reference?: boolean;
  terrain: SceneMetadata['terrain'];
  clippingPlanes: THREE.Plane[];
  solar: SolarPosition3D;
  isMobile: boolean;
}

function useExternalTexture(url: string | null, relief = false) {
  const [result, setResult] = useState<{ url: string; texture: THREE.Texture | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const local=url.startsWith(DATA);
    let texture: THREE.Texture | null = null;
    let objectUrl: string | null = null;
    let decoding: HTMLImageElement | null = null;
    const releaseUrl = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    };
    const cancel = () => {
      controller.abort();
      decoding?.removeAttribute('src');
      releaseUrl();
    };
    const aerialTimeout = local ? null : window.setTimeout(() => {
      cancel();
      console.warn(`Aerial imagery timed out: ${url}`);
      setResult({url, texture:null, failed:true});
    }, REMOTE_IMAGERY_TIMEOUT_MS);
    (async () => {
      // StrictMode or a same-turn preference change can cancel before contacting Esri.
      if (!local) { await Promise.resolve(); if (controller.signal.aborted) return; }
      // Keep remote imagery best-effort; do not repeatedly request a failed Esri tile.
      const bytes = local ? await fetchBlobWithRetry(url, {signal: controller.signal}) :
        await fetch(url, {signal:controller.signal}).then(response=>{
          if(!response.ok)throw new Error(`HTTP ${response.status}`);
          return response.blob();
        });
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(bytes);
      const image = new Image();
      decoding = image;
      image.src = objectUrl;
      await image.decode();
      decoding = null;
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
      if(aerialTimeout!==null)clearTimeout(aerialTimeout);
      decoding = null;
      releaseUrl();
    });
    return () => {
      if(aerialTimeout!==null)clearTimeout(aerialTimeout);
      cancel();
      texture?.dispose();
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
  baseTex,
  satelliteTex,
  bumpTex,
  roadTex, needsRoads, terrain, detailTex = null, detailBounds = null, joinImage, joinNatural = false,
  name, onMounted,
  clippingPlanes,
}: {
  glbUrl: string;
  baseTex: THREE.Texture | null;
  satelliteTex: THREE.Texture | null;
  bumpTex: THREE.Texture | null;
  roadTex: THREE.Texture | null;
  needsRoads: boolean;
  terrain: SceneMetadata['terrain'];
  detailTex?: THREE.Texture | null;
  detailBounds?: BoundsEN | null;
  joinImage?: THREE.Texture | null;
  joinNatural?: boolean;
  name: string;
  onMounted?: () => void;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  useLayoutEffect(() => { onMounted?.(); }, [onMounted]);
  const occluder = useOccluder(name);
  const { color, roads, detail } = terrainMaps(baseTex, satelliteTex, needsRoads, roadTex, detailTex);
  const surface = useMemo(terrainSurface, []);

  const clonedScene = useMemo(() => {
    const clone = gltf.scene.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.name = name;
        setTerrainNormals(mesh.geometry, terrain);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.material = surface.material;
      }
    });
    return clone;
  }, [gltf.scene, name, surface, terrain]);


  useLayoutEffect(() => {
    surface.material.map = color;
    surface.material.color.setHex(color ? 0xffffff : 0xac9e84);
    surface.material.bumpMap = bumpTex;
    surface.material.clippingPlanes = clippingPlanes;
    surface.material.clipShadows = clippingPlanes.length > 0;
    surface.material.needsUpdate = true;
  }, [surface, color, bumpTex, clippingPlanes]);
  useLayoutEffect(() => {
    surface.setOverlays(roads, terrain.roads_overlay.bounds_local, detail, detailBounds, color === baseTex);
  }, [surface, roads, terrain, detail, detailBounds, color, baseTex]);
  useLayoutEffect(() => {
    surface.setJoin(joinImage, joinNatural, terrain.regional_bounds_local);
  }, [surface, joinImage, joinNatural, terrain]);
  useEffect(() => () => surface.material.dispose(), [surface]);

  const flyToPoint = useAppStore((s) => s.flyToPoint);

  return (
    <primitive
      ref={occluder}
      object={clonedScene}
      onDoubleClick={(e: { stopPropagation: () => void; point: THREE.Vector3 }) => {
        e.stopPropagation();
        if(useDrone.getState().active)return;
        flyToPoint([e.point.x, e.point.y, e.point.z]);
      }}
    />
  );
}

function RoundaboutsMesh({url, clippingPlanes }: {url:string; clippingPlanes: THREE.Plane[] }) {
  const gltf = useGLTF(url);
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

const TerrainGround = memo(function TerrainGround({ terrain, clippingPlanes, isMobile, reference, loadContext=true, onCoreMounted }: Omit<TerrainLayerProps, 'solar'>) {
  const terrainMode = useAppStore(s => reference ? 'existing' : s.terrainMode);
  const satelliteOverlay = useAppStore(s => !reference && s.satelliteOverlay);
  const style = useAppStore(s => reference ? 'concept' : s.visualStyle);
  const { aerial, roads: needsRoads, siteBase, regionalBase } = groundPresentation(terrainMode, style, satelliteOverlay && loadContext);
  const maxSize = useThree(s => s.gl.capabilities.maxTextureSize);
  // Keep the decoded local maps resident independently of the remote request.
  // Neither imagery source gates mounting the collision and sightline meshes.
  const siteGround = useExternalTexture(`${BASE}data/${siteBase}`);
  const regionalGround = useExternalTexture(loadContext ? `${BASE}data/${regionalBase}` : null);
  const crest = terrain.carmel_crest;
  const siteGlb = `${DATA}terrain-site-${terrainMode}.glb`, crestGlb = `${DATA}${crest.glb}`;
  const crestGround = useExternalTexture(loadContext ? `${BASE}data/${crest.albedo}` : null);
  const setAerialStatus = useAppStore(s => s.setAerialStatus);
  const relief = useExternalTexture(style === 'zoning' ? null : `${BASE}data/textures/terrain-detail-bump.webp`, true)?.texture ?? null;
  const roads = useExternalTexture(needsRoads ? `${BASE}data/roads-overlay.webp` : null);
  // Keep the site overview below ~9 MiB RGBA8 before mipmaps on phones.
  const site = useExternalTexture(aerial ? imageryExport(terrain.site_bounds_local, AERIAL_PIXELS_PER_METRE, isMobile?Math.min(maxSize,2048):maxSize) : null);
  const regionUrl = aerial ? imageryExport(terrain.regional_bounds_local, regionalPixelsPerMetre(isMobile), maxSize) : null;
  const region = useExternalTexture(regionUrl);
  const previewUrl = aerial && !region?.texture ? imageryExport(terrain.regional_bounds_local, REGIONAL_PREVIEW_PIXELS_PER_METRE, maxSize) : null;
  // Both exports cover exactly the same ITM bounds. On a small GPU their sizes may coincide.
  const preview = useExternalTexture(previewUrl !== regionUrl ? previewUrl : null);
  const regionalPhoto = region?.texture ?? preview?.texture ?? null;
  const crestPhoto = useExternalTexture(aerial ? imageryExport(crest.bounds_local, regionalPixelsPerMetre(isMobile)/2, maxSize) : null);
  const flying=useDrone(s=>s.active);
  const tile = useDetailWindow(aerial&&!flying, terrain.site_bounds_local, terrain.regional_bounds_local);
  const detail = useExternalTexture(tile ? imageryExport(tile, AERIAL_PIXELS_PER_METRE, maxSize) : null);
  const canShowAerial = aerial && (!needsRoads || !!roads?.texture);
  const regionalBaseMap = regionalGround?.texture ?? null;
  const joinImage = terrainMaps(regionalBaseMap, regionalPhoto, needsRoads, roads?.texture ?? null, null).color;
  const aerialVisible = (canShowAerial && !!(site?.texture || regionalPhoto)) || (aerial && !!crestPhoto?.texture);
  const regionUnavailable = region?.failed && (previewUrl === regionUrl || preview?.failed);
  const status = site?.failed || regionUnavailable || crestPhoto?.failed || roads?.failed || detail?.failed ? 'fallback'
    : canShowAerial && preview?.texture && !region?.texture ? 'preview'
    : canShowAerial && site?.texture && region?.texture && crestPhoto?.texture ? 'ready' : 'loading';
  useEffect(() => { setAerialStatus(status, aerialVisible); }, [status, aerialVisible, setAerialStatus]);
  useEffect(() => () => setAerialStatus('loading', false), [setAerialStatus]);

  return (
    <>
      <GlbAsset key={siteGlb} url={siteGlb}>{url=>
          <TexturedTerrainMesh
            name={`site-${terrainMode}`}
            onMounted={onCoreMounted}
            glbUrl={url}
            baseTex={siteGround?.texture ?? null}
            satelliteTex={site?.texture ?? null}
            needsRoads={needsRoads}
            roadTex={roads?.texture ?? null}
            terrain={terrain}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
      }</GlbAsset>

      {loadContext && terrainMode === 'proposed' && (
        <GlbAsset url={ROUNDABOUTS}>{url=><RoundaboutsMesh url={url} clippingPlanes={clippingPlanes}/>}</GlbAsset>
      )}

      {loadContext && <><GlbAsset url={REGIONAL}>{url=>
          <TexturedTerrainMesh
            name="terrain-regional"
            glbUrl={url}
            baseTex={regionalGround?.texture ?? null}
            satelliteTex={regionalPhoto}
            needsRoads={needsRoads}
            roadTex={roads?.texture ?? null}
            terrain={terrain}
            detailTex={detail?.texture ?? null}
            detailBounds={tile}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
      }</GlbAsset>

      <GlbAsset url={crestGlb}>{url=>
          <TexturedTerrainMesh
            name="terrain-carmel-crest"
            glbUrl={url}
            baseTex={crestGround?.texture ?? null}
            satelliteTex={crestPhoto?.texture ?? null}
            needsRoads={false} roadTex={null}
            joinImage={joinImage} joinNatural={joinImage === regionalBaseMap}
            terrain={terrain} bumpTex={relief} clippingPlanes={clippingPlanes}
          />
      }</GlbAsset></>}
    </>
  );
});

export function TerrainLayer({ terrain, clippingPlanes, solar, isMobile, reference, loadContext, onCoreMounted }: TerrainLayerProps) {
  return (
    <group name="terrain-root">
      <TerrainGround terrain={terrain} clippingPlanes={clippingPlanes} isMobile={isMobile} reference={reference}
        loadContext={loadContext} onCoreMounted={onCoreMounted}/>
      <MediterraneanSea coast={terrain.coastline_local_en} regionalWest={terrain.regional_bounds_local[0]} solar={solar} />
    </group>
  );
}
