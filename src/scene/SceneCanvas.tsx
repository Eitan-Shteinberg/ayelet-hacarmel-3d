import { useEffect, useLayoutEffect, useMemo, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer, Sky } from '@react-three/drei';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  TreeTuple,
} from '../types';
import { useAppStore } from '../store/useAppStore';
import { computeSolarPosition } from '../lib/solar';
import { fitSunShadow, shadowReceivers } from '../lib/shadow';
import { TerrainLayer } from './TerrainLayer';
import { Project1961Buildings } from './Project1961Buildings';
import { ContextLayers } from './ContextLayers';
import { CameraRig } from './CameraRig';
import { SightlineAnalyzer } from './SightlineAnalyzer';
import { Occluders } from './Occluders';
import { t } from '../i18n/translations';

interface SceneCanvasProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
  p1960: Project1961Data;
  combinedProjects: Project1961Data;
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[];
  badgeElMapRef: MutableRefObject<Map<string, HTMLDivElement>>;
  isMobile: boolean;
}

function NightSkyDome({ topColor, horizonColor }: { topColor: string; horizonColor: string }) {
  const mat = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(topColor) },
        uHorizon: { value: new THREE.Color(horizonColor) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = pow(clamp(h * 1.6, 0.0, 1.0), 0.55);
          gl_FragColor = vec4(mix(uHorizon, uTop, t), 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => {
    mat.uniforms.uTop.value.set(topColor);
    mat.uniforms.uHorizon.value.set(horizonColor);
  }, [mat, topColor, horizonColor]);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh material={mat} scale={[16000, 16000, 16000]}>
      <sphereGeometry args={[1, 24, 16]} />
    </mesh>
  );
}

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

export function SceneCanvas({
  meta,
  p1961,
  p1960,
  combinedProjects,
  osmBuildings,
  trees,
  badgeElMapRef,
  isMobile,
}: SceneCanvasProps) {
  const season = useAppStore((s) => s.season);
  const scope = useAppStore(s => s.activeProject);
  const selectedPlot = useAppStore(s => s.selectedPlot);
  const sunHour = useAppStore((s) => s.sunHour);
  const sectionEnabled = useAppStore((s) => s.sectionEnabled);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const sectionId = useAppStore((s) => s.sectionId);
  const slope = meta.sections.find(s => s.id === sectionId)?.north_per_east ?? 0;
  const lang = useAppStore((s) => s.lang);
  const [contextLost, setContextLost] = useState(false);

  const solar = useMemo(() => computeSolarPosition(season, sunHour, 900), [season, sunHour]);
  const shadowMapSize = isMobile ? 1024 : 2048;
  const receivers = useMemo(() => {
    const plots = scope === 'both' ? combinedProjects.plots : scope === '1960' ? p1960.plots : p1961.plots;
    const focused = plots.find(p => p.plot === selectedPlot);
    return shadowReceivers(focused ? [focused] : plots);
  }, [scope, selectedPlot, combinedProjects, p1960, p1961]);
  const shadow = useMemo(() => fitSunShadow(receivers, solar.direction, shadowMapSize), [receivers, solar.direction, shadowMapSize]);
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
    () => (sectionEnabled ? [clipPlane] : []),
    [sectionEnabled, clipPlane]
  );

  if (contextLost) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-950 text-slate-200 p-6 text-center gap-4">
        <p className="text-sm max-w-xs">{t(lang, 'webglLost')}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold"
        >
          {t(lang, 'reloadBtn')}
        </button>
      </div>
    );
  }

  return (
    <Canvas
      shadows
      dpr={isMobile ? [1, 1.5] : [1, 2]}
      camera={{ fov: 46, near: 0.6, far: 25000, position: [-340, 185, 145] }}
      gl={{
        antialias: true,
        localClippingEnabled: true,
        powerPreference: isMobile ? 'default' : 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.02,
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
      {/* Physical Rayleigh/Mie Atmospheric Sky synced live to Tirat Carmel solar vector */}
      {solar.isDaylight ? (
        <Sky
          distance={20000}
          sunPosition={solar.position}
          turbidity={4.2}
          rayleigh={1.15}
          mieCoefficient={0.0045}
          mieDirectionalG={0.82}
        />
      ) : (
        <NightSkyDome topColor={solar.skyTopColor} horizonColor={solar.skyHorizonColor} />
      )}
      <fog attach="fog" args={[solar.skyHorizonColor, 2000, 10500]} />

      {/* Procedural Sky + Mediterranean Ground Bounce IBL for realistic window, glass rail & aluminum reflections */}
      <Environment resolution={128} frames={1} environmentIntensity={solar.isDaylight ? 0.55 : 0.18}>
        <Lightformer
          form="ring"
          intensity={1.6}
          color={solar.skyTopColor}
          position={[0, 12, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={24}
        />
        <Lightformer
          form="circle"
          intensity={3.5}
          color={solar.sunColor}
          position={[solar.direction[0] * 14, Math.max(2, solar.direction[1] * 14), solar.direction[2] * 14]}
          scale={5}
        />
        <Lightformer
          form="rect"
          intensity={0.9}
          color="#b9d6ee"
          position={[-14, 3, 0]}
          rotation={[0, Math.PI / 2, 0]}
          scale={[30, 8, 1]}
        />
        <Lightformer
          form="rect"
          intensity={0.55}
          color="#a3987e"
          position={[0, -8, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[32, 32, 1]}
        />
      </Environment>

      {/* SunCalc directional sunlight with calibrated shadow frustum & crisp normalBias */}
      <hemisphereLight
        args={[solar.skyHorizonColor, '#7a755e', solar.ambientIntensity]}
      />
      <primitive object={lightTarget} />
      <primitive object={light} color={solar.sunColor} intensity={solar.sunIntensity * 1.15} castShadow={solar.isDaylight} />

      <Occluders>
        <Project1961Buildings data={p1961} variant="1961" clippingPlanes={clippingPlanes} />
        <Project1961Buildings data={p1960} variant="1960" clippingPlanes={clippingPlanes} />
        <TerrainLayer
          terrain={meta.terrain}
          clippingPlanes={clippingPlanes}
          sunDirection={solar.direction}
          sunColor={solar.sunColor}
          skyHorizonColor={solar.skyHorizonColor}
        />
        <ContextLayers
          solarAltitude={solar.altitudeDeg}
          osmBuildings={osmBuildings}
          trees={trees}
          badges={meta.plot_badges}
          badgeElMapRef={badgeElMapRef}
          clippingPlanes={clippingPlanes}
        />
        <SightlineAnalyzer p1961={combinedProjects} coast={meta.terrain.coastline_local_en} />
      </Occluders>

      <SectionPlaneMarker z3js={sectionZ} slope={slope} visible={sectionEnabled} />
      <CameraRig meta={meta} p1961={combinedProjects} />
    </Canvas>
  );
}
