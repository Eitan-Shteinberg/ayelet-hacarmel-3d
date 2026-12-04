import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { useAppStore } from '../store/useAppStore';
import type { Language } from '../types';
import { photos } from '../lib/photoReferences';

// Keep the app, actual native-dialog component and scene settings; there's no renderer.
vi.mock('../scene/SceneCanvas', () => ({SceneCanvas: () => null}));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',() => ({matches:true,addEventListener:()=>{},removeEventListener:()=>{}}));
  vi.stubGlobal('fetch',async (url:string) => new Response(readFileSync(resolve('public','data',url.split('/').pop()!),'utf8')));
  Object.defineProperties(HTMLDialogElement.prototype,{
    showModal:{configurable:true,value(this:HTMLDialogElement){this.open=true;}},
    close:{configurable:true,value(this:HTMLDialogElement){this.open=false;}},
  });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype,'close');
  useAppStore.setState(useAppStore.getInitialState()); vi.unstubAllGlobals();
});
it.each(['en','he'] as Language[])('loads only the selected licensed image on explicit opt-in and returns to the same %s view', async lang => {
  useAppStore.setState({lang,chooserOpen:false,nearbyEnabled:false,toolsOpen:true,toolsTab:'layers',
    cameraPreset:'overview',selectedPlot:'16',visibilityMode:'hazy',terrainMode:'proposed',season:'winter',sunHour:15});
  const before=useAppStore.getState(),host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
  try {
    await act(async () => root.render(h(App)));
    const opener=host.querySelector<HTMLButtonElement>('#photo-study-open')!;
    expect(host.querySelector('img')).toBeNull();
    await act(async () => {opener.focus();opener.click(); await import('./PhotoComparison');});
    const dialog=host.querySelector<HTMLDialogElement>('dialog.photo-study[open]')!;
    expect(dialog.dir).toBe(lang==='en'?'ltr':'rtl');
    const initially=dialog.querySelector<HTMLImageElement>('img')!;
    expect(initially.getAttribute('src')).toContain(photos[0].image);
    expect(dialog.textContent).toContain(photos[0].author);
    const west=dialog.querySelectorAll<HTMLButtonElement>('[role="group"]')[0].querySelectorAll('button')[1];
    act(() => west.click());
    expect(dialog.querySelector('img')?.getAttribute('src')).toContain(photos[1].image);
    expect(dialog.textContent).toContain('Hanay');
    expect(dialog.querySelector('.photo-credit a[href="https://creativecommons.org/licenses/by-sa/3.0/"]')).not.toBeNull();
    const tint=dialog.querySelectorAll<HTMLButtonElement>('details button')[1];
    act(() => tint.click());
    act(() => {dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));});
    expect(host.querySelector('dialog.photo-study')).toBeNull(); expect(document.activeElement).toBe(opener);
    expect(useAppStore.getState()).toMatchObject({cameraPreset:before.cameraPreset,cameraSeq:before.cameraSeq,sunHour:15,
      visibilityMode:before.visibilityMode,terrainMode:before.terrainMode,season:before.season,selectedPlot:'16',toolsOpen:true});
  } finally {act(() => root.unmount());host.remove();}
});
