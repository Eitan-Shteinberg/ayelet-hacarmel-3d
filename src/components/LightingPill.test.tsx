import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useAppStore } from '../store/useAppStore';
import { getSeasonSolarPresets } from '../lib/solar';
import { LightingPill } from './LightingPill';
import { SunTimeline } from './SunTimeline';

const initial = useAppStore.getState();
afterEach(() => {
  useAppStore.setState(initial);
  vi.unstubAllGlobals();
});

it('provides a one-tap balcony toggle and a keyboard-dismissable lighting chooser', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useAppStore.setState({ lang: 'en', season: 'summer', sunHour: 13.5, cameraPreset: 'balcony_west' });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    act(() => root.render(<LightingPill compact />));
    const [toggle, more] = host.querySelectorAll('button');
    act(() => toggle.click());
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('summer').sunset);
    act(() => toggle.click());
    expect(useAppStore.getState().sunHour).toBe(13.5);
    act(() => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(more.getAttribute('aria-controls')!)!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.querySelectorAll('.lighting-choice')).toHaveLength(4);
    expect(panel.querySelectorAll('[aria-label="Atmospheric visibility"] button')).toHaveLength(2);
    expect(document.activeElement?.textContent).toContain('Day');
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
    expect(useAppStore.getState().cameraPreset).toBe('balcony_west');
    act(() => more.click());
    const dusk = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(btn => btn.textContent?.includes('Dusk'))!;
    act(() => dusk.click());
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('summer').dusk);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally { act(() => root.unmount()); host.remove(); }
});

it('opens the desktop timeline from balcony lighting, scrubs without moving the eye, and restores focus',()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  useAppStore.setState({lang:'en',cameraPreset:'balcony_west',season:'winter',selectedPlot:'16',selectedAptId:'slot'});
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host),state=useAppStore.getState;
  const seq=state().cameraSeq;
  try{
    act(()=>root.render(<><LightingPill compact/><SunTimeline/></>));
    const menu=host.querySelector<HTMLButtonElement>('button[aria-haspopup=dialog]')!;
    act(()=>menu.click());act(()=>document.querySelector<HTMLButtonElement>('.timeline-launch')!.click());
    const timeline=host.querySelector('.sun-timeline')!, knob=timeline.querySelector('input')!;
    expect(document.activeElement).toBe(knob);
    const choose=(text:string)=>act(()=>[...timeline.querySelectorAll('button')].find(b=>b.textContent===text)!.click());
    choose('Summer');choose('Sunset');expect(state().sunHour).toBe(getSeasonSolarPresets('summer').sunset);
    act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(knob,'14.75');knob.dispatchEvent(new Event('input',{bubbles:true}));});
    expect(state()).toMatchObject({sunHour:14.75,cameraSeq:seq,cameraPreset:'balcony_west',selectedAptId:'slot'});
    act(()=>{knob.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));});
    expect(host.querySelector('.sun-timeline')).toBeNull();expect(document.activeElement).toBe(menu);
  }finally{act(()=>root.unmount());host.remove();}
});
