import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Project1961Data, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { adjacentBalconySlot, balconyLocation } from '../lib/balcony';
import { ALTITUDE_SPEED_MPS, ALTITUDE_STEP_M, constrainFreeCamera, TerrainElevationIndex } from '../lib/terrainCollision';
import { horizontalSpeed, isNavigationAction, NAV_BINDINGS, NAV_HOLD_MS } from '../lib/navigation';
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
type Steps = Record<(typeof NAV_BINDINGS)[keyof typeof NAV_BINDINGS]['axis'], number>;
const clearSteps = (s: Steps) => { s.forward = s.strafe = s.yaw = s.lift = 0; };
const TURN_SPEED = 1.15;
const FREE_MIN_DISTANCE = 20;
const FREE_MAX_POLAR = Math.PI * 0.65;
const ALTITUDE_KEYS: Partial<Record<string, 1 | -1>> = { KeyR: 1, Space: 1, PageUp: 1, KeyF: -1, KeyC: -1, PageDown: -1 };
const SPACE_CONTROLS = 'button,a,summary,input,textarea,select,[contenteditable],[role="button"],[role="tab"],[role="slider"],[role="switch"],[role="checkbox"]';

function guardFreeOrbit(index: TerrainElevationIndex, camera: THREE.Camera, ctrl: OrbitControlsImpl,
  deltaY: number, section: boolean, nearRadius: number, dt = 0) {
  const eye = camera.position, pivot = ctrl.target;
  const recoverTo = ctrl.minDistance < FREE_MIN_DISTANCE ? Math.min(FREE_MIN_DISTANCE, ctrl.minDistance + ALTITUDE_SPEED_MPS*dt) : 0;
  const applied = constrainFreeCamera(index, eye, pivot, deltaY, section, nearRadius, recoverTo);
  ctrl.minDistance = Math.min(FREE_MIN_DISTANCE, eye.distanceTo(pivot));
  return applied;
}

function takeStep(s: Steps, axis: keyof Steps, alpha: number) {
  const remaining = s[axis];
  const step = Math.abs(remaining) < 0.0001 ? remaining : remaining * alpha;
  s[axis] -= step;
  return step;
}

