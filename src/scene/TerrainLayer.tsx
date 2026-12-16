import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useAppStore } from '../store/useAppStore';
import { MediterraneanSea } from './MediterraneanSea';
import { GlbAsset } from './GlbErrorBoundary';
import { useOccluder, useOccluderRoots } from './Occluders';
import { AERIAL_PIXELS_PER_METRE, aerialSources, detailWindow, groundPresentation, imageryExport, type BoundsEN } from '../lib/geo';
import { setTerrainNormals, terrainMaps, terrainSurface } from './terrainMaps';
import type { SceneMetadata } from '../types';
import type { SolarPosition3D } from '../lib/solar';
import { fetchBlobWithRetry } from '../lib/fetchRetry';
import {useDrone} from '../store/drone';
import {useFlightGuide} from '../store/flightGuide';
import {useConstrainedConnection, useSaveData} from '../lib/devicePreferences';
import {SettledGaze,TerrainDetailRay} from './terrainDetail';
import {ScenicDisplay,usePageHidden} from './displayQuality';

const BASE = import.meta.env.BASE_URL;
const DATA = `${BASE}data/`;
const ROUNDABOUTS = `${DATA}roundabouts.glb`;
const REGIONAL = `${DATA}terrain-regional.glb`;
const STALLED_MS = 12_000, TEXTURE_TIMEOUT_MS = 60_000;

interface TerrainLayerProps {
  loadContext?: boolean;
  onCoreMounted?: () => void;
  reference?: boolean;
  terrain: SceneMetadata['terrain'];
  clippingPlanes: THREE.Plane[];
  solar: SolarPosition3D;
  isMobile: boolean;
}

