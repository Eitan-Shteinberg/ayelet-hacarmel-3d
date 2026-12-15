import { lazy,Suspense,memo, useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  TreeTuple,
  VisibilityMode,
} from '../types';
import { useAppStore } from '../store/useAppStore';
import { computeSolarPosition, photoSun, solarFogRange, type SolarPosition3D } from '../lib/solar';
import { fitSunShadow, shadowReceivers } from '../lib/shadow';
import { TerrainLayer } from './TerrainLayer';
import { ContextLayers } from './ContextLayers';
import { CameraRig } from './CameraRig';
import { SightlineAnalyzer } from './SightlineAnalyzer';
import { Occluders } from './Occluders';
import { SolarAtmosphere } from './SolarAtmosphere';
import { TerrainSunProbe } from './TerrainSunProbe';
import type { NearbyDirectory } from '../lib/nearby';
import { NearbyProjector } from './NearbyProjector';
import { RendererUnavailable } from '../components/SceneRecovery';
import {FrontageCutProbe} from './FrontageCutProbe';
import { useConstrainedConnection } from '../lib/devicePreferences';
import { useBalconySplit } from '../store/balconySplit';
import type { PhotoReference } from '../lib/photoMatch';
import { FloorPointerSurface } from '../components/FloorPointerSurface';
import {useDrone} from '../store/drone';
import {DroneBoundary} from '../components/DroneBoundary';

const NO_TREES: TreeTuple[] = [];
const DroneFlight=lazy(()=>import('./DroneFlight').then(m=>({default:m.DroneFlight})));
const PhotoRenderPass=lazy(()=>import('./PhotoRenderPass').then(m=>({default:m.PhotoRenderPass})));
const BalconySplitRenderPass=lazy(()=>import('./BalconySplitRenderPass').then(m=>({default:m.BalconySplitRenderPass})));

interface SceneCanvasProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
  p1960: Project1961Data;
  combinedProjects: Project1961Data;
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[] | null;
  badgeElMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
  nearby: NearbyDirectory | null;
  nearbyLabels: MutableRefObject<Map<string,HTMLButtonElement>>;
  isMobile: boolean;
  loadContext: boolean;
  photoStudyOpen?: boolean;
  onCoreMounted: () => void;
  photoStudy?: {photo:PhotoReference; air:VisibilityMode; frame:RefObject<HTMLDivElement|null>; onReady:(id:string|null)=>void};
}

const BOUNCE = {
  day:      { sky: '#b3d6fd', horizon: '#fff2db', sea: '#a9cee7', land: '#ac9e84', key: 2.4 },
  golden:   { sky: '#a8bedf', horizon: '#ffd1a0', sea: '#94b8d2', land: '#aa9373', key: 1.9 },
  sunset:   { sky: '#8797be', horizon: '#ffac79', sea: '#888ba3', land: '#96795e', key: 1.2 },
  twilight: { sky: '#68799e', horizon: '#ac8096', sea: '#566789', land: '#615861', key: 0 },
};

