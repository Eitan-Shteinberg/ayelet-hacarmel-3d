import { useEffect } from 'react';
import { encodeUrlState } from './geo';
import { useAppStore } from '../store/useAppStore';

type SceneState = ReturnType<typeof useAppStore.getState>;

export function shareQuery(s: SceneState, includeNearby = false) {
  return encodeUrlState({ lang: s.lang, project: s.activeProject, plot: s.selectedPlot, apt: s.selectedAptId,
    view: s.cameraPreset, terrain: s.terrainMode, style: s.visualStyle, satelliteOverlay: s.satelliteOverlay,
    plan: s.planMode, season: s.season, hour: s.sunHour, visibilityMode: s.visibilityMode,
    nearbyEnabled: includeNearby && s.nearbyEnabled });
}

/** Skip all transient playback frames; on pause/selection the settled share URL is written once. */
export function syncShareUrl(s: SceneState, location: Location, history: History) {
  if (s.chooserOpen || s.sunsetPlayback === 'playing') return;
  const search = shareQuery(s, new URLSearchParams(location.search).get('nearby') === '1');
  if (search !== location.search) history.replaceState(history.state, '', location.pathname + search + location.hash);
}

export function useSceneClock() {
  const playing = useAppStore(s => s.sunsetPlayback === 'playing');
  useEffect(() => {
    const sync = (s: SceneState) => syncShareUrl(s, window.location, window.history);
    sync(useAppStore.getState());
    // Compass/hover and per-frame sunlight changes are not navigation events.
    return useAppStore.subscribe((s, prev) => {
      if (s.sunsetPlayback === 'playing') return;
      if (s.chooserOpen !== prev.chooserOpen || s.sunsetPlayback !== prev.sunsetPlayback ||
          s.lang !== prev.lang || s.activeProject !== prev.activeProject || s.selectedPlot !== prev.selectedPlot ||
          s.selectedAptId !== prev.selectedAptId || s.cameraPreset !== prev.cameraPreset || s.terrainMode !== prev.terrainMode ||
          s.visualStyle !== prev.visualStyle || s.satelliteOverlay !== prev.satelliteOverlay ||
          s.visibilityMode !== prev.visibilityMode || s.nearbyEnabled !== prev.nearbyEnabled ||
          s.planMode !== prev.planMode || s.season !== prev.season || s.sunHour !== prev.sunHour) sync(s);
    });
  }, []);
  useEffect(() => {
    if (!playing) return;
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
  }, [playing]);
}
