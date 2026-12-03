import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';

interface SightlineAnalyzerProps {
  p1961: Project1961Data;
  osmCount: number;
}

interface RayVisual {
  points: [number, number, number][];
  clear: boolean;
}

export function SightlineAnalyzer({ p1961, osmCount }: SightlineAnalyzerProps) {
  const { scene, camera } = useThree();
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const layers = useAppStore((s) => s.layers);
  const terrainMode = useAppStore((s) => s.terrainMode);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setSightline = useAppStore((s) => s.setSightline);

  const [rays, setRays] = useState<RayVisual[]>([]);

  const { selectedApt, selectedPlotAngleRad } = useMemo(() => {
    if (!selectedAptId) return { selectedApt: null, selectedPlotAngleRad: 0 };
    for (const p of p1961.plots) {
      const a = p.apartments.find((x) => x.id === selectedAptId);
      if (a) return { selectedApt: a, selectedPlotAngleRad: (p.ew_angle_deg * Math.PI) / 180 };
    }
    return { selectedApt: null, selectedPlotAngleRad: 0 };
  }, [p1961, selectedAptId]);

  useEffect(() => {
    if (!selectedApt) {
      setRays([]);
      setSightline(null);
      return;
    }

    const runRaycast = () => {
      const origin = new THREE.Vector3(...selectedApt.balcony_world_3js);
      // Step outward along the rotated building west normal so angled plots (e.g. Plot 33 at -7.1deg) clear their own glass rail cleanly
      const stepOut = Math.max(1.8, selectedApt.terrace_depth_m * 0.55 + 0.3);
      origin.x -= Math.cos(selectedPlotAngleRad) * stepOut;
      origin.z += Math.sin(selectedPlotAngleRad) * stepOut;

      // Collect opaque structural + terrain occluders (skipping sea, sky dome, trees, and transparent glass rails)
      const occluders: THREE.Object3D[] = [];
      scene.traverse((obj) => {
        if (!obj.visible) return;
        if ((obj as THREE.Mesh).isMesh || (obj as THREE.InstancedMesh).isInstancedMesh) {
          const n = obj.name || '';
          const pName = obj.parent?.name || '';
          const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
          if (
            n === 'mediterranean-sea' ||
            n.startsWith('apt-' + selectedApt.id) ||
            n === 'sightline-ray' ||
            pName === 'sightline-rays' ||
            pName === 'carmel-trees' ||
            obj.type === 'Line2' ||
            obj.type === 'LineSegments2' ||
            obj.scale.x > 5000 ||
            (mat && mat.transparent && mat.opacity < 0.6)
          ) {
            return;
          }
          occluders.push(obj);
        }
      });

      const raycaster = new THREE.Raycaster();
      raycaster.camera = camera;
      // 7 azimuth fan rays toward Mediterranean coastline (~245 deg WSW to 295 deg WNW)
      const azimuthOffsetDegs = [-24, -16, -8, 0, 8, 16, 24];
      const seaDist = 3050; // Distance west from Ayelet HaCarmel to shoreline (~3.05 km)
      const rayVisuals: RayVisual[] = [];
      let clearCount = 0;
      let nearestDist: number | null = null;
      let blockerName: string | null = null;

      for (const deg of azimuthOffsetDegs) {
        const rad = (deg * Math.PI) / 180;
        // Target on sea horizon (Y = 0.5m)
        const target = new THREE.Vector3(
          origin.x - Math.cos(rad) * seaDist,
          0.5,
          origin.z + Math.sin(rad) * seaDist
        );
        const dir = target.clone().sub(origin).normalize();
        raycaster.set(origin, dir);
        raycaster.near = 2.0;
        raycaster.far = seaDist - 120;

        const hits = raycaster.intersectObjects(occluders, false);
        if (hits.length === 0) {
          clearCount++;
          const visEnd = origin.clone().addScaledVector(dir, 360);
          rayVisuals.push({
            points: [
              [origin.x, origin.y, origin.z],
              [visEnd.x, visEnd.y, visEnd.z],
            ],
            clear: true,
          });
        } else {
          const first = hits[0];
          if (nearestDist === null || first.distance < nearestDist) {
            nearestDist = Math.round(first.distance);
            blockerName = first.object.name || 'terrain/structure';
          }
          rayVisuals.push({
            points: [
              [origin.x, origin.y, origin.z],
              [first.point.x, first.point.y, first.point.z],
            ],
            clear: false,
          });
        }
      }

      const verdict =
        clearCount >= 5 ? 'clear' : clearCount >= 2 ? 'partial' : 'blocked';

      setRays(rayVisuals);
      setSightline({
        aptId: selectedApt.id,
        verdict,
        clearRays: clearCount,
        totalRays: azimuthOffsetDegs.length,
        nearestBlockerDistM: nearestDist,
        blockerSummary: blockerName,
        seaHorizonDistanceKm: 3.0,
      });
    };

    // Run quickly for instant feedback, then refresh once GLB terrain/context finishes mounting
    const t1 = window.setTimeout(runRaycast, 250);
    const t2 = window.setTimeout(runRaycast, 1800);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [selectedApt, selectedPlotAngleRad, layers, terrainMode, osmCount, scene, camera, setSightline]);

  // Draw subtle sightline rays when inspecting an apartment (hidden inside balcony POV so view is unobstructed)
  if (rays.length === 0 || cameraPreset.startsWith('balcony') || toolsOpen) {
    return null;
  }

  return (
    <group name="sightline-rays">
      {rays.map((r, i) => (
        <Line
          key={i}
          points={r.points}
          color={r.clear ? '#38bdf8' : '#f59e0b'}
          lineWidth={1.6}
          transparent
          opacity={r.clear ? 0.65 : 0.5}
          dashed={!r.clear}
          dashSize={5}
          gapSize={3}
        />
      ))}
    </group>
  );
}
