import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balconyEntrySlot } from '../lib/balcony';
import { getSeasonSolarPresets } from '../lib/solar';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data } from '../types';
import { BalconyHud } from './BalconyHud';
import { PlotInspectorCard } from './PlotInspectorCard';

const load = (id: string): Project1961Data => JSON.parse(readFileSync(resolve('public', 'data', `project${id}-architecture.json`), 'utf8'));
const p1961 = load('1961'), p1960 = load('1960');
const twin = p1961.plots.find((p) => p.plot === '1')!;
const first = twin.apartments[0];
const secondBuilding = twin.buildings[1];
const top = twin.apartments.find((a) => a.building === secondBuilding.code && a.floor === secondBuilding.floors)!;

it('resolves a real west-facing slot in the active building, preserving an explicit choice', () => {
  const slots = [{ ...top, id: 'east', primary_aspect: 'E', floor: top.floor + 1 }, ...twin.apartments];
  expect(balconyEntrySlot(slots, secondBuilding.code, first.id)).toBe(top);
  expect(balconyEntrySlot(slots, first.building, first.id)).toBe(first);
  expect(balconyEntrySlot([slots[0]], secondBuilding.code, null)).toBeUndefined();
});

describe('balcony & inspector without a scene renderer', () => {
  let host: HTMLDivElement, root: Root;
  const mount = (mobile = true) => act(() => root.render(h(StrictMode, null,
    h(BalconyHud, { p1961: { ...p1961, plots: [...p1961.plots, ...p1960.plots] } }),
    h(PlotInspectorCard, { p1961, p1960, isMobile: mobile }),
  )));
  const button = (name: string) => {
    const b = [...host.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
    if (!b) throw new Error(`Missing button: ${name}`);
    return b;
  };
  const click = (b: HTMLElement) => act(() => b.click());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useAppStore.setState({ ...useAppStore.getInitialState(), selectedPlot: twin.plot, lang: 'en', chooserOpen: false, season: 'winter' });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useAppStore.setState(useAppStore.getInitialState());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('enters sunset from a collapsed peek on the chosen twin, turns in place, and steps floors without turning back', () => {
    mount();
    const handle = button('Plot details · Plot 1');
    const details = document.getElementById(handle.getAttribute('aria-controls')!)!;
    expect(details.hidden).toBe(true);
    click(handle);
    expect(details.hidden).toBe(false);
    click(button(secondBuilding.name_en));
    click(handle);
    expect(details.hidden).toBe(true);
    click(button('Sunset View'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: top.id, cameraPreset: 'balcony_west', sunHour: getSeasonSolarPresets('winter').sunset });
    expect(host.querySelector('.balcony-eye')?.textContent).toContain(top.balcony_world_3js[1].toFixed(1));
    click(button('Carmel · look east from this balcony'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: top.id, cameraPreset: 'balcony_east' });
    click(button('Floor Down'));
    const lower = twin.apartments.find((a) => a.id === useAppStore.getState().selectedAptId);
    expect(lower).toMatchObject({ building: top.building, floor: top.floor - 1 });
    expect(useAppStore.getState().cameraPreset).toBe('balcony_east');
    click(button('Exit Balcony View'));
    expect(document.activeElement).toBe(button('Sunset View'));
  });

  it('keeps current lighting and explicit floor when entering on desktop, and expires the first-entry hint at 3s', () => {
    mount(false);
    click(button(first.label_en));
    const hour = useAppStore.getState().sunHour;
    click(button('Balcony View'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: first.id, cameraPreset: 'balcony_west', sunHour: hour });
    act(() => vi.advanceTimersByTime(2999));
    expect(host.textContent).toContain('Drag to look around');
    act(() => vi.advanceTimersByTime(1));
    expect(host.textContent).not.toContain('Drag to look around');
  });

  it('dismisses the hint on a pointer drag, not a hover, and does not repeat it on re-entry', () => {
    mount();
    click(button('Balcony View'));
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { buttons: 0 })); });
    expect(host.textContent).toContain('Drag to look around');
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 })); });
    expect(host.textContent).not.toContain('Drag to look around');
    click(button('Exit Balcony View'));
    click(button('Balcony View'));
    expect(host.textContent).not.toContain('Drag to look around');
  });

  it('keeps direct sunset/day switching and the full lighting menu accessible from the same deck', () => {
    useAppStore.getState().setLightingMood('day');
    mount();
    click(button('Balcony View'));
    const apt = useAppStore.getState().selectedAptId;
    click(button('Switch to sunset light'));
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('winter').sunset);
    click(button('Switch to daylight'));
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('winter').day);
    click(host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Dusk');
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: apt, cameraPreset: 'balcony_west' });
  });
});
