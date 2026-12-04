import { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getSeasonSolarPresets } from '../lib/solar';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data, SceneMetadata } from '../types';
import { NavigationHud } from './NavigationHud';
import { PlotQuickBar } from './PlotQuickBar';
import { TopBar } from './TopBar';
import { ToolsDrawer } from './ToolsDrawer';
import { WelcomeChooser } from './WelcomeChooser';

const [p1961, p1960] = ['1961', '1960'].map(id => JSON.parse(readFileSync(
  resolve('public', 'data', `project${id}-architecture.json`), 'utf8')) as Project1961Data);
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  useAppStore.setState({ ...useAppStore.getInitialState(), lang: 'en', chooserOpen: false });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('steps on a click and glides only while a desktop altitude button is held', () => {
  vi.useFakeTimers();
  const draw = (isMobile: boolean) => act(() => root.render(h(NavigationHud, { isMobile })));
  draw(false);
  const up = host.querySelector<HTMLButtonElement>('[aria-keyshortcuts="R"]')!;
  const down = host.querySelector<HTMLButtonElement>('[aria-keyshortcuts="F"]')!;
  const pointer = (button: HTMLElement, type: string) => {
    const e = new MouseEvent(type, { bubbles: true, button: 0, detail: 1 });
    Object.defineProperties(e, { pointerId: { value: 1 }, isPrimary: { value: true } });
    act(() => { button.dispatchEvent(e); });
  };
  pointer(up, 'pointerdown'); pointer(up, 'pointerup'); pointer(up, 'click');
  expect(useAppStore.getState().cameraAction?.type).toBe('altitudeUp');
  const seq = useAppStore.getState().cameraAction?.seq;
  pointer(down, 'pointerdown');
  act(() => vi.advanceTimersByTime(250));
  expect(useAppStore.getState().altitudeHold).toBe(-1);
  pointer(down, 'pointerup'); pointer(down, 'click');
  expect(useAppStore.getState().altitudeHold).toBe(0);
  expect(useAppStore.getState().cameraAction?.seq).toBe(seq);
  for (const cancel of ['pointercancel', 'pointerout', 'lostpointercapture']) {
    pointer(up, 'pointerdown'); pointer(up, cancel);
    act(() => vi.advanceTimersByTime(400));
    expect(useAppStore.getState().altitudeHold).toBe(0);
  }
  pointer(down, 'pointerdown'); act(() => vi.advanceTimersByTime(300));
  draw(true); // Resizing or entering balcony POV unmounts and releases the hold.
  expect(host.querySelector('[aria-keyshortcuts="F"]')).toBeNull();
  expect(useAppStore.getState().altitudeHold).toBe(0);
  draw(false);
  act(() => useAppStore.setState({ lang: 'he', helpOpen: true }));
  expect(host.querySelector('[aria-label="הגבהת גובה (R)"]')).not.toBeNull();
  expect(host.textContent).toContain('R / F');
});

it.each(['en', 'he'] as const)('exposes all three mobile views and traverses all 17 plot buttons in %s', (lang) => {
  useAppStore.setState({ lang, activeProject: 'both' });
  vi.stubGlobal('innerWidth', 390);
  act(() => root.render(h(Fragment, null,
    h(TopBar, { isMobile: true, onCopyShareUrl: async () => true }),
    h(PlotQuickBar, { isMobile: true, p1961, p1960 }))));
  const views = host.querySelectorAll<HTMLButtonElement>('header nav button');
  expect(views).toHaveLength(3);
  for (const [index, preset] of ['west_uphill', 'overview', 'street3_eye'].entries()) {
    act(() => views[index].click());
    expect(useAppStore.getState().cameraPreset).toBe(preset);
    expect(views[index].getAttribute('aria-pressed')).toBe('true');
  }
  const plots = host.querySelectorAll<HTMLButtonElement>('.plot-rail [role="group"] button');
  expect(plots).toHaveLength(17);
  const key = (name: string) => document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name }));
  plots[0].focus();
  key(lang === 'he' ? 'ArrowLeft' : 'ArrowRight');
  expect(document.activeElement).toBe(plots[1]);
  key('End');
  expect(document.activeElement).toBe(plots[16]);
  act(() => plots[16].click());
  expect(useAppStore.getState().selectedPlot).toBe(p1960.plots.at(-1)?.plot);
});

it('keeps global navigation out of both balcony perspectives, even on desktop', () => {
  const meta = JSON.parse(readFileSync(resolve('public', 'data', 'scene-metadata.json'), 'utf8')) as SceneMetadata;
  useAppStore.setState({ toolsOpen: true });
  act(() => root.render(h(Fragment, null,
    h(TopBar, { isMobile: false, onCopyShareUrl: async () => true }),
    h(NavigationHud, { isMobile: false }),
    h(ToolsDrawer, { isMobile: false, meta }),
    h(PlotQuickBar, { isMobile: false, p1961, p1960 }))));
  expect(host.querySelector('header')).not.toBeNull();
  for (const cameraPreset of ['balcony_west', 'balcony_east'] as const) {
    act(() => useAppStore.getState().setCameraPreset(cameraPreset));
    expect(host.querySelector('button')).toBeNull();
  }
});

it('launches sunset as a secondary action without replacing any project choice', () => {
  // jsdom does not implement native dialog top-layer behavior.
  const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true; },
  });
  try {
    useAppStore.setState({ chooserOpen: true, activeProject: '1960' });
    act(() => root.render(h(Fragment, null, h(WelcomeChooser),
      h(TopBar, { isMobile: true, onCopyShareUrl: async () => true }))));
    const dialog = host.querySelector('dialog[open]')!;
    expect(dialog.querySelectorAll('.project-choices button')).toHaveLength(3);
    const launch = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent.includes('sunset'))!;
    act(() => launch.click());
    const { activeProject, sunHour, season, chooserOpen, selectedAptId } = useAppStore.getState();
    expect([activeProject, chooserOpen, selectedAptId]).toEqual(['both', false, null]);
    expect(sunHour).toBe(getSeasonSolarPresets(season).sunset);
    expect(document.activeElement).toBe(host.querySelector('button[aria-label="Choose project"]'));
  } finally {
    if (original) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  }
});

it('announces success only after copying, with an address-bar fallback on failure', async () => {
  const copy = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  act(() => root.render(h(TopBar, { isMobile: true, onCopyShareUrl: copy })));
  const share = host.querySelector<HTMLButtonElement>('button[aria-label="Copy view link"]')!;
  await act(async () => share.click());
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Copy the link from the address bar.');
  await act(async () => share.click());
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Link copied');
});