// Drei captures six faces whenever its children change, even with frames={1}.
// Only recapture these broad reflection sources on a phase or sector crossing.
const PhaseEnvironment = memo(function PhaseEnvironment({ phase, sector, band }: {
  phase: SolarPosition3D['phase']; sector: number; band: number;
}) {
  const fill = BOUNCE[phase];
  const az = sector * Math.PI / 4, alt = band * Math.PI / 12;
  return (
    <Environment resolution={64} frames={1} environmentIntensity={0.64}>
      <Lightformer form="circle" intensity={1.6} color={fill.sky}
        position={[0, 12, 0]} rotation={[Math.PI / 2, 0, 0]} scale={32} />
      {/* A fresh target on each sector change makes Drei re-aim the panel after the move. */}
      {fill.key > 0 && band >= 0 && <Lightformer form="rect" target={[0, 0, 0]} intensity={fill.key} color={fill.horizon}
        position={[11 * Math.sin(az) * Math.cos(alt), 11 * Math.sin(alt), -11 * Math.cos(az) * Math.cos(alt)]}
        scale={[8.5, 4, 1]} />}
      <Lightformer form="rect" intensity={0.9} color={fill.sea}
        position={[-14, 3, 0]} rotation={[0, Math.PI / 2, 0]} scale={[30, 8, 1]} />
      <Lightformer form="rect" intensity={0.55} color={fill.land}
        position={[0, -8, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[32, 32, 1]} />
    </Environment>
  );
});

function SectionPlaneMarker({ z3js, slope, visible }: { z3js: number; slope: number; visible: boolean }) {
  if (!visible) return null;
  return (
    <mesh position={[15, 115, z3js - slope * 15]} rotation={[0, Math.atan(slope), 0]}>
      <planeGeometry args={[460, 140]} />
      <meshBasicMaterial
        color="#38bdf8"
        transparent
        opacity={0.07}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

function SceneContents({
  meta,
  p1961,
  p1960,
  combinedProjects,
  osmBuildings,
  trees,
  badgeElMapRef,
  nearby, nearbyLabels,
  isMobile, photoStudy, photoStudyOpen, loadContext, onCoreMounted,
}: SceneCanvasProps) {
  const season = useAppStore((s) => s.season);
  const scope = useAppStore(s => s.activeProject);
  const selectedPlot = useAppStore(s => s.selectedPlot);
  const sunHour = useAppStore((s) => s.sunHour);
  const visibility = useAppStore(s => s.visibilityMode);
  const sectionEnabled = useAppStore((s) => s.sectionEnabled);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const sectionId = useAppStore((s) => s.sectionId);
  const flying=useDrone(s=>s.active);
  const slope = meta.sections.find(s => s.id === sectionId)?.north_per_east ?? 0;
  const photo = photoStudy?.photo, air = photoStudy?.air ?? visibility, reference = Boolean(photo);
  const solar = useMemo(() => photo
    ? photoSun(photo.taken.replace(' ','T')+photo.utcOffset,photo.station.lat,photo.station.lon,air)
    : computeSolarPosition(season,sunHour,900,air), [season,sunHour,air,photo]);
  const [fogNear, fogFar] = solarFogRange(solar.sunsetFactor, air);
  const direct = THREE.MathUtils.smoothstep(solar.direction[1], 0, 0.012) * solar.sunIntensity;
  const shadowMapSize = isMobile ? 1024 : 2048;
  const pair=useBalconySplit(s=>!flying&&!reference&&!isMobile?s.pair:null);
  const splitPlots=useMemo(()=>{
    const plots=pair&&combinedProjects.plots.filter(p=>p.plot===pair.A?.plot||p.plot===pair.B?.plot);
    return plots?.length?plots:null;
  },[combinedProjects.plots,pair]);
  const receivers = useMemo(() => {
    const plots = scope === 'both' ? combinedProjects.plots : scope === '1960' ? p1960.plots : p1961.plots;
    const focused = plots.find(p => p.plot === selectedPlot);
    return shadowReceivers(splitPlots ?? (focused ? [focused] : plots));
  }, [scope, selectedPlot, combinedProjects, p1960, p1961, splitPlots]);
  const crest = meta.terrain.carmel_crest;
  const shadow = useMemo(() => fitSunShadow(receivers, solar.direction, shadowMapSize, crest), [receivers, solar.direction, shadowMapSize, crest]);
  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  const light = useMemo(() => new THREE.DirectionalLight(), []);
  useLayoutEffect(() => {
    light.target = lightTarget;
    lightTarget.position.copy(shadow.target);
    lightTarget.updateMatrixWorld();
    light.position.copy(shadow.eye);
    Object.assign(light.shadow.camera, { left: -shadow.width/2, right: shadow.width/2,
      top: shadow.height/2, bottom: -shadow.height/2, near: shadow.near, far: shadow.far });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.bias = shadow.bias;
    light.shadow.normalBias = shadow.normalBias;
    light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    // Three allocates the shadow target lazily, but doesn't resize an existing one.
    if (light.shadow.map && light.shadow.map.width !== shadowMapSize) {
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
  }, [light, lightTarget, shadow, shadowMapSize]);
  useEffect(() => () => light.dispose(), [light]);

  const clipPlane = useMemo(() => new THREE.Plane(), []);
  useLayoutEffect(() => {
    clipPlane.setComponents(-slope, 0, -1, sectionZ).normalize();
  }, [clipPlane, slope, sectionZ]);

  const clippingPlanes = useMemo(
    () => (sectionEnabled && !reference && !flying ? [clipPlane] : []),
    [sectionEnabled, clipPlane, reference,flying]
  );

  return (
    <>
      <SolarAtmosphere solar={solar} />
      <fog attach="fog" args={[0xffffff]} color={solar.skyHorizonColor} near={fogNear} far={fogFar} />
      <PhaseEnvironment phase={solar.phase}
        sector={solar.phase === 'twilight' ? 0 : Math.round(solar.azimuthCompassDeg / 45) % 8}
        band={solar.phase === 'twilight' || solar.direction[1] <= 0 ? -1 : Math.round(solar.altitudeDeg / 15)} />

      {/* SunCalc directional sunlight with calibrated shadow frustum & crisp normalBias */}
      <hemisphereLight color={solar.skyHorizonColor} groundColor="#7a755e" intensity={solar.ambientIntensity} />
      <primitive object={lightTarget} />
      <primitive object={light} color={solar.sunColor} intensity={direct * 1.15} castShadow={direct > 0} />

      <Occluders>
        {!flying&&<><FrontageCutProbe project={combinedProjects} terrain={meta.terrain}/>
        <TerrainSunProbe meta={meta} project={combinedProjects}/></>}
        <TerrainLayer terrain={meta.terrain} clippingPlanes={clippingPlanes} solar={solar} isMobile={isMobile} reference={reference}
          loadContext={loadContext || reference} onCoreMounted={onCoreMounted}/>
        <ContextLayers
          reference={reference} photoStudyOpen={photoStudyOpen} loadContext={loadContext || reference}
          p1961={p1961} p1960={p1960} duskFactor={solar.duskFactor}
          solarAltitude={solar.altitudeDeg}
          osmBuildings={osmBuildings}
          trees={trees ?? NO_TREES}
          badges={meta.plot_badges}
          badgeElMapRef={badgeElMapRef}
          clippingPlanes={clippingPlanes}
        />
        {!reference && !flying && <SightlineAnalyzer p1961={combinedProjects} coast={meta.terrain.coastline_local_en} trees={trees} />}
        {pair && <Suspense fallback={null}><BalconySplitRenderPass plots={combinedProjects.plots} coast={meta.terrain.coastline_local_en} trees={trees}/></Suspense>}
        <CameraRig meta={meta} p1961={combinedProjects} paused={reference} piloting={flying} isMobile={isMobile} />
        {flying&&<DroneBoundary><Suspense fallback={null}><DroneFlight meta={meta} project={combinedProjects}
          trees={trees} isMobile={isMobile}/></Suspense></DroneBoundary>}
        {photoStudy && <Suspense fallback={null}><PhotoRenderPass photo={photoStudy.photo} terrain={meta.terrain} frame={photoStudy.frame} onReady={photoStudy.onReady}/></Suspense>}
        {!reference && !flying && nearby && <NearbyProjector directory={nearby} labelRefs={nearbyLabels} plotBadgeRefs={badgeElMapRef}
          isMobile={isMobile} terrain={meta.terrain}/>}
      </Occluders>

      <SectionPlaneMarker z3js={sectionZ} slope={slope} visible={sectionEnabled && !reference && !flying} />
    </>
  );
}

export function SceneCanvas(props: SceneCanvasProps) {
  const lang = useAppStore((s) => s.lang);
  const limited = useConstrainedConnection();
  const labelCanvas = useCallback((canvas:HTMLCanvasElement | null) => {
    canvas?.setAttribute('role','img');
    canvas?.setAttribute('aria-describedby','modeled-floor-tooltip');
    canvas?.setAttribute('aria-label',lang === 'he' ? 'מודל תלת־ממדי של איילת הכרמל. מקש H מציג קיצורי מקלדת.' : 'Interactive 3D view of Ayelet HaCarmel. Press H for keyboard shortcuts.');
  },[lang]);
  const [contextLost, setContextLost] = useState(false);
  if (contextLost) {
    return (
      <RendererUnavailable retry={()=>setContextLost(false)}/>
    );
  }
  return (
    <FloorPointerSurface><Canvas
      ref={labelCanvas}
      shadows
      dpr={props.isMobile ? [1, limited ? 1.25 : 1.5] : [1, 2]}
      camera={{ fov: 46, near: 0.6, far: 25000, position: [-340, 185, 145] }}
      gl={{
        antialias: true,
        localClippingEnabled: true,
        powerPreference: props.isMobile ? 'default' : 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
      }}
      onCreated={({ gl }) => {
        const canvas = gl.domElement;
        canvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          setContextLost(true);
        });
      }}
      className="w-full h-full block touch-none"
    >
      <SceneContents {...props} />
    </Canvas></FloorPointerSurface>
  );
}
