import {afterEach, expect, it, vi} from 'vitest';
import {act, createElement, type ComponentProps} from 'react';
import {createRoot} from 'react-dom/client';
import {SceneCanvas} from '../scene/SceneCanvas';
import {useAppStore} from '../store/useAppStore';

// Exercise the outer scene contract without creating a renderer or a GPU context.
vi.mock('@react-three/fiber', async original => ({
  ...await original<typeof import('@react-three/fiber')>(),
  Canvas:({ref,dpr}:{ref:(el:HTMLCanvasElement|null)=>void; dpr:number[]}) => createElement('canvas',{ref,'data-dpr':dpr.join(',')}),
}));
const prior = Object.getOwnPropertyDescriptor(navigator,'connection');
afterEach(() => {
  if(prior) Object.defineProperty(navigator,'connection',prior); else Reflect.deleteProperty(navigator,'connection');
  useAppStore.setState(useAppStore.getInitialState());
  history.replaceState(null,'','/'); vi.unstubAllGlobals();
});

it.each([
  [{saveData:true},'',false], [{effectiveType:'slow-2g'},'',false], [{effectiveType:'2g'},'?sat=1',true],
  [{effectiveType:'4g'},'',true], [{effectiveType:'4g'},'?sat=0',false],
] as const)('chooses an initial imagery policy for %o %s',async (connection,search,enabled) => {
  Object.defineProperty(navigator,'connection',{configurable:true,value:connection});
  history.replaceState(null,'','/'+search); vi.resetModules();
  const {useAppStore:store}=await import('../store/useAppStore');
  expect(store.getState().satelliteOverlay).toBe(enabled);
  const {shareQuery}=await import('./sceneClock');
  expect(new URLSearchParams(shareQuery(store.getState())).get('sat')).toBe(new URLSearchParams(search).get('sat'));
  store.getState().setSatelliteOverlay(true);
  expect(new URLSearchParams(shareQuery(store.getState())).get('sat')).toBe('1');
});

it('labels the actual canvas and lowers mobile pixel density on a constrained connection', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const network=Object.assign(new EventTarget(),{saveData:true});
  Object.defineProperty(navigator,'connection',{configurable:true,value:network});
  const host=document.createElement('div'), root=createRoot(host);
  const canvas=()=>host.querySelector('canvas[role="img"]')!;
  const draw=(isMobile:boolean) => act(() => root.render(createElement(SceneCanvas,{isMobile} as ComponentProps<typeof SceneCanvas>)));
  try {
    useAppStore.setState({lang:'en'}); draw(true);
    expect(canvas().getAttribute('aria-label')).toContain('Press H'); expect(canvas().getAttribute('data-dpr')).toBe('1,1.25');
    act(() => {network.saveData=false; network.dispatchEvent(new Event('change')); useAppStore.getState().setLang('he');});
    expect(canvas().getAttribute('aria-label')).toContain('מקש H'); expect(canvas().getAttribute('data-dpr')).toBe('1,1.5');
    draw(false); expect(canvas().getAttribute('data-dpr')).toBe('1,2');
  } finally {act(() => root.unmount());}
});
