import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Project1961Data, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { adjacentBalconySlot, balconyLocation } from '../lib/balcony';
import { anchorBalconyEye, BALCONY_ORBIT, flushOrbitDamping, moveBalconyEye, readBalconyLook, restoreOrbitPose, setOpticalLens } from './balconyPose';
import { BALCONY_LENS, clampBalconyFov, magnifyBalcony } from '../lib/balconyLens';
import { CursorDolly, installCameraGestures } from './cameraGestures';
import { ALTITUDE_SPEED_MPS, ALTITUDE_STEP_M, constrainFreeCamera, TerrainElevationIndex } from '../lib/terrainCollision';
import { horizontalSpeed, isNavigationAction, isStreetPreset, NAV_BINDINGS, NAV_HOLD_MS } from '../lib/navigation';
import { streetPose, useStreetFrontage } from '../lib/streetFrontage';
import { WalkSurface } from '../lib/walkSurface';
import { useOccluderRoots } from './Occluders';
import { useReducedMotion } from '../lib/devicePreferences';
import { applyCameraPose, registerCameraPose, type CameraPose } from '../lib/cameraPose';
import type { BalconyGyroLook } from '../lib/balconyGyro';
import { installSpacePan } from './spacePan';
import { carmelOutlook, fitPlots, fitProject, TOP_BACK } from '../lib/projectFit';
import { clearSceneRect, measureSceneViewport } from '../lib/sceneViewport';
import { paintMapScale } from '../components/MapScale';
import {panoramaPose} from '../lib/exploreEntry';
import {useExploration} from '../store/exploration';

interface CameraRigProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
  paused?: boolean;
  piloting?: boolean;
  isMobile?: boolean;
}

const FORWARD = new THREE.Vector3();
const GyroController=lazy(()=>import('./useDeviceOrientation'));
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
const SPACE_CONTROLS = 'button,a,summary,input,textarea,select,[contenteditable],[tabindex]:not(canvas),[role="button"],[role="tab"],[role="slider"],[role="switch"],[role="checkbox"]';

function cameraNearRadius(camera: THREE.Camera) {
  return camera instanceof THREE.PerspectiveCamera
    ? camera.near * Math.hypot(1, Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()/2)) * Math.hypot(1, camera.aspect)) : 1.6;
}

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

