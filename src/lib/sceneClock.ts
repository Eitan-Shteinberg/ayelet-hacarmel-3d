import { useEffect } from 'react';
import { decodeUrlState, encodeUrlState } from './geo';
import { readCameraPose, type CameraPose } from './cameraPose';
import { nearbyViewAllowed, type NearbyDirectory } from './nearby';
import { openedNearbyGuide, sharedCatalogSelection, useAppStore } from '../store/useAppStore';
import { useReducedMotion } from './devicePreferences';

type SceneState = ReturnType<typeof useAppStore.getState>;

function sharePin(s: SceneState, retainIncoming: boolean) {
  const pin = s.selectedPlaceId ?? (retainIncoming ? s.pendingSharedPin?.id : null);
  return pin && s.nearbyEnabled && nearbyViewAllowed(s) ? pin : null;
}

export function resolveSharedPin(directory: NearbyDirectory | null) {
  const s = useAppStore.getState(), pin = s.pendingSharedPin;
  if (!pin) return;
  if (!s.nearbyEnabled || !nearbyViewAllowed(s)) useAppStore.setState({ pendingSharedPin:null });
  else if (directory) {
    const known = directory.places.some(p => p.id === pin.id) || directory.planned_streets.some(p => p.id === pin.id);
    useAppStore.setState({ pendingSharedPin:null, selectedPlaceId:known ? pin.id : null,
      ...(known && pin.guideOpen && !s.nearbyPanelOpen && openedNearbyGuide(s,'share')) });
  }
}

export function shareQuery(s: SceneState, pose?: CameraPose, retainIncoming = false) {
  return encodeUrlState({ lang: s.lang, project: s.activeProject, plot: s.selectedPlot, ...sharedCatalogSelection(s),
    view: s.cameraPreset, pose, pin: sharePin(s, retainIncoming), category:s.nearbyEnabled ? s.nearbyFilter : undefined,
    guideOpen:s.nearbyPanelOpen || (retainIncoming && s.pendingSharedPin?.guideOpen),
    pace:s.travelPace,
    layers:s.layers, approvedNearby:s.approvedNearby, futureSightlineRisk:s.futureSightlineRisk,
    section:s.sectionEnabled ? {id:s.sectionId, z:s.sectionZ} : undefined,
    terrain: s.terrainMode, style: s.visualStyle, satelliteOverlay: s.aerialPreference === 'auto' ? undefined : s.satelliteOverlay,
    explicitAerial:s.aerialPreference === 'on',
    plan: s.planMode, season: s.season, hour: s.sunHour, visibilityMode: s.visibilityMode,
    nearbyEnabled: s.nearbyEnabled });
}

export type CopyViewResult = { status:'copied' | 'manual'; url:string } | { status:'unavailable' };

function withRollout(location:Location,search:string) {
  const rollout=new URLSearchParams(location.search).get('explore');
  if(rollout==='0'||rollout==='1'){
    const q=new URLSearchParams(search);q.set('explore',rollout);return `?${q}`;
  }
  return search;
}
function replaceQuery(location: Location, history: History, search: string) {
  if (search === location.search) return;
  // Embeds can disallow address-bar changes; the generated link remains usable.
  try { history.replaceState(history.state, '', location.pathname + search + location.hash); } catch { /* optional */ }
}

export async function copyViewLink(): Promise<CopyViewResult> {
  if (useAppStore.getState().catalogLinkStatus !== 'ready') return {status:'unavailable'};
  const pose = readCameraPose();
  if (!pose) return {status:'unavailable'};
  const s = useAppStore.getState();
  if (s.sunsetPlayback === 'playing') s.toggleSunsetPlayback();
  const url = new URL(window.location.pathname, window.location.origin);
  url.search = withRollout(window.location,shareQuery(useAppStore.getState(), pose));
  replaceQuery(window.location, window.history, url.search);
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url.href);
      return {status:'copied', url:url.href};
    }
  } catch { /* Present the exact same URL for manual copying. */ }
  return {status:'manual', url:url.href};
}

/** Skip all transient playback frames; on pause/selection the settled share URL is written once. */
export function syncShareUrl(s: SceneState, location: Location, history: History, pose?: CameraPose) {
  if (s.catalogLinkStatus !== 'ready' || s.chooserOpen || s.sunsetPlayback === 'playing') return;
  replaceQuery(location, history, withRollout(location,shareQuery(s, pose, true)));
}

