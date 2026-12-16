import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {act, createElement, type ComponentProps} from 'react';
import {createRoot} from 'react-dom/client';
import {SceneCanvas} from '../scene/SceneCanvas';
import {useAppStore} from '../store/useAppStore';
import {CanvasRecovery} from '../components/SceneRecovery';
import {useExploration} from '../store/exploration';

// Exercise the outer scene contract without creating a renderer or a GPU context.
let cannotCreate=false;
vi.mock('@react-three/fiber', async original => ({
  ...await original<typeof import('@react-three/fiber')>(),
  Canvas:({ref,dpr}:{ref:(el:HTMLCanvasElement|null)=>void; dpr:number[]}) => {
    if(cannotCreate) throw new Error('Renderer configuration rejected');
    return createElement('canvas',{ref,'data-dpr':dpr.join(',')});
  },
}));
const prior = Object.getOwnPropertyDescriptor(navigator,'connection');
beforeEach(() => {
  const saved = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)});
});
afterEach(() => {
  if(prior) Object.defineProperty(navigator,'connection',prior); else Reflect.deleteProperty(navigator,'connection');
  useAppStore.setState(useAppStore.getInitialState());
  history.replaceState(null,'','/'); vi.unstubAllGlobals();
});

it.each(['creation','loss'])('offers the static journey after renderer %s on the panorama and clears it after retry',failure=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const host=document.createElement('div'),root=createRoot(host),original=useExploration.getState();
  const err=vi.spyOn(console,'error').mockImplementation(()=>{}),warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  useAppStore.setState({lang:'en'});useExploration.setState({enabled:true,panorama:true});
  const scene=createElement(SceneCanvas,{isMobile:true,exploring:true} as ComponentProps<typeof SceneCanvas>);
  try {
    cannotCreate=failure==='creation';
    act(()=>root.render(createElement(CanvasRecovery,{children:scene})));
    if(failure==='loss') {
      expect(useExploration.getState().noRenderer).toBe(false);
      act(()=>host.querySelector('canvas')!.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
    }
    expect(useExploration.getState().noRenderer).toBe(true);
    expect(host.textContent).toContain('Read the stops');cannotCreate=false;
    act(()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Retry 3D')!.click());
    expect(host.querySelector('canvas')).not.toBeNull();expect(useExploration.getState().noRenderer).toBe(false);
  } finally {cannotCreate=false;act(()=>root.unmount());useExploration.setState(original);err.mockRestore();warn.mockRestore();}
});

it.each([
  [{saveData:true},'',false], [{effectiveType:'slow-2g'},'',true], [{effectiveType:'2g'},'',true], [{saveData:true},'?sat=1',true],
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

it('honors a legacy link without saving it, and persists only a direct change across entries',async () => {
  Object.defineProperty(navigator,'connection',{configurable:true,value:{saveData:true}});
  localStorage.setItem('ayelet-satellite-v1','1');
  const boot = async(path:string) => {
    history.replaceState(null,'',path); vi.resetModules();
    return (await import('../store/useAppStore')).useAppStore.getState();
  };
  expect(await boot('/')).toMatchObject({satelliteOverlay:true,aerialOrigin:'saved'});
  const linked = await boot('/?explore=1&sat=0#ridge');
  expect(linked).toMatchObject({satelliteOverlay:false,aerialOrigin:'link'});
  expect(localStorage.getItem('ayelet-satellite-v1')).toBe('1');
  linked.setSatelliteOverlay(true);
  expect(location.search+location.hash).toBe('?explore=1&sat=1#ridge');
  (await boot('/?project=1960')).setSatelliteOverlay(false);
  expect(await boot('/?project=1961')).toMatchObject({satelliteOverlay:false,aerialOrigin:'saved'});
  expect(await boot('/?sat=1')).toMatchObject({satelliteOverlay:true,aerialOrigin:'link'});
  expect(localStorage.getItem('ayelet-satellite-v1')).toBe('0');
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
