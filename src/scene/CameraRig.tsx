import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Project1961Data, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { adjacentBalconySlot } from '../lib/balcony';
import { ALTITUDE_HOLD_MS, ALTITUDE_SPEED_MPS, ALTITUDE_STEP_M, constrainFreeCamera, TerrainElevationIndex } from '../lib/terrainCollision';
import { useOccluderRoots } from './Occluders';

interface CameraRigProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
}

const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const MOVE = new THREE.Vector3();
const OFFSET = new THREE.Vector3();
const SAFE_POS = new THREE.Vector3();
const SAFE_TARGET = new THREE.Vector3();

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
  const terrainMode = useAppStore(s => s.terrainMode);
  const roots = useOccluderRoots();
  const terrain = useMemo(() => new TerrainElevationIndex(meta.terrain, terrainMode, roots), [meta.terrain, terrainMode, roots]);
  const wasTerrainReady = useRef(terrain.ready);
  // Enclose even the corners of the near plane on an ultrawide display.
  const nearRadius = camera instanceof THREE.PerspectiveCamera
    ? camera.near * Math.hypot(1, Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()/2)) * Math.hypot(1, camera.aspect)) : 1.6;

  const desiredPos = useRef(new THREE.Vector3(-340, 185, 145));
  const desiredTarget = useRef(new THREE.Vector3(15, 98, 75));
  const animating = useRef(false);
  const stepRemaining = useRef(0);
  const lastActionSeq = useRef(0);
  const lastFocusSeq = useRef(0);
  const initialized = useRef(false);
  const keysDown = useRef<Set<string>>(new Set());
  const altitudePressedAt = useRef({ KeyR: 0, KeyF: 0 });
  const lastCompassRef = useRef<number>(0);

  const applyCameraTarget = (
    pos: [number, number, number],
    target: [number, number, number],
    immediate: boolean
  ) => {
    desiredPos.current.set(...pos);
    desiredTarget.current.set(...target);
    stepRemaining.current = 0;
    const ctrl = controlsRef.current;
    if (immediate && ctrl) {
      camera.position.copy(desiredPos.current);
      ctrl.target.copy(desiredTarget.current);
      ctrl.update();
      const free = !cameraPreset.startsWith('balcony');
      if (free) {
        constrainFreeCamera(terrain, camera.position, ctrl.target, 0, cameraPreset === 'section', nearRadius);
        camera.lookAt(ctrl.target);
      }
      // Retain the requested destination until the real surface replaces the loading ceiling.
      animating.current = free && !terrain.ready;
    } else {
      animating.current = true;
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
        const camPos = apt.balcony_world_3js;
        const sign = cameraPreset === 'balcony_west' ? -1 : 1;
        // True rotated outward normal in Three.js (u+ = East -> [cos a, 0, -sin a])
        const nx = sign * Math.cos(angRad);
        const nz = -sign * Math.sin(angRad);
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
    if (!focusPoint || focusPoint.seq === lastFocusSeq.current) return;
    lastFocusSeq.current = focusPoint.seq;
    if (cameraPreset.startsWith('balcony')) return;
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
    if (!cameraAction || cameraAction.seq === lastActionSeq.current) return;
    lastActionSeq.current = cameraAction.seq;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const isBalcony = cameraPreset.startsWith('balcony');

    if (isBalcony) return;
    if (cameraAction.type === 'altitudeUp' || cameraAction.type === 'altitudeDown') {
      animating.current = false;
      stepRemaining.current += cameraAction.type === 'altitudeUp' ? ALTITUDE_STEP_M : -ALTITUDE_STEP_M;
    } else if (cameraAction.type === 'zoomIn' || cameraAction.type === 'zoomOut') {
      OFFSET.copy(camera.position).sub(ctrl.target);
      const factor = cameraAction.type === 'zoomIn' ? 0.72 : 1.38;
      const nextLen = THREE.MathUtils.clamp(OFFSET.length() * factor, 24, 1500);
      OFFSET.setLength(nextLen);
      applyCameraTarget(
        [ctrl.target.x + OFFSET.x, ctrl.target.y + OFFSET.y, ctrl.target.z + OFFSET.z],
        [ctrl.target.x, ctrl.target.y, ctrl.target.z],
        false
      );
    } else if (cameraAction.type === 'alignNorth') {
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
      const next = adjacentBalconySlot(plot.apartments, curApt, delta);
      if (next) {
        state.selectApt(next.id, false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const code = e.code;
      if (code === 'KeyR' || code === 'KeyF') {
        const s = useAppStore.getState();
        if (s.cameraPreset.startsWith('balcony') || s.chooserOpen || s.provenanceOpen ||
            (e.target instanceof Element && e.target.closest('[role="dialog"],dialog,[role="textbox"]'))) return;
        e.preventDefault();
        if (e.repeat || keysDown.current.has(code)) return;
        altitudePressedAt.current[code] = performance.now();
        keysDown.current.add(code);
        animating.current = false;
        stepRemaining.current = 0;
        return;
      }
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
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      if (!keysDown.current.delete(code)) return;
      if ((code === 'KeyR' || code === 'KeyF') && performance.now()-altitudePressedAt.current[code] < ALTITUDE_HOLD_MS) {
        const s = useAppStore.getState();
        if (!s.cameraPreset.startsWith('balcony') && !s.chooserOpen && !s.provenanceOpen) {
          stepRemaining.current += code === 'KeyR' ? ALTITUDE_STEP_M : -ALTITUDE_STEP_M;
        }
      }
    };
    const onBlur = () => {
      keysDown.current.clear();
      stepRemaining.current = 0;
      useAppStore.getState().setAltitudeHold(0);
    };
    const onVisibilityChange = () => { if (document.hidden) onBlur(); };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      onBlur();
    };
  }, [p1961]);

  // Cancel scripted camera flyover as soon as user drags/scrolls manually
  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const onStart = () => {
      animating.current = false;
      stepRemaining.current = 0;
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
    const isSection = cameraPreset === 'section';
    const keys = keysDown.current;
    const state = useAppStore.getState();
    const now = performance.now();
    const upHeld = keys.has('KeyR') && now-altitudePressedAt.current.KeyR >= ALTITUDE_HOLD_MS;
    const downHeld = keys.has('KeyF') && now-altitudePressedAt.current.KeyF >= ALTITUDE_HOLD_MS;
    const lift = isBalcony || state.chooserOpen || state.provenanceOpen ? 0
      : Math.sign(state.altitudeHold + Number(upHeld) - Number(downHeld));
    if (wasTerrainReady.current && !terrain.ready && !isBalcony && !animating.current && !keys.size && !lift && !stepRemaining.current) {
      // When a surface switch suspends, do not permanently replace a low
      // user-selected view with the temporary all-terrain loading ceiling.
      desiredPos.current.copy(camera.position);
      desiredTarget.current.copy(ctrl.target);
      animating.current = true;
    }
    wasTerrainReady.current = terrain.ready;
    if (lift) { animating.current = false; stepRemaining.current = 0; }

    // 1) Smooth preset flight
    if (animating.current) {
      SAFE_POS.copy(desiredPos.current);
      SAFE_TARGET.copy(desiredTarget.current);
      if (!isBalcony) constrainFreeCamera(terrain, SAFE_POS, SAFE_TARGET, 0, isSection, nearRadius);
      const alpha = 1 - Math.exp(-dt * 7.5);
      camera.position.lerp(SAFE_POS, alpha);
      ctrl.target.lerp(SAFE_TARGET, alpha);
      if (
        camera.position.distanceTo(SAFE_POS) < 0.35 &&
        ctrl.target.distanceTo(SAFE_TARGET) < 0.35
      ) {
        camera.position.copy(SAFE_POS);
        ctrl.target.copy(SAFE_TARGET);
        animating.current = !isBalcony && !terrain.ready;
      }
    }

    // 2) Continuous silky keyboard movement (WASD / Arrows / Q-E rotate / +- zoom)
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

    // Damping, cursor zoom and polar limits can all change the final eye.
    ctrl.update();
    if (!isBalcony) {
      const remaining = stepRemaining.current;
      const step = Math.abs(remaining) < 0.04 ? remaining : remaining * (1-Math.exp(-9*dt));
      const deltaY = lift ? lift * ALTITUDE_SPEED_MPS * dt : step;
      const gazeY = ctrl.target.y-camera.position.y;
      const applied = constrainFreeCamera(terrain, camera.position, ctrl.target, deltaY, isSection, nearRadius);
      stepRemaining.current = Math.abs(applied-deltaY) > 1e-6 ? 0 : remaining-step;
      // Normally translation preserves the gaze. At the ceiling the pivot may
      // need an independent correction; update the orientation before rendering.
      if (Math.abs(ctrl.target.y-camera.position.y-gazeY) > 1e-8) camera.lookAt(ctrl.target);
    } else if (!animating.current) {
      // OrbitControls rotates about its target. Keep the resulting gaze but
      // move its pivot and camera back together to the actual standing point.
      ctrl.target.add(OFFSET.copy(desiredPos.current).sub(camera.position));
      camera.position.copy(desiredPos.current);
    }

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
      minDistance={isBalcony ? 0.2 : 20}
      maxDistance={isBalcony ? 0.65 : 1650}
      maxPolarAngle={isBalcony ? Math.PI * 0.72 : Math.PI * 0.485}
      minPolarAngle={isBalcony ? Math.PI * 0.28 : 0.08}
      touches={{
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }}
    />
  );
}
