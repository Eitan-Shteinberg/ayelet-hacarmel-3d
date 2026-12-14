import {act,createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {CanvasRecovery,LayerRecovery} from './SceneRecovery';
import {useSceneAsset} from '../lib/useSceneAsset';
import {useAppStore} from '../store/useAppStore';

afterEach(()=>{useAppStore.setState(useAppStore.getInitialState());vi.unstubAllGlobals();vi.restoreAllMocks();});

it('offers the 2D plot panel and in-place 3D retry when canvas initialization fails',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.spyOn(console,'warn').mockImplementation(()=>{});
  const host=document.createElement('div'),root=createRoot(host,{onCaughtError:()=>{}});
  useAppStore.setState({lang:'en',toolsOpen:false});let fail=true;
  function Canvas(){if(fail)throw Error('WebGL unavailable');return h('span',null,'3D restored');}
  try{
    await act(async()=>root.render(h(CanvasRecovery,{children:h(Canvas)})));
    const buttons=host.querySelectorAll('button');await act(async()=>buttons[0].click());
    expect(useAppStore.getState()).toMatchObject({toolsOpen:true,toolsTab:'plots'});
    fail=false;await act(async()=>buttons[1].click());
    expect(host.textContent).toBe('3D restored');
  }finally{act(()=>root.unmount());}
});

it('names failed geometry and retries just that source; a missing layer is never an empty success',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.spyOn(console,'warn').mockImplementation(()=>{});
  const fetcher=vi.fn().mockResolvedValueOnce(new Response(null,{status:404})).mockResolvedValueOnce(new Response('[42]'));
  vi.stubGlobal('fetch',fetcher);useAppStore.setState({lang:'en'});
  const host=document.createElement('div'),root=createRoot(host);
  function Layers(){const v=useSceneAsset<number[]>('osm-buildings.json',true);return h('div',null,h('output',null,v?.[0]??'missing'),h(LayerRecovery));}
  try{
    await act(async()=>root.render(h(Layers)));expect(host.querySelector('output')?.textContent).toBe('missing');
    const button=host.querySelector('button')!;expect(button.textContent).toContain('osm-buildings.json');
    await act(async()=>button.click());expect(host.querySelector('output')?.textContent).toBe('42');
    expect(host.querySelector('.layer-recovery')).toBeNull();expect(fetcher).toHaveBeenCalledTimes(2);
  }finally{act(()=>root.unmount());}
});