export function useSceneClock(suspended = false, preserveAddress = false) {
  const reduced = useReducedMotion();
  const playing = useAppStore(s => s.sunsetPlayback === 'playing');
  useEffect(() => {
    if(preserveAddress)return;
    const sync = (s: SceneState, pose?: CameraPose) => syncShareUrl(s, window.location, window.history, pose);
    // Keep an explicit inbound snapshot intact across startup and StrictMode remounts.
    sync(useAppStore.getState(), decodeUrlState(window.location.search).pose);
    // Compass/hover and per-frame sunlight changes are not navigation events.
    return useAppStore.subscribe((s, prev) => {
      if (s.catalogLinkStatus !== 'ready') return;
      if (prev.catalogLinkStatus !== 'ready') {sync(s, s.pendingSharedPose ?? undefined); return;}
      const navigated = s.cameraSeq !== prev.cameraSeq || s.activeProject !== prev.activeProject ||
        s.selectedPlot !== prev.selectedPlot || s.selectedAptId !== prev.selectedAptId || s.focusPoint !== prev.focusPoint ||
        s.cameraAction !== prev.cameraAction || s.sectionZ !== prev.sectionZ || s.terrainMode !== prev.terrainMode;
      if (s.pendingSharedPose && navigated) useAppStore.setState({pendingSharedPose:null});
      if (s.sunsetPlayback === 'playing') return;
      const pinChanged = (s.selectedPlaceId !== prev.selectedPlaceId || s.pendingSharedPin !== prev.pendingSharedPin) &&
        sharePin(s, true) !== sharePin(prev, true);
      const guideChanged = s.nearbyPanelOpen !== prev.nearbyPanelOpen && !!sharePin(s, true);
      const recordsChanged = s.approvedNearby !== prev.approvedNearby || s.futureSightlineRisk !== prev.futureSightlineRisk;
      const imageryChanged = s.aerialPreference !== prev.aerialPreference || s.satelliteOverlay !== prev.satelliteOverlay;
      const slotsChanged = s.comparisonSlots !== prev.comparisonSlots;
      if (s.chooserOpen !== prev.chooserOpen || s.sunsetPlayback !== prev.sunsetPlayback ||
          s.lang !== prev.lang || s.activeProject !== prev.activeProject || s.selectedPlot !== prev.selectedPlot ||
          s.selectedAptId !== prev.selectedAptId || s.cameraSeq !== prev.cameraSeq || s.cameraPreset !== prev.cameraPreset || s.terrainMode !== prev.terrainMode ||
          s.visualStyle !== prev.visualStyle || imageryChanged ||
          s.visibilityMode !== prev.visibilityMode || s.nearbyEnabled !== prev.nearbyEnabled || s.nearbyFilter !== prev.nearbyFilter || pinChanged || guideChanged ||
          recordsChanged || slotsChanged || s.layers !== prev.layers || s.sectionEnabled !== prev.sectionEnabled || s.sectionId !== prev.sectionId ||
          s.sectionZ !== prev.sectionZ || s.travelPace !== prev.travelPace || s.selectedBuildingCode !== prev.selectedBuildingCode ||
          s.planMode !== prev.planMode || s.season !== prev.season || s.sunHour !== prev.sunHour) {
        const keepPose = !navigated && (recordsChanged || imageryChanged || pinChanged || guideChanged || (prev.pendingSharedPin && !s.pendingSharedPin));
        const pose = !navigated && slotsChanged && s.planMode === prev.planMode
          ? s.pendingSharedPose ?? readCameraPose() ?? decodeUrlState(window.location.search).pose
          : keepPose ? decodeUrlState(window.location.search).pose : undefined;
        sync(s, pose);
      }
    });
  }, [preserveAddress]);
  useEffect(() => {
    if (playing && reduced) { useAppStore.setState({sunsetPlayback:'paused'}); return; }
    if (!playing || suspended) return;
    let frame: number, last = performance.now();
    const tick = (now: number) => {
      if (now-last >= 1000/24) {
        useAppStore.getState().advanceSunsetPlayback(now-last);
        last = now;
      }
      if (useAppStore.getState().sunsetPlayback === 'playing') frame = requestAnimationFrame(tick);
    };
    const pauseHidden = () => {
      const state = useAppStore.getState();
      if (document.hidden && state.sunsetPlayback === 'playing') state.toggleSunsetPlayback();
    };
    frame = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', pauseHidden);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', pauseHidden); };
  }, [playing, suspended, reduced]);
}
