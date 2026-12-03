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

const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const MOVE = new THREE.Vector3();
const OFFSET = new THREE.Vector3();

export function CameraRig({ meta, p1961 }: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const cameraSeq = useAppStore((s) => s.cameraSeq);
  const cameraAction = useAppStore((s) => s.cameraAction);
  const focusPoint = useAppStore((s) => s.focusPoint);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const setCompassDeg = useAppStore((s) => s.setCompassDeg);

  const desiredPos = useRef(new THREE.Vector3(-340, 185, 145));
  const desiredTarget = useRef(new THREE.Vector3(15, 98, 75));
  const animating = useRef(false);
  const initialized = useRef(false);
  const keysDown = useRef<Set<string>>(new Set());
  const lastCompassRef = useRef<number>(0);
  const [isAnimating, setIsAnimating] = useState(false);

  const applyCameraTarget = (
    pos: [number, number, number],
    target: [number, number, number],
    immediate: boolean
  ) => {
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

  // Preset & Balcony POV transitions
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
        const plotObj = p1961.plots.find((p) => p.plot === apt.plot);
        const angRad = ((plotObj?.ew_angle_deg ?? 0) * Math.PI) / 180;
        const [bx, by, bz] = cameraPreset === 'balcony_west' ? apt.balcony_world_3js : apt.east_world_3js;
        const sign = cameraPreset === 'balcony_west' ? -1 : 1;
        // True rotated outward normal in Three.js (u+ = East -> [cos a, 0, -sin a])
        const nx = sign * Math.cos(angRad);
        const nz = -sign * Math.sin(angRad);
        const railClearOffset =
          cameraPreset === 'balcony_west' ? Math.max(1.85, apt.terrace_depth_m * 0.5 + 0.35) : 1.4;
        const camPos: [number, number, number] = [bx + nx * railClearOffset, by + 0.15, bz + nz * railClearOffset];
        const lookAt: [number, number, number] = [
          camPos[0] + nx * 0.45,
          camPos[1] + (cameraPreset === 'balcony_west' ? -0.04 : 0.06),
          camPos[2] + nz * 0.45,
        ];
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

  // Smoothly focus newly selected plot when browsing in 3D/overview modes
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
        applyCameraTarget([px - 125, py + 62, pz + 68], [px, py + 9, pz], false);
      }
    }
    prevPlotRef.current = selectedPlot;
  }, [selectedPlot, cameraPreset, p1961]);

  // Double-click anywhere on terrain -> smoothly glide & zoom onto that exact spot!
  useEffect(() => {
    if (!focusPoint || cameraPreset.startsWith('balcony')) return;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const [fx, fy, fz] = focusPoint.pos;
    OFFSET.copy(camera.position).sub(ctrl.target);
    const dist = Math.min(Math.max(OFFSET.length() * 0.62, 75), 240);
    OFFSET.normalize().multiplyScalar(dist);
    applyCameraTarget([fx + OFFSET.x, Math.max(fy + 25, fy + OFFSET.y), fz + OFFSET.z], [fx, fy + 4, fz], false);
  }, [focusPoint, camera, cameraPreset]);

  // HUD Compass / Zoom +/- / Reset actions
  useEffect(() => {
    if (!cameraAction) return;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const isBalcony = cameraPreset.startsWith('balcony');

    if (cameraAction.type === 'zoomIn' || cameraAction.type === 'zoomOut') {
      if (isBalcony) return;
      OFFSET.copy(camera.position).sub(ctrl.target);
      const factor = cameraAction.type === 'zoomIn' ? 0.72 : 1.38;
      const nextLen = THREE.MathUtils.clamp(OFFSET.length() * factor, 24, 1500);
      OFFSET.setLength(nextLen);
      applyCameraTarget(
        [ctrl.target.x + OFFSET.x, Math.max(60, ctrl.target.y + OFFSET.y), ctrl.target.z + OFFSET.z],
        [ctrl.target.x, ctrl.target.y, ctrl.target.z],
        false
      );
    } else if (cameraAction.type === 'alignNorth') {
      if (isBalcony) return;
      OFFSET.copy(camera.position).sub(ctrl.target);
      const horizDist = Math.max(20, Math.hypot(OFFSET.x, OFFSET.z));
      // Align camera due south (+Z) looking straight North (-Z)
      applyCameraTarget(
        [ctrl.target.x, camera.position.y, ctrl.target.z + horizDist],
        [ctrl.target.x, ctrl.target.y, ctrl.target.z],
        false
      );
    }
  }, [cameraAction, camera, cameraPreset]);

  // Responsive Keyboard Controls (uses e.code so WASD/QE work even when typing in Hebrew layout!)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const stepFloor = (delta: 1 | -1) => {
      const state = useAppStore.getState();
      if (!state.selectedPlot) return;
      const plot = p1961.plots.find((p) => p.plot === state.selectedPlot);
      if (!plot) return;
      const curApt = plot.apartments.find((a) => a.id === state.selectedAptId) ?? plot.apartments[0];
      if (!curApt) return;
      const stack = plot.apartments
        .filter((a) => a.building === curApt.building && a.wing === curApt.wing)
        .sort((a, b) => a.floor - b.floor);
      const idx = stack.findIndex((a) => a.id === curApt.id);
      const next = stack[idx + delta];
      if (next) {
        state.selectApt(next.id, state.cameraPreset.startsWith('balcony'));
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const code = e.code;
      if (code === 'Escape') {
        const s = useAppStore.getState();
        if (s.provenanceOpen) s.setProvenanceOpen(false);
        else if (s.chooserOpen) s.setChooserOpen(false);
        else if (s.helpOpen) s.setHelpOpen(false);
        else if (s.toolsOpen) s.setToolsOpen(false);
        else if (s.cameraPreset.startsWith('balcony')) s.setCameraPreset('west_uphill');
        else if (s.selectedPlot) s.selectPlot(null);
        return;
      }
      if (code === 'Home' || code === 'Digit0') {
        e.preventDefault();
        useAppStore.getState().triggerCameraAction('resetView');
        return;
      }
      if (code === 'BracketRight' || code === 'PageUp') {
        e.preventDefault();
        stepFloor(1);
        return;
      }
      if (code === 'BracketLeft' || code === 'PageDown') {
        e.preventDefault();
        stepFloor(-1);
        return;
      }

      if (
        [
          'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
          'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
          'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract',
          'ShiftLeft', 'ShiftRight',
        ].includes(code)
      ) {
        if (code.startsWith('Arrow')) e.preventDefault();
        keysDown.current.add(code);
        animating.current = false;
        setIsAnimating(false);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysDown.current.delete(e.code);
    };
    const onBlur = () => keysDown.current.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [p1961]);

  // Cancel scripted camera flyover as soon as user drags/scrolls manually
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
    const dt = Math.min(delta, 0.05);
    const isBalcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';

    // 1) Smooth preset flight
    if (animating.current) {
      const alpha = 1 - Math.exp(-dt * 7.5);
      camera.position.lerp(desiredPos.current, alpha);
      ctrl.target.lerp(desiredTarget.current, alpha);
      if (
        camera.position.distanceTo(desiredPos.current) < 0.35 &&
        ctrl.target.distanceTo(desiredTarget.current) < 0.35
      ) {
        camera.position.copy(desiredPos.current);
        ctrl.target.copy(desiredTarget.current);
        animating.current = false;
        setIsAnimating(false);
      }
    }

    // 2) Continuous silky keyboard movement (WASD / Arrows / Q-E rotate / +- zoom)
    const keys = keysDown.current;
    if (keys.size > 0) {
      const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 1.0;

      // Q / E rotates yaw cleanly in BOTH normal orbit AND Balcony POV!
      const rotDir = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
      if (rotDir !== 0) {
        const yawAngle = rotDir * 1.15 * fast * dt;
        if (isBalcony) {
          // Turn gaze around eye position on balcony
          OFFSET.copy(ctrl.target).sub(camera.position).applyAxisAngle(UP, yawAngle);
          ctrl.target.copy(camera.position).add(OFFSET);
        } else {
          // Orbit smoothly around focus target
          OFFSET.copy(camera.position).sub(ctrl.target).applyAxisAngle(UP, yawAngle);
          camera.position.copy(ctrl.target).add(OFFSET);
        }
      }

      if (!isBalcony) {
        // Horizontal ground-plane glide along current camera facing direction!
        camera.getWorldDirection(FORWARD);
        FORWARD.y = 0;
        if (FORWARD.lengthSq() > 1e-5) FORWARD.normalize();
        else FORWARD.set(0, 0, -1);
        RIGHT.crossVectors(FORWARD, UP).normalize();

        const fwdInput = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
        const sideInput = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

        if (fwdInput !== 0 || sideInput !== 0) {
          const dist = Math.max(35, camera.position.distanceTo(ctrl.target));
          const speed = Math.min(340, Math.max(32, dist * 0.55)) * fast * dt;
          MOVE.set(0, 0, 0)
            .addScaledVector(FORWARD, fwdInput)
            .addScaledVector(RIGHT, sideInput);
          if (MOVE.lengthSq() > 0) {
            MOVE.normalize().multiplyScalar(speed);
            camera.position.add(MOVE);
            ctrl.target.add(MOVE);
          }
        }

        // Smooth keyboard zoom (+ / -)
        const zoomInput =
          (keys.has('Equal') || keys.has('NumpadAdd') ? -1 : 0) +
          (keys.has('Minus') || keys.has('NumpadSubtract') ? 1 : 0);
        if (zoomInput !== 0) {
          OFFSET.copy(camera.position).sub(ctrl.target);
          const nextLen = THREE.MathUtils.clamp(OFFSET.length() * (1 + zoomInput * 1.15 * fast * dt), 22, 1600);
          OFFSET.setLength(nextLen);
          camera.position.copy(ctrl.target).add(OFFSET);
        }
      }
    }

    // 3) Ground clearance guard (prevents ever clipping below coastal/site elevation)
    if (!isBalcony && camera.position.y < 48) {
      camera.position.y = 48;
    }

    ctrl.update();

    // 4) Update live North compass heading (throttled to >1.5° change -> zero needless React renders)
    camera.getWorldDirection(FORWARD);
    const heading = ((Math.atan2(FORWARD.x, -FORWARD.z) * 180) / Math.PI + 360) % 360;
    if (Math.abs(heading - lastCompassRef.current) > 1.5) {
      lastCompassRef.current = heading;
      setCompassDeg(Math.round(heading));
    }
  });

  const isBalcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      target={[15, 98, 75]}
      enableDamping
      dampingFactor={0.09}
      screenSpacePanning={false}
      zoomToCursor={!isBalcony}
      enablePan={!isBalcony}
      enableZoom={!isBalcony}
      rotateSpeed={isBalcony ? -0.36 : 0.65}
      zoomSpeed={0.85}
      panSpeed={0.95}
      minDistance={isBalcony && !isAnimating ? 0.2 : 20}
      maxDistance={isBalcony && !isAnimating ? 0.65 : 1650}
      maxPolarAngle={isBalcony ? Math.PI * 0.72 : Math.PI * 0.485}
      minPolarAngle={isBalcony ? Math.PI * 0.28 : 0.08}
      touches={{
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }}
    />
  );
}