type Resident = {url:string; texture:THREE.Texture; bounds:BoundsEN|null; scope:string|null};
type TextureOptions = {relief?:boolean; keep?:string|null; bounds?:BoundsEN|null; retry?:number};
type Issue = {url:string; kind:'failed'|'stalled'};
function coversRequest(resident:Resident|null, url:string|null, keep:string|null) {
  if (!resident || !url) return false;
  if (resident.url === url) return true;
  return !!keep && resident.scope === keep && resident.url.split('&size=')[0] === url.split('&size=')[0]
    && resident.texture.image.naturalWidth >= Number(new URL(url).searchParams.get('size')?.split(',')[0]);
}
function useExternalTexture(url: string | null, {relief=false, keep=null, bounds=null, retry=0}: TextureOptions = {}) {
  const [result, setResult] = useState<Resident|null>(null);
  const [issue, setIssue] = useState<Issue|null>(null);
  const [attempt, setAttempt] = useState(0);
  const previousRetry = useRef(retry);
  const revalidate = useRef<string|null>(null);
  const failures = useRef(new Map<string,number>());
  const resident = useRef<Resident|null>(null);
  useEffect(() => {
    if (previousRetry.current === retry) return;
    previousRetry.current = retry;
    if (url && issue?.url === url) {
      failures.current.delete(url);
      revalidate.current = url;
      setAttempt(n => n+1);
    }
  }, [retry, issue, url]);
  // Release the outgoing GPU image at commit; the new texture isn't uploaded until the next draw.
  useLayoutEffect(()=>()=>{result?.texture.dispose();},[result]);
  useEffect(() => {
    setIssue(null);
    const previous = resident.current;
    // A constrained connection must not redownload a smaller image of the same footprint.
    if (coversRequest(previous,url,keep)) return;
    if (!keep || previous?.scope !== keep) { resident.current=null; setResult(null); }
    if (!url) return;
    const local = url.startsWith(DATA);
    const size = local ? null : new URL(url).searchParams.get('size')!.split(',').map(Number);
    if ((failures.current.get(url) ?? -Infinity) > Date.now()) {
      setIssue({url,kind:'failed'}); return;
    }
    const controller = new AbortController();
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
    const fail = () => {
      if (!local) {
        if (failures.current.size >= 16) failures.current.delete(failures.current.keys().next().value!);
        failures.current.set(url,Date.now()+TEXTURE_TIMEOUT_MS);
      }
      setIssue({url,kind:'failed'});
    };
    const stalled = window.setTimeout(() => setIssue({url,kind:'stalled'}), STALLED_MS);
    const timeout = window.setTimeout(() => {
      cancel();
      console.warn(`Terrain texture timed out: ${url}`);
      fail();
    }, TEXTURE_TIMEOUT_MS);
    const clearTimers = () => {clearTimeout(stalled); clearTimeout(timeout);};
    const manual = revalidate.current === url;
    revalidate.current = null;
    (async () => {
      // StrictMode or a same-turn preference change can cancel before contacting Esri.
      if (!local) { await Promise.resolve(); if (controller.signal.aborted) return; }
      // Keep remote imagery best-effort; do not repeatedly request a failed Esri tile.
      const options = {signal:controller.signal, cache:manual ? 'no-cache' as const : undefined};
      const bytes = local ? await fetchBlobWithRetry(url, options) :
        await fetch(url, options).then(response=>{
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
      if (size && (image.naturalWidth !== size[0] || image.naturalHeight !== size[1]))
        throw new Error('Imagery dimensions do not match the requested footprint');
      const texture = new THREE.Texture(image);
      texture.flipY = false;
      if (relief) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = relief ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      resident.current={url,texture,bounds,scope:keep};
      setIssue(null);
      setResult(resident.current);
    })().catch(error => {
      if (controller.signal.aborted) return;
      console.warn(`Terrain texture unavailable: ${url}`, error);
      fail();
    }).finally(() => {
      clearTimers();
      decoding = null;
      releaseUrl();
    });
    return () => {
      clearTimers();
      cancel();
    };
  }, [url, relief, keep, bounds, attempt]);
  const visible = (keep && result?.scope===keep) || result?.url===url ? result : null;
  return {texture:visible?.texture ?? null, bounds:visible?.bounds ?? null, current:coversRequest(visible,url,keep),
    failed:!!url && issue?.url===url && issue.kind==='failed', retryable:!!url && issue?.url===url};
}

function useDetailWindow(enabled: boolean, site: BoundsEN, region: BoundsEN, ray:TerrainDetailRay|null) {
  const [tile, setTile] = useState<BoundsEN | null>(null);
  const last = useMemo(()=>({key:'',since:0,sampled:-Infinity,applied:'',gaze:new SettledGaze()}),[enabled,ray,site,region]);
  useLayoutEffect(()=>setTile(null),[last]);
  useFrame(({ clock, camera, controls }) => {
    const now = clock.elapsedTime, state = last;
    if (!enabled || now - state.sampled < 0.2) return;
    state.sampled = now;
    if(ray) {
      const next=state.gaze.sample(now,useFlightGuide.getState().fix,fix=>ray.tile(fix));
      const key=next?.join(',') ?? '';
      if(key!==state.applied) { state.applied=key; setTile(next); }
      return;
    }
    if (!controls || !('target' in controls) || !(controls.target instanceof THREE.Vector3)) return;
    const t = controls.target;
    const next = detailWindow(t.x, -t.z, camera.position.distanceTo(t), site, region);
    const key = next?.join(',') ?? '';
    if (key !== state.key) { state.key = key; state.since = now; }
    if (key !== state.applied && now-state.since > 0.5) { state.applied = key; setTile(next); }
  });
  return enabled ? tile : null;
}

function FlightDetailGround({terrain,mode,onRay}:{terrain:SceneMetadata['terrain'];mode:'existing'|'proposed';onRay:(ray:TerrainDetailRay|null)=>void}) {
  const roots=useOccluderRoots(), site=roots.get(`site-${mode}`), region=roots.get('terrain-regional'), crest=roots.get('terrain-carmel-crest');
  useLayoutEffect(()=>{
    if(!site || !region || !crest) return;
    onRay(new TerrainDetailRay([site,region,crest],terrain.site_bounds_local,terrain.regional_bounds_local));
    return ()=>onRay(null);
  },[site,region,crest,terrain,onRay]);
  return null;
}

function TexturedTerrainMesh({
  glbUrl,
  baseTex,
  satelliteTex,
  bumpTex,
  roadTex, needsRoads, terrain, detailTex = null, detailBounds = null, joinImage, joinNatural = false,
  name, onMounted, atmosphere, setPhotoShown,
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
  setPhotoShown: (shown:boolean) => void;
  atmosphere?: SolarPosition3D;
  clippingPlanes: THREE.Plane[];
}) {
  const gltf = useGLTF(glbUrl);
  useLayoutEffect(() => { onMounted?.(); }, [onMounted]);
  const occluder = useOccluder(name);
  const { color, roads, detail } = terrainMaps(baseTex, satelliteTex, needsRoads, roadTex, detailTex);
  const surface = useMemo(terrainSurface, []);
  const photoShown = !!satelliteTex && color === satelliteTex;
  useLayoutEffect(() => {
    if (!photoShown) return;
    setPhotoShown(true);
    return () => setPhotoShown(false);
  }, [photoShown,setPhotoShown]);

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
  useLayoutEffect(()=>surface.setHorizon(terrain,atmosphere),[surface,terrain,atmosphere]);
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

const TerrainGround = memo(function TerrainGround({ terrain, clippingPlanes, isMobile, reference, loadContext=true, onCoreMounted, atmosphere }: Omit<TerrainLayerProps, 'solar'> & {atmosphere?:SolarPosition3D}) {
  const terrainMode = useAppStore(s => reference ? 'existing' : s.terrainMode);
  const satelliteOverlay = useAppStore(s => !reference && s.satelliteOverlay);
  const auto = useAppStore(s => s.aerialPreference === 'auto');
  const limited = useConstrainedConnection(), saveData = useSaveData();
  useLayoutEffect(() => useAppStore.getState().syncAerialAuto(saveData), [saveData]);
  const style = useAppStore(s => reference ? 'concept' : s.visualStyle);
  const selected = satelliteOverlay && !(auto && saveData);
  const { aerial, roads: needsRoads, siteBase, regionalBase } = groundPresentation(terrainMode, style, selected && loadContext);
  const maxSize = useThree(s => s.gl.capabilities.maxTextureSize);
  // Keep the decoded local maps resident independently of the remote request.
  // Neither imagery source gates mounting the collision and sightline meshes.
  const siteGround = useExternalTexture(`${BASE}data/${siteBase}`);
  const regionalGround = useExternalTexture(loadContext ? `${BASE}data/${regionalBase}` : null);
  const crest = terrain.carmel_crest;
  const siteGlb = `${DATA}terrain-site-${terrainMode}.glb`, crestGlb = `${DATA}${crest.glb}`;
  const crestGround = useExternalTexture(loadContext ? `${BASE}data/${crest.albedo}` : null);
  const setAerialStatus = useAppStore(s => s.setAerialStatus);
  const retry = useAppStore(s => s.aerialRetrySeq);
  const relief = useExternalTexture(style === 'zoning' ? null : `${BASE}data/textures/terrain-detail-bump.webp`, {relief:true}).texture;
  const roads = useExternalTexture(needsRoads ? `${BASE}data/roads-overlay.webp` : null, {retry});
  const sources = useMemo(() => aerial ? aerialSources(terrain,isMobile,maxSize,limited) : null, [aerial,terrain,isMobile,maxSize,limited]);
  const previewUrl = sources?.preview ?? null;
  const [released, setReleased] = useState<string|null>(null);
  const more = !!previewUrl && released === previewUrl;
  const region = useExternalTexture(more ? sources?.full ?? null : null, {retry,keep:previewUrl});
  const preview = useExternalTexture(region.texture ? null : previewUrl, {retry});
  useEffect(() => {
    if (!previewUrl || preview.texture || preview.failed || region.texture) {setReleased(previewUrl); return;}
    if (more) return;
    // Give the small request the wire first without letting one stalled response block the site.
    const timer = setTimeout(() => setReleased(previewUrl), limited ? STALLED_MS : 1_500);
    return () => clearTimeout(timer);
  }, [previewUrl,preview.texture,preview.failed,region.texture,more,limited]);
  const regionalPhoto = region.texture ?? preview.texture;
  const site = useExternalTexture(more ? sources!.site : null, {retry,keep:aerial ? terrain.site_bounds_local.join(',') : null});
  const crestPhoto = useExternalTexture(more ? sources!.crest : null, {retry,keep:aerial ? crest.bounds_local.join(',') : null});
  const flying=useDrone(s=>s.active);
  const guided=useFlightGuide(s=>s.enabled);
  const hidden=usePageHidden();
  const [ray,setRay]=useState<TerrainDetailRay|null>(null);
  const canShowAerial = aerial && (!needsRoads || !!roads.texture);
  const canDetail = !limited && !hidden && canShowAerial && !!regionalPhoto;
  const flightDetail = flying && guided && canDetail;
  const tile = useDetailWindow(canDetail && (flying ? flightDetail && !!ray : true), terrain.site_bounds_local,
    terrain.regional_bounds_local,flightDetail ? ray : null);
  const detail = useExternalTexture(tile ? imageryExport(tile,AERIAL_PIXELS_PER_METRE,maxSize) : null,
    {retry,keep:canDetail && (flightDetail || (!flying && (!!atmosphere || !!tile))) ? 'regional-window' : null,bounds:tile});
  const regionalBaseMap = regionalGround?.texture ?? null;
  const joinImage = terrainMaps(regionalBaseMap, regionalPhoto, needsRoads, roads?.texture ?? null, null).color;
  const [siteShown,setSiteShown] = useState(false), [regionShown,setRegionShown] = useState(false), [crestShown,setCrestShown] = useState(false);
  const aerialVisible = (canShowAerial && (siteShown || regionShown)) || (aerial && crestShown);
  const regionUnavailable = !regionalPhoto && preview.failed && (!sources?.full || region.failed);
  const status = reference ? 'reference' : !selected || style === 'zoning' ? 'off'
    : site.failed || regionUnavailable || crestPhoto.failed || roads.failed || detail.failed ? 'fallback'
    : canShowAerial && siteShown && regionShown && crestShown && site.current && crestPhoto.current && (!sources?.full || region.current)
      && (!limited || region.texture) ? 'ready'
    : canShowAerial && regionShown ? 'preview' : 'loading';
  const retryable = aerial && [preview,region,site,crestPhoto,roads,detail].some(source => source.retryable);
  useEffect(() => { setAerialStatus(status, aerialVisible, retryable); }, [status, aerialVisible, retryable, setAerialStatus]);
  useEffect(() => () => setAerialStatus('loading', false), [setAerialStatus]);

  return (
    <>
      {flightDetail && <FlightDetailGround terrain={terrain} mode={terrainMode} onRay={setRay}/>}
      <GlbAsset key={siteGlb} url={siteGlb}>{url=>
          <TexturedTerrainMesh
            name={`site-${terrainMode}`}
            onMounted={onCoreMounted}
            setPhotoShown={setSiteShown}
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
            setPhotoShown={setRegionShown}
            glbUrl={url}
            baseTex={regionalGround?.texture ?? null}
            satelliteTex={regionalPhoto}
            needsRoads={needsRoads}
            roadTex={roads?.texture ?? null}
            terrain={terrain}
            detailTex={detail?.texture ?? null}
            detailBounds={detail.bounds}
            atmosphere={atmosphere}
            bumpTex={relief}
            clippingPlanes={clippingPlanes}
          />
      }</GlbAsset>

      <GlbAsset url={crestGlb}>{url=>
          <TexturedTerrainMesh
            name="terrain-carmel-crest"
            setPhotoShown={setCrestShown}
            glbUrl={url}
            baseTex={crestGround?.texture ?? null}
            satelliteTex={crestPhoto?.texture ?? null}
            needsRoads={false} roadTex={null}
            joinImage={joinImage} joinNatural={joinImage === regionalBaseMap}
            atmosphere={atmosphere}
            terrain={terrain} bumpTex={relief} clippingPlanes={clippingPlanes}
          />
      }</GlbAsset></>}
    </>
  );
});

export function TerrainLayer({ terrain, clippingPlanes, solar, isMobile, reference, loadContext, onCoreMounted }: TerrainLayerProps) {
  const scenic=useContext(ScenicDisplay);
  return (
    <group name="terrain-root">
      <TerrainGround terrain={terrain} clippingPlanes={clippingPlanes} isMobile={isMobile} reference={reference}
        loadContext={loadContext} onCoreMounted={onCoreMounted} atmosphere={scenic ? solar : undefined}/>
      <MediterraneanSea coast={terrain.coastline_local_en} regionalWest={terrain.regional_bounds_local[0]} solar={solar} scenic={scenic}/>
    </group>
  );
}