export function CameraRig({ meta, p1961, paused:photo = false, piloting=false, isMobile = false }: CameraRigProps) {
  const paused=photo||piloting;
  const panorama=useExploration(s=>s.panorama&&!s.inspecting);
  const reduced = useReducedMotion();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const isPaused = useRef(paused);
  useLayoutEffect(() => { isPaused.current=paused; },[paused]);
  const { camera, size } = useThree();
  const opening=useMemo(()=>{
    if(!panorama||!size?.width||!size.height)return null;
    const p=panoramaPose(size.width,size.height);
    return {eye:new THREE.Vector3(...p.eye),target:new THREE.Vector3(...p.target),fov:p.fov};
  },[panorama,size?.width,size?.height]);

  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const isMap=cameraPreset==='overview';
  const requestedBalcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const balconyAptId = useAppStore(s => s.cameraPreset.startsWith('balcony') ? s.selectedAptId : null);
  const deck = useMemo(() => requestedBalcony ? balconyLocation(p1961,selectedPlot,balconyAptId) : null,
    [requestedBalcony,p1961,selectedPlot,balconyAptId]);
  const isBalcony=!!deck?.apt;
  const dragMode = useAppStore(s => s.dragMode);
  const panPrimary = !isBalcony && (cameraPreset === 'overview' || dragMode === 'pan');
  const mouseButtons = useMemo(() => ({LEFT: panPrimary ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY, RIGHT: panPrimary&&!isMap ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN}), [panPrimary,isMap]);
  // Two fingers on a balcony belong to the optical lens, never OrbitControls' dolly.
  const touches = useMemo(() => ({ONE: panPrimary ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE,
    TWO: isBalcony ? undefined : panPrimary&&!isMap ? THREE.TOUCH.DOLLY_ROTATE : THREE.TOUCH.DOLLY_PAN}), [isBalcony,panPrimary,isMap]);
  const wheel = useMemo(() => new CursorDolly(), []);
  const cameraSeq = useAppStore((s) => s.cameraSeq);
  const cameraAction = useAppStore((s) => s.cameraAction);
  const focusPoint = useAppStore((s) => s.focusPoint);
  const frontage = useStreetFrontage(isStreetPreset(cameraPreset) ? p1961 : null);
  const deckEye = useMemo(() => deck?.apt ? new THREE.Vector3(...deck.apt.balcony_world_3js) : null, [deck]);
  const balconyFov = useAppStore(s => s.balconyFov);
  const lensWasBalcony = useRef(false);
  useLayoutEffect(() => {
    if ((isBalcony || lensWasBalcony.current) && camera instanceof THREE.PerspectiveCamera)
      setOpticalLens(camera, isBalcony ? balconyFov : BALCONY_LENS.normal);
    lensWasBalcony.current = isBalcony;
  }, [camera,isBalcony,balconyFov,cameraPreset,selectedPlot]);
  const gyro=useRef<BalconyGyroLook|null>(null);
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
  const nearRadius = cameraNearRadius(camera);

  const desiredPos = useRef(new THREE.Vector3(-340, 185, 145));
  const desiredTarget = useRef(new THREE.Vector3(15, 98, 75));
  const pendingStreet = useRef<typeof frontage>(null);
  const walkSurface = useMemo(() => new WalkSurface(), []);
  const animating = useRef(false);
  const steps = useRef<Steps>({ forward: 0, strafe: 0, yaw: 0, lift: 0 });
  const cruisingSpeed = useRef(0);
  const lastAction = useRef<typeof cameraAction>(null);
  const lastFocusSeq = useRef(0);
  const initialized = useRef(false);
  const keysDown = useRef<Set<string>>(new Set());
  const altitudePresses = useRef(new Map<string, { at: number; direction: 1 | -1 }>());
  // Park the explorer camera at the displayed pose; the drone renders through a separate camera.
  // Discard residual orbit damping without jumping to the gesture's future endpoint on return.
  useLayoutEffect(()=>{
    if(!piloting)return;
    animating.current=false;wheel.clear();clearSteps(steps.current);
    cruisingSpeed.current=0;keysDown.current.clear();altitudePresses.current.clear();
    const ctrl=controlsRef.current;if(!ctrl)return;
    const eye=camera.position.clone(),q=camera.quaternion.clone(),target=ctrl.target.clone();
    flushOrbitDamping(ctrl);
    camera.position.copy(eye);camera.quaternion.copy(q);ctrl.target.copy(target);camera.updateMatrixWorld();
  },[piloting,camera,wheel]);
  const lastCompassRef = useRef<number>(0);
  const lastScale=useRef(-Infinity);

  const comparedMode = useRef(terrainMode);
  const comparison = useRef<{ eye: THREE.Vector3; pivot: THREE.Vector3; safeEye: THREE.Vector3; gaze: THREE.Vector3 } | null>(null);
  useLayoutEffect(() => {
    const ctrl = controlsRef.current;
    if (paused || !ctrl || !activeTerrain.ready || comparedMode.current === terrainMode) return;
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
  }, [activeTerrain, camera, cameraPreset, nearRadius, terrainMode, paused]);

  const applyCameraTarget = (
    pos: [number, number, number],
    target: [number, number, number],
    immediate: boolean
  ) => {
    wheel.clear();
    pendingStreet.current = null;
    desiredPos.current.set(...pos);
    desiredTarget.current.set(...target);
    clearSteps(steps.current);
    const ctrl = controlsRef.current;
    if ((immediate || reduced) && ctrl) {
      const free = !cameraPreset.startsWith('balcony');
      if (!free) flushOrbitDamping(ctrl);
      camera.position.copy(desiredPos.current);
      ctrl.target.copy(desiredTarget.current);
      if (frontage?.preset === cameraPreset) ctrl.minDistance = Math.min(FREE_MIN_DISTANCE, camera.position.distanceTo(ctrl.target));
      ctrl.update();
      if (free) guardFreeOrbit(terrain, camera, ctrl, 0, cameraPreset === 'section', nearRadius);
      else anchorBalconyEye(camera, ctrl, desiredPos.current);
      // Retain the requested destination until the real surface replaces the loading ceiling.
      animating.current = free && !terrain.ready;
    } else {
      animating.current = true;
    }
  };

  const lastBalcony = useRef<{
    id: string; aspect: typeof cameraPreset; seq: number; orbitUp: THREE.Vector3; look?: ReturnType<typeof readBalconyLook>;
  } | null>(null);
  const browsingLook = useRef<ReturnType<typeof readBalconyLook> | null>(null);
  const sharedFreeBasis = useRef(false);
  const panoramaMoved=useRef(false);
  useLayoutEffect(()=>{panoramaMoved.current=false;},[panorama]);
  const lastViewRequest=useRef('');
  // Place the eye before painting a new slot's label or sampling its in-frame rays.
  useLayoutEffect(() => {
    if(paused)return;
    const fitPreset=isMap||cameraPreset==='focus_1961'||cameraPreset==='focus_1960'||cameraPreset==='west_uphill';
    const s=useAppStore.getState();
    if(requestedBalcony&&!isBalcony){animating.current=false;return;}
    if(!isBalcony) {
      // Geometry, viewport, modal and language may all change after entry. Only a
      // deliberate request takes ownership of a free camera (never a live exact pose).
      const request=[cameraPreset,cameraSeq,panorama?(panoramaMoved.current?'user':`${size?.width}:${size?.height}`):'',cameraPreset==='section'?sectionZ:'',
        isStreetPreset(cameraPreset)?`${s.selectedPlot}:${s.selectedBuildingCode}:${frontage?.x}:${frontage?.z}`:''].join('|');
      if(lastViewRequest.current===request)return;
      lastViewRequest.current=request;
      if(s.pendingSharedPose)return;
    }else lastViewRequest.current='';
    if (sharedFreeBasis.current) { camera.up.copy(UP); sharedFreeBasis.current = false; }
    const snapNow = !initialized.current;
    initialized.current = true;
    const { comparisonTrip, balconyExit } = useAppStore.getState();
    const ctrl = controlsRef.current;

    if(panorama&&!isBalcony){
      if(!panoramaMoved.current&&ctrl&&opening&&camera instanceof THREE.PerspectiveCamera){
        flushOrbitDamping(ctrl);setOpticalLens(camera,opening.fov);
        camera.position.copy(opening.eye);ctrl.target.copy(opening.target);ctrl.update();
        desiredPos.current.copy(camera.position);desiredTarget.current.copy(ctrl.target);animating.current=false;
      }
      return;
    }
    if (deck) {
      const { plot, apt } = deck;
      if (apt && plot) {
        const last = lastBalcony.current;
        const resume = comparisonTrip?.kind === 'resume' && comparisonTrip.seq === cameraSeq ? browsingLook.current : null;
        if (ctrl && (resume || (last?.aspect === cameraPreset && last.id !== apt.id))) {
          const look = resume ?? readBalconyLook(camera, ctrl, last?.look);
          lastBalcony.current = { id: apt.id, seq: cameraSeq, aspect: cameraPreset, look, orbitUp: last?.orbitUp ?? camera.up.clone() };
          browsingLook.current = null;
          moveBalconyEye(camera, ctrl, apt.balcony_world_3js, look);
          desiredPos.current.copy(camera.position);
          desiredTarget.current.copy(ctrl.target);
          clearSteps(steps.current);
          animating.current = false;
          return;
        }
        if (last?.id === apt.id && last.aspect === cameraPreset && last.seq === cameraSeq) return;
        browsingLook.current = null;
        if (last) camera.up.copy(last.orbitUp);
        lastBalcony.current = { id: apt.id, aspect: cameraPreset, seq: cameraSeq, orbitUp: camera.up.clone() };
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

    if (lastBalcony.current) {
      browsingLook.current = ctrl && comparisonTrip?.kind === 'browse' && comparisonTrip.seq === cameraSeq
        ? readBalconyLook(camera, ctrl, lastBalcony.current.look) : null;
      camera.up.copy(lastBalcony.current.orbitUp);
      lastBalcony.current = null;
    }
    if (balconyExit?.seq === cameraSeq) {
      if (balconyExit.pose && installPose(balconyExit.pose)) return;
      if (!balconyExit.pose) useAppStore.setState({balconyExit:null});
      else return; // Real terrain/controls may not be ready to restore it yet.
    }
    if(fitPreset) {
      // Capture any outgoing balcony gaze and process exact returns even when the
      // canvas has not been measured. Defer only the fit itself until the first size.
      if(!(camera instanceof THREE.PerspectiveCamera)||!size?.width||!size.height){lastViewRequest.current='';return;}
      const scope=cameraPreset==='focus_1961'?'1961':cameraPreset==='focus_1960'?'1960':s.activeProject;
      const clear=clearSceneRect(measureSceneViewport(size,document.getElementById('top-map-scale')));
      const pose=clear&&fitProject(fitPlots(p1961.plots,scope,selectedPlot),meta.plot_badges,size,clear,isMap,BALCONY_LENS.normal);
      if(pose){
        if(ctrl)flushOrbitDamping(ctrl);
        setOpticalLens(camera,pose.fov);
        applyCameraTarget(pose.pos,pose.target,isMap||snapNow);
      }
      return;
    }
    if(cameraPreset==='carmel_outlook') {
      const pose=carmelOutlook(meta.terrain.carmel_crest);
      if(camera instanceof THREE.PerspectiveCamera)setOpticalLens(camera,BALCONY_LENS.normal);
      applyCameraTarget(pose.pos,pose.target,snapNow);
      return;
    }
    if (cameraPreset === 'section') {
      applyCameraTarget([10, 142, sectionZ + 255], [10, 102, sectionZ], snapNow);
      return;
    }

    if (frontage?.preset === cameraPreset) {
      const pose = streetPose(frontage, terrain, nearRadius);
      applyCameraTarget(pose.pos, pose.target, snapNow);
      if (!terrain.ready) pendingStreet.current = frontage;
      return;
    }

    const presetCfg = meta.camera_presets[cameraPreset] ?? meta.camera_presets.west_uphill;
    if (presetCfg) {
      applyCameraTarget(presetCfg.pos, presetCfg.target, snapNow);
    }
  }, [cameraPreset, cameraSeq, balconyAptId, selectedPlot, sectionZ, meta, p1961, frontage, paused, panorama, size?.width, size?.height]);

  // Double-click anywhere on terrain -> smoothly glide & zoom onto that exact spot!
  useEffect(() => {
    if (!focusPoint || focusPoint.seq === lastFocusSeq.current) return;
    lastFocusSeq.current = focusPoint.seq;
    if (cameraPreset.startsWith('balcony')) return;
    panoramaMoved.current=true;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const [fx, fy, fz] = focusPoint.pos;
    if (focusPoint.map||isMap) {
      const range=focusPoint.map?245:THREE.MathUtils.clamp(ctrl.getDistance()*.62,75,240);
      applyCameraTarget([fx,fy+range*TOP_BACK.y,fz+range*TOP_BACK.z],[fx,fy,fz],false);
      return;
    }
    OFFSET.copy(camera.position).sub(ctrl.target);
    const dist = Math.min(Math.max(OFFSET.length() * 0.62, 75), 240);
    OFFSET.normalize().multiplyScalar(dist);
    applyCameraTarget([fx + OFFSET.x, Math.max(fy + 25, fy + OFFSET.y), fz + OFFSET.z], [fx, fy + 4, fz], false);
  }, [focusPoint, camera, cameraPreset]);

  function installPose(pose: CameraPose) {
    const ctrl = controlsRef.current, s = useAppStore.getState();
    if (!ctrl || !(camera instanceof THREE.PerspectiveCamera) || !activeTerrain.ready ||
        !Number.isFinite(camera.aspect) || camera.aspect <= 0 || s.cameraPreset !== cameraPreset || (requestedBalcony && !deckEye)) return false;
    const [west,south,east,north] = meta.terrain.carmel_crest.bounds_local;
    if (!deckEye && !roots.has('terrain-carmel-crest') && [pose.eye,pose.target].some(([x,,z]) =>
      x >= west && x <= east && -z >= south && -z <= north)) return false;

    wheel.clear();
    animating.current = false; clearSteps(steps.current);
    keysDown.current.clear(); altitudePresses.current.clear(); cruisingSpeed.current = 0;
    if (s.navigationHeld.size) s.stopPadMotion();
    const fov = deckEye ? clampBalconyFov(pose.fov) : pose.fov;
    panoramaMoved.current=true;
    restoreOrbitPose(camera, ctrl, pose, fov, deckEye, FREE_MIN_DISTANCE);
    sharedFreeBasis.current = !deckEye && !!pose.up;
    if (deckEye) s.setBalconyFov(fov);
    else guardFreeOrbit(activeTerrain, camera, ctrl, 0, cameraPreset === 'section', cameraNearRadius(camera));
    camera.lookAt(ctrl.target); camera.updateMatrixWorld();
    desiredPos.current.copy(camera.position); desiredTarget.current.copy(ctrl.target);
    initialized.current=true;
    comparison.current = null;
    if (s.pendingSharedPose || s.balconyExit) useAppStore.setState({pendingSharedPose:null,balconyExit:null});
    return true;
  }
  // Only snapshot on an explicit Copy / entry action; never track camera motion.
  useEffect(() => registerCameraPose({
    read() {
      const ctrl = controlsRef.current, s = useAppStore.getState();
      if (!ctrl || !(camera instanceof THREE.PerspectiveCamera) || !activeTerrain.ready ||
        s.pendingSharedPose || s.balconyExit || s.cameraPreset !== cameraPreset) return null;
      const gaze = camera.getWorldDirection(new THREE.Vector3());
      const screenUp = UP.clone().applyQuaternion(camera.quaternion);
      const customBasis = !camera.up.equals(UP) || UP.clone().projectOnPlane(gaze).normalize().distanceToSquared(screenUp) > 1e-10;
      const target = gaze.multiplyScalar(ctrl.target.distanceTo(camera.position)).add(camera.position);
      return {eye:camera.position.toArray(), target:target.toArray(), fov:camera.getEffectiveFOV(),
        ...(customBasis && {up:screenUp.toArray()})};
    },
    apply:installPose,
  }), [camera, cameraPreset, activeTerrain, meta, roots, deckEye, wheel]);

  // Native drag and Drei's own update can run between our frame callbacks.
  // Anchor those changes too, so a share, comparison or ray never samples an orbiting eye.
  useLayoutEffect(() => {
    const ctrl = controlsRef.current;
    if (!deckEye || !ctrl) return;
    const anchor = () => anchorBalconyEye(camera, ctrl, deckEye);
    ctrl.addEventListener('change', anchor);
    return () => { ctrl.removeEventListener('change', anchor); };
  }, [camera,deckEye]);
  useEffect(() => {
    if (!paused && controlsRef.current) return installCameraGestures(controlsRef.current, wheel);
  }, [paused,cameraPreset,cameraSeq,selectedPlot,wheel]);

  // HUD Compass / Zoom +/- / Reset actions
  useEffect(() => {
    if (cameraAction === lastAction.current) return;
    lastAction.current = cameraAction;
    if (!cameraAction) { clearSteps(steps.current); return; }
    panoramaMoved.current=true;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const isBalcony = cameraPreset.startsWith('balcony');

    if (isBalcony) {
      if (cameraAction.type === 'zoomIn' || cameraAction.type === 'zoomOut') {
        const s = useAppStore.getState();
        s.setBalconyFov(magnifyBalcony(s.balconyFov,cameraAction.type === 'zoomIn' ? 1.15 : 1/1.15));
      }
      return;
    }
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
    } else if (cameraAction.type === 'alignNorth'&&isMap) {
      const range=ctrl.getDistance(),p=ctrl.target;
      applyCameraTarget([p.x,p.y+range*TOP_BACK.y,p.z+range*TOP_BACK.z],p.toArray(),false);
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
    const blocked = (s: ReturnType<typeof useAppStore.getState>) => s.chooserOpen || s.provenanceOpen || s.cameraPreset.startsWith('balcony');
    const spacePan = !isMobile && !paused ? installSpacePan(() => controlsRef.current,
      () => keysDown.current.has('Space') && !blocked(useAppStore.getState()) &&
        !document.activeElement?.closest(SPACE_CONTROLS) && !document.querySelector('dialog[open],[aria-modal="true"]'),
      () => { altitudePresses.current.delete('Space'); }) : null;
    const cancelSpace = () => {
      spacePan?.cancel();
      keysDown.current.delete('Space');
      altitudePresses.current.delete('Space');
    };
    const unsubscribe = useAppStore.subscribe((next, prev) => {
      if (blocked(next) && !blocked(prev)) cancelSpace();
    });
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest(`${SPACE_CONTROLS},dialog,[role="dialog"]`)) cancelSpace();
    };
    const stepFloor = (delta: 1 | -1) => {
      const state = useAppStore.getState();
      if(!state.selectedAptId)return;
      const location = balconyLocation(p1961,state.selectedPlot,state.selectedAptId);
      if (!location.plot || !location.apt) return;
      const next = adjacentBalconySlot(location.plot.apartments, location.apt, delta);
      if (next) state.selectApt(next.id, false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isPaused.current) return;
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey ||
          target?.closest('input,textarea,select,[contenteditable],[role="textbox"]')) return;
      const s = useAppStore.getState();
      const code = e.code;
      if (code === 'Escape' || e.key === 'Escape') {
        if (s.provenanceOpen) s.setProvenanceOpen(false);
        else if (s.chooserOpen) s.setChooserOpen(false);
        else if (s.nearbyPanelOpen) s.closeNearby();
        else if (s.helpOpen) s.setHelpOpen(false);
        else if (s.cameraPreset.startsWith('balcony')) {
          e.preventDefault();
          s.exitBalcony(balconyLocation(p1961,s.selectedPlot,s.selectedAptId).apt);
        }
        else if (s.toolsOpen) s.setToolsOpen(false);
        else if (s.selectedPlot) s.selectPlot(null);
        return;
      }
      if (s.chooserOpen || s.provenanceOpen || (s.nearbyPanelOpen && code !== 'Space') || target?.closest('[role="dialog"],dialog')) return;
      const balcony = s.cameraPreset.startsWith('balcony');
      if (balcony && ['Equal','NumpadAdd','Minus','NumpadSubtract','Home','Digit0'].includes(code)) {
        e.preventDefault();
        s.setBalconyFov(code === 'Home' || code === 'Digit0' ? BALCONY_LENS.normal :
          magnifyBalcony(s.balconyFov, code === 'Equal' || code === 'NumpadAdd' ? 1.15 : 1/1.15));
        return;
      }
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
        if (balcony || (code === 'Space' && (target?.closest(SPACE_CONTROLS) || blocked(s)))) return;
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
      if (code === 'Space') spacePan?.cancel();
      if (!keysDown.current.delete(code)) return;
      const press = altitudePresses.current.get(code);
      altitudePresses.current.delete(code);
      if (isPaused.current) return;
      if (press && performance.now()-press.at < NAV_HOLD_MS) {
        const s = useAppStore.getState();
        if (!s.cameraPreset.startsWith('balcony') && !s.chooserOpen && !s.provenanceOpen &&
            !(s.selectedPlot && (code === 'PageUp' || code === 'PageDown'))) {
          steps.current.lift += press.direction * ALTITUDE_STEP_M;
        }
      }
    };
    const onBlur = () => {
      spacePan?.cancel();
      keysDown.current.clear();
      altitudePresses.current.clear();
      clearSteps(steps.current);
      useAppStore.getState().stopPadMotion();
    };
    const onVisibilityChange = () => { if (document.hidden) onBlur(); };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('focusin', onFocus);
      unsubscribe();
      spacePan?.dispose();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      onBlur();
    };
  }, [p1961, isMobile, paused]);

  // Cancel scripted camera flyover as soon as user drags/scrolls manually
  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const onStart = () => {
      panoramaMoved.current=true;
      animating.current = false;
      clearSteps(steps.current);
      const s = useAppStore.getState();
      if (s.pendingSharedPose || s.balconyExit) useAppStore.setState({pendingSharedPose:null,balconyExit:null});
    };
    ctrl.addEventListener('start', onStart);
    return () => {
      ctrl.removeEventListener('start', onStart);
    };
  }, []);

  useFrame((_, delta) => {
    const ctrl = controlsRef.current;
    if (!ctrl || paused) return;
    const dt = Math.min(delta, 0.05);
    const isSection = cameraPreset === 'section';
    const keys = keysDown.current;
    const state = useAppStore.getState();
    // Both the controls ref and registered surface may arrive after the initial preset effect.
    const returnPose = state.balconyExit?.seq === cameraSeq && state.balconyExit.pose;
    const pending = state.pendingSharedPose || returnPose;
    if (pending) {
      if (keys.size || state.navigationHeld.size) useAppStore.setState({pendingSharedPose:null,balconyExit:null});
      else if (activeTerrain.ready) applyCameraPose(pending);
    }
    const nearRadius = cameraNearRadius(camera);
    const now = performance.now();
    const pad = state.navigationHeld;
    const s = steps.current;
    const hasStep = s.forward !== 0 || s.strafe !== 0 || s.yaw !== 0 || s.lift !== 0;
    if(keys.size||pad.size||hasStep)panoramaMoved.current=true;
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
      if (pendingStreet.current && terrain.ready) {
        const pose = streetPose(pendingStreet.current, terrain, nearRadius);
        desiredPos.current.set(...pose.pos);
        desiredTarget.current.set(...pose.target);
        pendingStreet.current = null;
      }
      SAFE_POS.copy(desiredPos.current);
      SAFE_TARGET.copy(desiredTarget.current);
      if (!isBalcony) constrainFreeCamera(terrain, SAFE_POS, SAFE_TARGET, 0, isSection, nearRadius);
      const alpha = reduced ? 1 : 1 - Math.exp(-dt * 7.5);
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
    const ease = reduced ? 1 : 1 - Math.exp(-9 * dt);
    let cruising = false;
    const walking = !isBalcony && state.travelPace === 'walk' && !animating.current && !lift && !s.lift;
    let downhill = walking ? walkSurface.descent(terrain, camera.position, ctrl.target, nearRadius, dt, false) : 0;
    if (keys.size || pad.size || hasStep) {

      // Q / E rotates yaw cleanly in BOTH normal orbit AND Balcony POV!
      const rotDir = Number(keys.has('KeyQ') || (!isBalcony && pad.has('rotateLeft'))) -
        Number(keys.has('KeyE') || (!isBalcony && pad.has('rotateRight')));
      if (rotDir) s.yaw = 0;
      const yawAngle = rotDir * TURN_SPEED * fast * dt + (isBalcony ? 0 : takeStep(s, 'yaw', ease));
      if (yawAngle !== 0&&!isMap) {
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
          if (walking && MOVE.lengthSq() > 0) {
            downhill = walkSurface.descent(terrain, camera.position, ctrl.target, nearRadius, dt, true);
          }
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
    if (isBalcony && !reduced && !state.pendingSharedPose) gyro.current?.update(camera, ctrl.target, dt);
    if (!isBalcony && camera instanceof THREE.PerspectiveCamera) wheel.step(camera, ctrl, dt, reduced);
    ctrl.update();
    if (!isBalcony) {
      const deltaY = lift * ALTITUDE_SPEED_MPS * fast * dt + takeStep(s, 'lift', ease) + downhill;
      // The region-wide loading ceiling is not ground at this known, stationary
      // overlook. Only hold its exact pose; manual or shared cameras remain guarded.
      const heldOpening=opening&&!terrain.ready&&!panoramaMoved.current&&!pending&&!animating.current&&deltaY===0&&
        camera.position.distanceToSquared(opening.eye)<1e-12&&ctrl.target.distanceToSquared(opening.target)<1e-12;
      const applied = heldOpening ? 0 : guardFreeOrbit(terrain, camera, ctrl, deltaY, isSection, nearRadius, animating.current ? 0 : dt);
      walkSurface.finish(terrain, camera.position, downhill, applied);
      if (Math.abs(applied-deltaY) > 1e-6) s.lift = 0;
    } else if (deckEye) {
      // OrbitControls rotates about its target. Keep the resulting gaze but
      // move its pivot and camera back together to the actual standing point.
      anchorBalconyEye(camera, ctrl, deckEye);
    }

    // 4) Update live North compass heading (throttled to >1.5° change -> zero needless React renders)
    camera.getWorldDirection(FORWARD);
    if(isMap&&size&&now-lastScale.current>=120&&camera instanceof THREE.PerspectiveCamera) {
      paintMapScale(camera,ctrl.getDistance(),size,FORWARD.y<-.99999);
      lastScale.current=now;
    }
    const heading = ((Math.atan2(FORWARD.x, -FORWARD.z) * 180) / Math.PI + 360) % 360;
    if (Math.abs(heading - lastCompassRef.current) > 1.5) {
      lastCompassRef.current = heading;
      setCompassDeg(Math.round(heading));
    }
  },-.5); // After OrbitControls, before screen-space label projection.

  return (
    <><OrbitControls
      ref={controlsRef}
      enabled={!paused}
      makeDefault
      target={[15, 98, 75]}
      enableDamping={!reduced}
      dampingFactor={0.09}
      screenSpacePanning={false}
      zoomToCursor={!isBalcony}
      enablePan={!isBalcony}
      enableRotate={!isMap}
      enableZoom={!isBalcony}
      rotateSpeed={isBalcony ? -0.36 : 0.65}
      zoomSpeed={0.85}
      panSpeed={0.95}
      minDistance={isBalcony ? BALCONY_ORBIT.minDistance : FREE_MIN_DISTANCE}
      maxDistance={isBalcony ? BALCONY_ORBIT.maxDistance : 1650}
      maxPolarAngle={isBalcony ? BALCONY_ORBIT.maxPolarAngle : FREE_MAX_POLAR}
      minPolarAngle={isBalcony ? BALCONY_ORBIT.minPolarAngle : isMap?0:0.08}
      mouseButtons={mouseButtons}
      touches={touches}
    />
    {isMobile&&isBalcony&&!paused&&!reduced&&<Suspense fallback={null}>
      <GyroController controls={controlsRef} view={cameraPreset} seq={cameraSeq} driver={gyro}/>
    </Suspense>}</>
  );
}
