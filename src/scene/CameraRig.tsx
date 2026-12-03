import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Project1961Data, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';

interface CameraRigProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
}

export function CameraRig({ meta, p1961 }: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const cameraSeq = useAppStore((s) => s.cameraSeq);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sectionZ = useAppStore((s) => s.sectionZ);

  const desiredPos = useRef(new THREE.Vector3(-340, 185, 145));
  const desiredTarget = useRef(new THREE.Vector3(15, 98, 75));
  const animating = useRef(false);
  const initialized = useRef(false);
  const [isAnimating, setIsAnimating] = useState(false);

  const applyCameraTarget = (pos: [number, number, number], target: [number, number, number], immediate: boolean) => {
    desiredPos.current.set(...pos);
    desiredTarget.current.set(...target);
    const ctrl = controlsRef.current;
    if (immediate && ctrl) {
      camera.position.copy(desiredPos.current);
      ctrl.target.copy(desiredTarget.current);
      ctrl.update();
      animating.current = false;
      setIsAnimating(false);
    } else {
      animating.current = true;
      setIsAnimating(true);
    }
  };

  useEffect(() => {
    const findApt = () => {
      if (!selectedAptId) return null;
      for (const p of p1961.plots) {
        const hit = p.apartments.find((a) => a.id === selectedAptId);
        if (hit) return hit;
      }
      return null;
    };

    const findPlot = () => p1961.plots.find((p) => p.plot === selectedPlot) ?? p1961.plots[3];
    const snapNow = !initialized.current;
    initialized.current = true;

    if (cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
      const apt = findApt() ?? findPlot().apartments[findPlot().apartments.length - 1];
      if (apt) {
        const [bx, by, bz] = cameraPreset === 'balcony_west' ? apt.balcony_world_3js : apt.east_world_3js;
        const dirX = cameraPreset === 'balcony_west' ? -1 : 1;
        // Stand on the terrace edge looking out toward the Mediterranean horizon (-X) or Mt. Carmel (+X)
        const camPos: [number, number, number] = [bx + dirX * 1.4, by, bz];
        const lookAt: [number, number, number] = [
          bx + dirX * 16,
          by + (cameraPreset === 'balcony_west' ? -1.4 : 2.2),
          bz,
        ];
        // Snap cleanly into balcony POV so OrbitControls min/maxDistance never fights mid-flight
        applyCameraTarget(camPos, lookAt, true);
        return;
      }
    }

    if (cameraPreset === 'section') {
      applyCameraTarget([10, 142, sectionZ + 255], [10, 102, sectionZ], snapNow);
      return;
    }

    const presetCfg = meta.camera_presets[cameraPreset] ?? meta.camera_presets.west_uphill;
    if (presetCfg) {
      applyCameraTarget(presetCfg.pos, presetCfg.target, snapNow);
    }
  }, [cameraPreset, cameraSeq, selectedAptId, selectedPlot, sectionZ, meta, p1961]);

  // Gently pan toward newly selected plot when browsing in overview/oblique modes
  const prevPlotRef = useRef<string | null>(selectedPlot);
  useEffect(() => {
    if (
      selectedPlot &&
      selectedPlot !== prevPlotRef.current &&
      !cameraPreset.startsWith('balcony') &&
      cameraPreset !== 'section'
    ) {
      const plot = p1961.plots.find((p) => p.plot === selectedPlot);
      if (plot) {
        const [px, py, pz] = plot.centroid_3js;
        applyCameraTarget([px - 150, py + 72, pz + 75], [px, py + 8, pz], false);
      }
    }
    prevPlotRef.current = selectedPlot;
  }, [selectedPlot, cameraPreset, p1961]);

  // Stop auto-animation as soon as the user drags or pinches
  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const onStart = () => {
      animating.current = false;
      setIsAnimating(false);
    };
    ctrl.addEventListener('start', onStart);
    return () => {
      ctrl.removeEventListener('start', onStart);
    };
  }, []);

  useFrame((_, delta) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    if (animating.current) {
      const alpha = 1 - Math.exp(-Math.min(delta, 0.05) * 7.5);
      camera.position.lerp(desiredPos.current, alpha);
      ctrl.target.lerp(desiredTarget.current, alpha);
      if (
        camera.position.distanceTo(desiredPos.current) < 0.4 &&
        ctrl.target.distanceTo(desiredTarget.current) < 0.4
      ) {
        camera.position.copy(desiredPos.current);
        ctrl.target.copy(desiredTarget.current);
        animating.current = false;
        setIsAnimating(false);
      }
    }
    ctrl.update();
  });

  const isBalcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      target={[15, 98, 75]}
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={isBalcony ? 0.45 : 0.72}
      zoomSpeed={0.9}
      panSpeed={0.85}
      minDistance={isBalcony && !isAnimating ? 2 : 20}
      maxDistance={isBalcony && !isAnimating ? 45 : 1600}
      maxPolarAngle={isBalcony ? Math.PI * 0.65 : Math.PI * 0.485}
      minPolarAngle={isBalcony ? Math.PI * 0.25 : 0.08}
      touches={{
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }}
    />
  );
}