export function CameraRig({ meta, p1961 }: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const cameraSeq = useAppStore((s) => s.cameraSeq);
  const cameraAction = useAppStore((s) => s.cameraAction);
  const focusPoint = useAppStore((s) => s.focusPoint);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const balconyAptId = useAppStore(s => s.cameraPreset.startsWith('balcony') ? s.selectedAptId : null);
  const sectionZ = useAppStore((s) => s.sectionZ);
  const setCompassDeg = useAppStore((s) => s.setCompassDeg);
  const terrainMode = useAppStore(s => s.terrainMode);
  const roots = useOccluderRoots();
  const activeTerrain = useMemo(() => new TerrainElevationIndex(meta.terrain, terrainMode, roots), [meta.terrain, terrainMode, roots]);
  // While a replacement GLB loads there is no new site surface to clear yet.
  // Retain the last registered surface rather than flying to the loading ceiling.
  const previous = useRef<TerrainElevationIndex | null>(null);
  useEffect(() => { if (activeTerrain.ready) previous.current = activeTerrain; }, [activeTerrain]);
  const terrain = !activeTerrain.ready && !roots.has(`site-${terrainMode}`) ? previous.current ?? activeTerrain : activeTerrain;
  // Enclose even the corners of the near plane on an ultrawide display.
  const nearRadius = camera instanceof THREE.PerspectiveCamera
    ? camera.near * Math.hypot(1, Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()/2)) * Math.hypot(1, camera.aspect)) : 1.6;

  const desiredPos = useRef(new THREE.Vector3(-340, 185, 145));
  const desiredTarget = useRef(new THREE.Vector3(15, 98, 75));
  const animating = useRef(false);
  const steps = useRef<Steps>({ forward: 0, strafe: 0, yaw: 0, lift: 0 });
  const cruisingSpeed = useRef(0);
  const lastAction = useRef<typeof cameraAction>(null);
  const lastFocusSeq = useRef(0);
  const initialized = useRef(false);
  const keysDown = useRef<Set<string>>(new Set());
  const altitudePresses = useRef(new Map<string, { at: number; direction: 1 | -1 }>());
  const lastCompassRef = useRef<number>(0);

  const comparedMode = useRef(terrainMode);
  const comparison = useRef<{ eye: THREE.Vector3; pivot: THREE.Vector3; safeEye: THREE.Vector3; gaze: THREE.Vector3 } | null>(null);
  useLayoutEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl || !activeTerrain.ready || comparedMode.current === terrainMode) return;
    comparedMode.current = terrainMode;
    if (cameraPreset.startsWith('balcony') || animating.current) { comparison.current = null; return; }
    const eye = camera.position.clone(), pivot = ctrl.target.clone(), last = comparison.current;
    // A cut/fill can bury the old eye. Restore its original pose on the return
    // trip only if the user hasn't navigated away from the corrected pose.
    if (last && eye.distanceToSquared(last.safeEye) < 1e-10 && camera.getWorldDirection(FORWARD).distanceToSquared(last.gaze) < 1e-12) {
      camera.position.copy(last.eye);
      ctrl.target.copy(last.pivot);
    }
    guardFreeOrbit(activeTerrain,camera,ctrl,0,cameraPreset === 'section',nearRadius);
    camera.lookAt(ctrl.target);
    comparison.current = { eye, pivot, safeEye: camera.position.clone(), gaze: camera.getWorldDirection(new THREE.Vector3()) };
  }, [activeTerrain, camera, cameraPreset, nearRadius, terrainMode]);

  const applyCameraTarget = (
    pos: [number, number, number],
    target: [number, number, number],
    immediate: boolean
  ) => {
    desiredPos.current.set(...pos);
    desiredTarget.current.set(...target);
    clearSteps(steps.current);
    const ctrl = controlsRef.current;
    if (immediate && ctrl) {
      camera.position.copy(desiredPos.current);
      ctrl.target.copy(desiredTarget.current);
      ctrl.update();
      const free = !cameraPreset.startsWith('balcony');
      if (free) guardFreeOrbit(terrain, camera, ctrl, 0, cameraPreset === 'section', nearRadius);
      // Retain the requested destination until the real surface replaces the loading ceiling.
      animating.current = free && !terrain.ready;
    } else {
      animating.current = true;
    }
  };

  // Preset & Balcony POV transitions
  useEffect(() => {
    const snapNow = !initialized.current;
    initialized.current = true;

    if (cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east') {
      const { plot, apt } = balconyLocation(p1961, selectedPlot, balconyAptId);
      if (apt && plot) {
        const angRad = plot.ew_angle_deg * Math.PI / 180;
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
  }, [cameraPreset, cameraSeq, balconyAptId, selectedPlot, sectionZ, meta, p1961]);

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
    if (focusPoint.map) {
      applyCameraTarget([fx,fy+245,fz+75],[fx,fy,fz],false);
      return;
    }
    OFFSET.copy(camera.position).sub(ctrl.target);
    const dist = Math.min(Math.max(OFFSET.length() * 0.62, 75), 240);
    OFFSET.normalize().multiplyScalar(dist);
    applyCameraTarget([fx + OFFSET.x, Math.max(fy + 25, fy + OFFSET.y), fz + OFFSET.z], [fx, fy + 4, fz], false);
  }, [focusPoint, camera, cameraPreset]);

  // HUD Compass / Zoom +/- / Reset actions
  useEffect(() => {
    if (cameraAction === lastAction.current) return;
    lastAction.current = cameraAction;
    if (!cameraAction) { clearSteps(steps.current); return; }
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const isBalcony = cameraPreset.startsWith('balcony');

    if (isBalcony) return;
    if (isNavigationAction(cameraAction.type)) {
      animating.current = false;
      const { axis, sign } = NAV_BINDINGS[cameraAction.type];
      const { travelPace } = useAppStore.getState(), eye = camera.position;
      const size = axis === 'lift' ? ALTITUDE_STEP_M : axis === 'yaw' ? 0.22 * TURN_SPEED :
        travelPace === 'walk' ? 1.5 : 0.22 * horizontalSpeed(travelPace, eye.y-terrain.groundY(eye.x,eye.z), eye.distanceTo(ctrl.target));
      steps.current[axis] += sign * size;
    } else if (cameraAction.type === 'zoomIn' || cameraAction.type === 'zoomOut') {
      OFFSET.copy(camera.position).sub(ctrl.target);
      const factor = cameraAction.type === 'zoomIn' ? 0.72 : 1.38;
      const nextLen = THREE.MathUtils.clamp(OFFSET.length() * factor, ctrl.minDistance < FREE_MIN_DISTANCE ? ctrl.minDistance : 24, 1500);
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
    const stepFloor = (delta: 1 | -1) => {
      const state = useAppStore.getState();
      const plot = p1961.plots.find((p) => p.plot === state.selectedPlot);
      const location = state.cameraPreset.startsWith('balcony') ? balconyLocation(p1961,state.selectedPlot,state.selectedAptId) :
        { plot, apt: plot?.apartments.find(a => a.id === state.selectedAptId) ?? plot?.apartments[0] };
      if (!location.plot || !location.apt) return;
      const next = adjacentBalconySlot(location.plot.apartments, location.apt, delta);
      if (next) state.selectApt(next.id, false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey ||
          target?.closest('input,textarea,select,[contenteditable],[role="textbox"]')) return;
      const s = useAppStore.getState();
      const code = e.code;
      if (code === 'Escape') {
        if (s.provenanceOpen) s.setProvenanceOpen(false);
        else if (s.chooserOpen) s.setChooserOpen(false);
        else if (s.nearbyPanelOpen) s.closeNearby();
        else if (s.helpOpen) s.setHelpOpen(false);
        else if (s.toolsOpen) s.setToolsOpen(false);
        else if (s.cameraPreset.startsWith('balcony')) s.setCameraPreset('west_uphill');
        else if (s.selectedPlot) s.selectPlot(null);
        return;
      }
      if (s.chooserOpen || s.provenanceOpen || s.nearbyPanelOpen || target?.closest('[role="dialog"],dialog')) return;
      const balcony = s.cameraPreset.startsWith('balcony');
      if (code === 'KeyH' || e.key === '?' || (code === 'Slash' && e.shiftKey)) {
        if (!balcony && !e.repeat) { e.preventDefault(); s.setHelpOpen(!s.helpOpen); }
        return;
      }
      const pageKey = code === 'PageUp' || code === 'PageDown';
      if (code === 'BracketRight' || code === 'BracketLeft' || (pageKey && (s.selectedPlot || balcony))) {
        if (s.selectedPlot || balcony) {
          e.preventDefault();
          stepFloor(code === 'BracketRight' || code === 'PageUp' ? 1 : -1);
        }
        return;
      }
      const direction = ALTITUDE_KEYS[code];
      if (direction) {
        if (balcony || (code === 'Space' && target?.closest(SPACE_CONTROLS))) return;
        e.preventDefault();
        if (e.repeat || keysDown.current.has(code)) return;
        altitudePresses.current.set(code, { at: performance.now(), direction });
        keysDown.current.add(code);
        animating.current = false;
        steps.current.lift = 0;
        return;
      }
      if (code === 'Home' || code === 'Digit0') {
        e.preventDefault();
        useAppStore.getState().triggerCameraAction('resetView');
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
      const press = altitudePresses.current.get(code);
      altitudePresses.current.delete(code);
      if (press && performance.now()-press.at < NAV_HOLD_MS) {
        const s = useAppStore.getState();
        if (!s.cameraPreset.startsWith('balcony') && !s.chooserOpen && !s.provenanceOpen &&
            !(s.selectedPlot && (code === 'PageUp' || code === 'PageDown'))) {
          steps.current.lift += press.direction * ALTITUDE_STEP_M;
        }
      }
    };
    const onBlur = () => {
      keysDown.current.clear();
      altitudePresses.current.clear();
      clearSteps(steps.current);
      useAppStore.getState().stopPadMotion();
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
      clearSteps(steps.current);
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
    const pad = state.navigationHeld;
    const s = steps.current;
    const hasStep = s.forward !== 0 || s.strafe !== 0 || s.yaw !== 0 || s.lift !== 0;
    let upHeld = pad.has('altitudeUp'), downHeld = pad.has('altitudeDown');
    if (altitudePresses.current.size) for (const [code, press] of altitudePresses.current) {
      if (now-press.at < NAV_HOLD_MS || (state.selectedPlot && (code === 'PageUp' || code === 'PageDown'))) continue;
      if (press.direction > 0) upHeld = true; else downHeld = true;
    }
    const lift = isBalcony || state.chooserOpen || state.provenanceOpen ? 0 : Number(upHeld) - Number(downHeld);
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 1;
    if (lift || pad.size) animating.current = false;
    if (lift) s.lift = 0;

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
      // The scripted target can already have been shortened by terrain.
      if (!isBalcony) ctrl.minDistance = Math.min(FREE_MIN_DISTANCE, camera.position.distanceTo(ctrl.target));
    }

    // Pad and physical keys share the same horizontal heading, orbit and final clearance guard.
    const ease = 1 - Math.exp(-9 * dt);
    let cruising = false;
    if (keys.size || pad.size || hasStep) {

      // Q / E rotates yaw cleanly in BOTH normal orbit AND Balcony POV!
      const rotDir = Number(keys.has('KeyQ') || (!isBalcony && pad.has('rotateLeft'))) -
        Number(keys.has('KeyE') || (!isBalcony && pad.has('rotateRight')));
      if (rotDir) s.yaw = 0;
      const yawAngle = rotDir * TURN_SPEED * fast * dt + (isBalcony ? 0 : takeStep(s, 'yaw', ease));
      if (yawAngle !== 0) {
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
        FORWARD.subVectors(ctrl.target, camera.position);
        FORWARD.y = 0;
        if (FORWARD.lengthSq() > 1e-5) FORWARD.normalize();
        else FORWARD.set(0, 0, -1);
        RIGHT.crossVectors(FORWARD, UP).normalize();

        const fwd = Number(keys.has('KeyW') || keys.has('ArrowUp') || pad.has('forward')) -
          Number(keys.has('KeyS') || keys.has('ArrowDown') || pad.has('back'));
        const side = Number(keys.has('KeyD') || keys.has('ArrowRight') || pad.has('right')) -
          Number(keys.has('KeyA') || keys.has('ArrowLeft') || pad.has('left'));
        if (fwd || side || s.forward || s.strafe) {
          if (fwd) s.forward = 0;
          if (side) s.strafe = 0;
          cruising = !!(fwd || side);
          if (cruising) {
            const eye = camera.position;
            const speed = horizontalSpeed(state.travelPace, eye.y-terrain.groundY(eye.x,eye.z), eye.distanceTo(ctrl.target));
            cruisingSpeed.current = state.travelPace === 'walk' ? speed : THREE.MathUtils.lerp(cruisingSpeed.current || speed, speed, ease);
          }
          const stride = cruisingSpeed.current * (state.travelPace === 'walk' && fast > 1 ? 4.8/1.8 : fast) * dt / (fwd && side ? Math.SQRT2 : 1);
          MOVE.copy(FORWARD).multiplyScalar(fwd * stride + takeStep(s, 'forward', ease))
            .addScaledVector(RIGHT, side * stride + takeStep(s, 'strafe', ease));
          camera.position.add(MOVE);
          ctrl.target.add(MOVE);
        }

        // Smooth keyboard zoom (+ / -)
        const zoomInput =
          (keys.has('Equal') || keys.has('NumpadAdd') ? -1 : 0) +
          (keys.has('Minus') || keys.has('NumpadSubtract') ? 1 : 0);
        if (zoomInput !== 0) {
          OFFSET.copy(camera.position).sub(ctrl.target);
          const nextLen = THREE.MathUtils.clamp(OFFSET.length() * (1 + zoomInput * 1.15 * fast * dt),
            ctrl.minDistance < FREE_MIN_DISTANCE ? ctrl.minDistance : 22, 1600);
          OFFSET.setLength(nextLen);
          camera.position.copy(ctrl.target).add(OFFSET);
        }
        if (!cruising) cruisingSpeed.current = 0;
      }
    }

    // Damping, cursor zoom and polar limits can all change the final eye.
    ctrl.update();
    if (!isBalcony) {
      const deltaY = lift * ALTITUDE_SPEED_MPS * fast * dt + takeStep(s, 'lift', ease);
      const applied = guardFreeOrbit(terrain, camera, ctrl, deltaY, isSection, nearRadius, animating.current ? 0 : dt);
      if (Math.abs(applied-deltaY) > 1e-6) s.lift = 0;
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
      minDistance={isBalcony ? 0.2 : FREE_MIN_DISTANCE}
      maxDistance={isBalcony ? 0.65 : 1650}
      maxPolarAngle={isBalcony ? Math.PI * 0.72 : FREE_MAX_POLAR}
      minPolarAngle={isBalcony ? Math.PI * 0.28 : 0.08}
      touches={{
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }}
    />
  );
}
