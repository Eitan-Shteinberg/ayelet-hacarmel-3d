import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { getSeasonSolarPresets, SUNSET_PLAYBACK_MS } from './solar';
import { shareQuery, useSceneClock } from './sceneClock';
import { decodeUrlState } from './geo';
import { useAppStore } from '../store/useAppStore';

function Clock() { useSceneClock(); return null; }
const initial = useAppStore.getState();
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  useAppStore.setState(initial);
  window.history.replaceState(null, '', '/');
});

it('shares planning annotations without changing the legacy mask, the camera snapshot, or scientific evidence', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const legacy = '?layers=1023&pose=12,100,20,12,100,-30,54&view=overview&sat=0&nearby=0&lang=en';
  const old = decodeUrlState(legacy);
  expect(old.approvedNearby).toBeUndefined();
  for (const flag of ['0','true','2']) expect(decodeUrlState(`${legacy}&approved=${flag}`)).toEqual(old);
  for (const flag of ['0','true','2']) expect(decodeUrlState(`${legacy}&futrisk=${flag}`)).toEqual(old);
  expect(decodeUrlState('?layers=1024')).toEqual({});
  useAppStore.setState({layers:old.layers!,lang:'en',cameraPreset:'overview',chooserOpen:false,sightlineFrame:7,
    satelliteOverlay:false,aerialPreference:'off',nearbyEnabled:false});
  window.history.replaceState(null,'',legacy);
  const clock=createRoot(document.createElement('div')), get=useAppStore.getState;
  try {
    act(() => clock.render(<Clock />));
    const before=location.search;
    act(() => get().setFutureSightlineRisk(true));
    expect(decodeUrlState(location.search)).toEqual({...decodeUrlState(before),futureSightlineRisk:true});
    expect(shareQuery(get(),old.pose)).toBe(location.search);
    act(() => get().setFutureSightlineRisk(false));
    expect(location.search).toBe(before);
    act(() => get().setApprovedNearby(true));
    expect(decodeUrlState(location.search)).toEqual({...decodeUrlState(before),approvedNearby:true});
    act(() => get().setFutureSightlineRisk(true));
    expect(decodeUrlState(location.search)).toEqual({...decodeUrlState(before),approvedNearby:true,futureSightlineRisk:true});
    act(() => get().setSatelliteOverlay(true));
    expect(decodeUrlState(location.search)).toEqual({...decodeUrlState(before),satelliteOverlay:true,approvedNearby:true,futureSightlineRisk:true});
    act(() => get().setSatelliteOverlay(false));
    act(() => get().setFutureSightlineRisk(false));
    expect(decodeUrlState(location.search)).toEqual({...decodeUrlState(before),approvedNearby:true});
    expect(shareQuery(get(),old.pose)).toBe(location.search);
    expect(get().layers).toBe(old.layers);
    expect(get().sightlineFrame).toBe(7);
    act(() => { get().setFutureSightlineRisk(true); get().setApprovedNearby(false); });
    expect(get().futureSightlineRisk).toBe(false);
    expect(location.search).toBe(before);
  } finally {act(() => clock.unmount());}
});

it('pauses at the displayed time when reduced motion changes, but retains discrete solar presets', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const query = Object.assign(new EventTarget(), {matches:false});
  vi.stubGlobal('matchMedia', () => query);
  const frame = vi.fn(() => 1), cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', frame); vi.stubGlobal('cancelAnimationFrame', cancel);
  const clock = createRoot(document.createElement('div')), state=useAppStore.getState;
  try {
    act(() => {clock.render(<Clock />);});
    act(() => state().toggleSunsetPlayback());
    expect(frame).toHaveBeenCalledTimes(1);
    const hour=state().sunHour;
    act(() => {query.matches=true; query.dispatchEvent(new Event('change'));});
    expect(state().sunsetPlayback).toBe('paused'); expect(state().sunHour).toBe(hour);
    expect(cancel).toHaveBeenCalledWith(1);
    act(() => state().toggleSunsetPlayback()); expect(frame).toHaveBeenCalledTimes(1);
    act(() => state().setLightingMood('dusk'));
    expect(state().sunHour).toBe(getSeasonSolarPresets(state().season).dusk);
  } finally {act(() => clock.unmount());}
});

it('plays once in twelve seconds, pauses/resumes without a jump, and only shares settled times', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let now = 0, seq = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const run = (ms: number) => act(() => {
    const end = now + ms;
    while (now < end) {
      now += 50;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(cb => cb(now));
    }
  });
  const get = useAppStore.getState;
  useAppStore.setState({ chooserOpen: false, season: 'summer' });
  const clock = createRoot(document.createElement('div'));
  try {
    act(() => clock.render(<Clock />));
    const writes = vi.spyOn(window.history, 'replaceState');
    act(() => get().toggleSunsetPlayback());
    const start = get().sunHour;
    run(SUNSET_PLAYBACK_MS/2);
    const mid = get().sunHour;
    expect(mid).toBeGreaterThan(start);
    expect(writes).not.toHaveBeenCalled();
    act(() => get().toggleSunsetPlayback());
    expect(writes).toHaveBeenCalledTimes(1);
    expect(Number(new URLSearchParams(location.search).get('hour'))).toBeCloseTo(mid, 4);
    run(500);
    expect(get().sunHour).toBe(mid);
    act(() => get().toggleSunsetPlayback());
    expect(get().sunHour).toBe(mid);
    run(SUNSET_PLAYBACK_MS/2);
    expect(get().sunsetPlayback).toBe('idle');
    expect(get().sunHour).toBe(getSeasonSolarPresets('summer').dusk);
    expect(frames.size).toBe(0);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(Number(new URLSearchParams(location.search).get('hour'))).toBeGreaterThan(20);
  } finally { act(() => clock.unmount()); }
});

it('manual changes stop the sweep, and changing seasons keeps a selected sunset anchored to the sky', () => {
  const get = useAppStore.getState;
  get().toggleSunsetPlayback();
  get().setLightingMood('sunset');
  expect(get().sunsetPlayback).toBe('idle');
  get().setSeason('winter');
  expect(get().sunHour).toBe(getSeasonSolarPresets('winter').sunset);
  get().toggleSunsetPlayback();
  get().setSunHour(15.75);
  get().advanceSunsetPlayback(1000);
  expect(get().sunHour).toBe(15.75);
});

it('keeps Nearby and imagery opt-outs in sync in the address bar and copied link, even in zoning', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage',{setItem:vi.fn()});
  useAppStore.setState({ chooserOpen: false });
  const clock = createRoot(document.createElement('div'));
  try {
    act(() => clock.render(<Clock />));
    const state = useAppStore.getState;
    act(() => state().setNearbyEnabled(false));
    expect(new URLSearchParams(location.search).get('nearby')).toBe('0');
    expect(shareQuery(state())).toBe(location.search);
    act(() => { state().setSatelliteOverlay(false); state().setVisualStyle('zoning'); });
    expect(new URLSearchParams(location.search).get('sat')).toBe('0');
    expect(shareQuery(state())).toBe(location.search);
    act(() => { state().setVisualStyle('concept'); state().setSatelliteOverlay(true); state().setNearbyEnabled(true); });
    expect(new URLSearchParams(location.search).get('sat')).toBe('1'); // Keep a manual opt-in on a constrained receiver.
    expect(new URLSearchParams(location.search).has('nearby')).toBe(false);
    expect(shareQuery(state())).toBe(location.search);
  } finally { act(() => clock.unmount()); }
});
