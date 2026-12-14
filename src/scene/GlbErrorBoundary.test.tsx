import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {GlbAsset,GlbErrorBoundary} from './GlbErrorBoundary';
import {useSceneIssues} from '../lib/sceneIssues';

const {clear} = vi.hoisted(() => ({clear:vi.fn()}));
vi.mock('@react-three/drei', () => ({useGLTF:{clear}}));
beforeEach(() => {vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true); clear.mockReset();});
afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();});

it('evicts the rejected loader entry for this GLB before each bounded remount', () => {
  const url='/data/terrain-site-proposed.glb', cache=new Map<string,Error|null>();
  const host=document.createElement('div'), root=createRoot(host,{onCaughtError:()=>{}});
  let loads=0;
  clear.mockImplementation(key=>cache.delete(key));
  function Mesh() {
    if (!cache.has(url)) cache.set(url,++loads<=2?new Error(`Could not load ${url}: fetch for "${url}" responded with 503: Service Unavailable`):null);
    if (cache.get(url)) throw cache.get(url);
    return <span>terrain loaded</span>;
  }
  try {
    act(()=>root.render(<GlbErrorBoundary glbUrl={url}><Mesh/></GlbErrorBoundary>));
    for (const [ms, expected] of [[899,1],[1,2],[1999,2],[1,3]]) {
      act(()=>vi.advanceTimersByTime(ms)); expect(loads).toBe(expected);
    }
    expect(clear.mock.calls).toEqual([[url],[url]]);
    expect(host.textContent).toBe('terrain loaded');
  } finally {act(()=>root.unmount());}
});

it('does not retry a 404 and cancels pending retries when the terrain URL changes or unmounts', () => {
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  const root=createRoot(document.createElement('div'),{onCaughtError:()=>{}});
  function Failed({status}:{status:number}):never {throw new Error(`Could not load terrain: responded with ${status}: unavailable`);}
  const draw=(url:string,status:number)=>act(()=>root.render(<GlbErrorBoundary glbUrl={url}><Failed status={status}/></GlbErrorBoundary>));
  try {
    draw('existing.glb',503); expect(vi.getTimerCount()).toBe(1);
    draw('proposed.glb',404); act(()=>vi.runAllTimers());
    expect(clear).not.toHaveBeenCalled();
    expect(useSceneIssues.getState().layers.has('proposed.glb')).toBe(true);
    act(()=>useSceneIssues.getState().layers.get('proposed.glb')!());
    expect(clear.mock.calls).toEqual([['proposed.glb']]);
    draw('existing.glb',503); expect(vi.getTimerCount()).toBe(1);
  } finally {act(()=>root.unmount());}
  expect(vi.getTimerCount()).toBe(0);
});

it('allows a deliberate new request when a GLB stays suspended without throwing an error',async()=>{
  const deferred=new Promise<never>(()=>{}),url='/data/terrain-site-proposed.glb';
  const host=document.createElement('div'),root=createRoot(host);
  function Mesh({src}:{src:string}){if(src===url)throw deferred;return <span>{src}</span>;}
  try{
    await act(async()=>root.render(<GlbAsset url={url}>{src=><Mesh src={src}/>}</GlbAsset>));
    act(()=>vi.advanceTimersByTime(15_000));
    const retry=useSceneIssues.getState().layers.get('terrain-site-proposed.glb');
    expect(retry).toBeTypeOf('function');await act(async()=>retry!());
    expect(clear).toHaveBeenCalledWith(url);expect(host.textContent).toBe(`${url}?retry=1`);
    expect(useSceneIssues.getState().layers.size).toBe(0);
  }finally{act(()=>root.unmount());}
});
