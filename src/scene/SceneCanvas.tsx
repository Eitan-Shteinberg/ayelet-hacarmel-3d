import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  TreeTuple,
} from '../types';
import { useAppStore } from '../store/useAppStore';
import { computeSolarPosition } from '../lib/solar';
import { TerrainLayer } from './TerrainLayer';
import { Project1961Buildings } from './Project1961Buildings';
import { ContextLayers } from './ContextLayers';
import { CameraRig } from './CameraRig';
import { SightlineAnalyzer } from './SightlineAnalyzer';
import { t } from '../i18n/translations';

interface SceneCanvasProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
  osmBuildings: OsmBuildingInstance[];
  trees: TreeTuple[];
  isMobile: boolean;
}

function SkyGradientDome({ topColor, horizonColor }: { topColor: string; horizonColor: string }) {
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

function SectionPlaneMarker({ z3js, visible }: { z3js: number; visible: boolean }) {
  if (!visible) return null;
  return (
    <mesh position={[15, 115, z3js + 0.15]}>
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

export function SceneCanvas({ meta, p1961, osmBuildings, trees, isMobile }: SceneCanvasProps) {
  const season = useAppStore((s) => s.season);
  const sunHour = useAppStore((s) => s.sunHour);
  const sectionEnabled = useAppStore((s) => s.sectionEnabled);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const lang = useAppStore((s) => s.lang);
  const [contextLost, setContextLost] = useState(false);

  const solar = useMemo(() => computeSolarPosition(season, sunHour, 900), [season, sunHour]);

  // WebGL clipping plane: slices everything SOUTH of sectionZ (Z > sectionZ) so camera from south sees clean cut!
  const clipPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, -1), sectionZ), []);
  useEffect(() => {
    clipPlane.constant = sectionZ;
  }, [clipPlane, sectionZ]);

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

  const shadowMapSize = isMobile ? 1024 : 2048;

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
        toneMappingExposure: 1.04,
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
      <SkyGradientDome topColor={solar.skyTopColor} horizonColor={solar.skyHorizonColor} />
      <fog attach="fog" args={[solar.skyHorizonColor, 1800, 9200]} />

      {/* SunCalc directional sunlight with calibrated shadow frustum covering Ayelet HaCarmel */}
      <hemisphereLight
        args={[solar.skyHorizonColor, '#6e765c', solar.ambientIntensity]}
      />
      <directionalLight
        position={solar.position}
        color={solar.sunColor}
        intensity={solar.sunIntensity}
        castShadow
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-camera-left={-360}
        shadow-camera-right={360}
        shadow-camera-top={480}
        shadow-camera-bottom={-480}
        shadow-camera-near={100}
        shadow-camera-far={2200}
        shadow-bias={-0.0004}
      />

      <Project1961Buildings data={p1961} clippingPlanes={clippingPlanes} />
      <TerrainLayer clippingPlanes={clippingPlanes} />
      <ContextLayers
        osmBuildings={osmBuildings}
        trees={trees}
        badges={meta.plot_badges}
        clippingPlanes={clippingPlanes}
      />
      <SightlineAnalyzer p1961={p1961} osmCount={osmBuildings.length} />

      <SectionPlaneMarker z3js={sectionZ} visible={sectionEnabled} />
      <CameraRig meta={meta} p1961={p1961} />
    </Canvas>
  );
}
