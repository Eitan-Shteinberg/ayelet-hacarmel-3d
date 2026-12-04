import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LightingPill } from '../components/LightingPill';
import { AnalysisTab } from '../components/AnalysisTab';
import { shareQuery, useSceneClock } from './sceneClock';
import { decodeUrlState, encodeUrlState } from './geo';
import { sunStudyReference } from './terrainHorizon';
import { useAppStore } from '../store/useAppStore';

const initial = useAppStore.getState();
afterEach(() => {
  useAppStore.setState(initial);
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});
function Controls() { useSceneClock(); return <><LightingPill /><AnalysisTab meta={{ sections: [] }}/></>; }

it('round-trips an opt-in hazy link and restores clear for legacy or invalid inputs', async () => {
  expect(encodeUrlState({ visibilityMode: 'clear' })).toBe('');
  expect(decodeUrlState('?vis=storm').visibilityMode).toBeUndefined();
  for (const [query, expected] of [['?vis=hazy', 'hazy'], ['?project=both&vis=hazy', 'hazy'], ['?project=both&vis=storm','clear'], ['?project=both', 'clear']]) {
    window.history.replaceState(null, '', query);
    vi.resetModules();
    const restored = (await import('../store/useAppStore')).useAppStore.getState();
    expect(restored.visibilityMode).toBe(expected);
    expect(shareQuery(restored)).toContain('project=both');
    expect(new URLSearchParams(shareQuery(restored)).get('vis')).toBe(expected === 'clear' ? null : 'hazy');
  }
});

it('keeps both bilingual controls, address bar and copied link in sync without promising an unmeasured sunrise', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  useAppStore.setState({ chooserOpen: false, lang: 'en', terrainSunStudy: null, visibilityMode: 'clear' });
  try {
    act(() => root.render(<Controls />));
    act(() => host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
    const groups = document.querySelectorAll('[role="group"][aria-label="Atmospheric visibility"]');
    expect(groups).toHaveLength(2);
    const [analysis,pill] = [...groups].map(g => g.querySelectorAll('button'));
    expect([...analysis].map(b => b.textContent)).toEqual(['Clear','Coastal haze']);
    expect(document.body.textContent).toContain('Morning terrain-sun estimate unavailable');
    expect(document.body.textContent).not.toContain('First direct sun');
    act(() => pill[1].click());
    expect(analysis[1].getAttribute('aria-pressed')).toBe('true');
    expect(new URLSearchParams(location.search).get('vis')).toBe('hazy');
    expect(shareQuery(useAppStore.getState())).toBe(location.search);
    act(() => useAppStore.getState().setLang('he'));
    expect([...groups].every(el => el.getAttribute('aria-label') === 'ראות באוויר')).toBe(true);
    act(() => analysis[0].click());
    expect(pill[0].getAttribute('aria-pressed')).toBe('true');
    expect(new URLSearchParams(location.search).has('vis')).toBe(false);
    expect(shareQuery(useAppStore.getState())).toBe(location.search);
  } finally { act(() => root.unmount()); host.remove(); }
});

it('distinguishes morning ridge shade from a western or below-horizon sun and withholds stale receiver results', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const host = document.body.lastElementChild!;
  useAppStore.setState({ lang: 'en', sunHour: 7, season: 'equinox', terrainMode: 'proposed' });
  const state = useAppStore.getState();
  state.setTerrainSunStudy({
    reference: sunStudyReference(state), season: 'equinox', firstHour: 7.5,
    receiver: { kind: 'site', x: 26, z: 58 }, profile: { firstBearing: 60, angles: new Float64Array(121).fill(20) },
  });
  try {
    act(() => root.render(<AnalysisTab meta={{ sections: [] }}/>));
    expect(host.textContent).toContain('≈07:30');
    expect(host.textContent).toContain('Sun behind the modeled ridge');
    for (const hour of [5,17]) {
      act(() => state.setSunHour(hour));
      expect(host.textContent).not.toContain('the modeled ridge');
      expect(host.textContent).toContain('≈07:30');
    }
    act(() => state.setTerrainMode('existing'));
    expect(host.textContent).not.toContain('≈07:30');
    expect(host.textContent).toContain('unavailable');
  } finally { act(() => root.unmount()); host.remove(); }
});
