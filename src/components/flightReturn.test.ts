import {act,createElement as h,type ComponentProps} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {SceneCanvas} from '../scene/SceneCanvas';
import {useDrone} from '../store/drone';
import {useExploration} from '../store/exploration';
import {useFlightGuide,type FlightFix} from '../store/flightGuide';
import {useAppStore} from '../store/useAppStore';

vi.mock('@react-three/fiber',async original=>({...await original<typeof import('@react-three/fiber')>(),
  Canvas:({ref}:{ref:(c:HTMLCanvasElement|null)=>void})=>h('canvas',{ref})}));

it('preserves the parked visit after graphics loss and attempts one foreground recovery before offering manual retry',()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
  const el=document.body.appendChild(document.createElement('div')),root=createRoot(el);
  const d=useDrone.getState,g=useFlightGuide.getState,s=useAppStore.getState();
  const fix:FlightFix={position:[32,170,-20],home:[32,170,-20],heading:0,elevation:.2,eye:[32,172,-14],target:[32,150,-114],fov:48};
  useAppStore.setState({selectedPlot:'16',lang:'en'});useExploration.setState({enabled:true,panorama:true});
  d().enter();g().begin();g().publish({fix,mode:'tour',next:'ridge',stop:null,remaining:100,reason:null});
  const canvas=()=>el.querySelector('canvas'),cycle=()=>{
    hidden.mockReturnValue(true);act(()=>canvas()!.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
    expect(canvas()).toBeNull();expect(el.textContent).toContain('Flight is stopped');
    hidden.mockReturnValue(false);act(()=>document.dispatchEvent(new Event('visibilitychange')));
  };
  try{
    act(()=>root.render(h(SceneCanvas,{isMobile:true,exploring:true} as ComponentProps<typeof SceneCanvas>)));
    cycle();expect(canvas()).not.toBeNull();expect(g().fix).toBe(fix);expect(d().active).toBe(true);
    expect(g().action).toEqual({kind:'pause'});expect(d().paused).toBe(false);expect(useAppStore.getState().selectedPlot).toBe('16');
    cycle();expect(canvas()).toBeNull();
    act(()=>[...el.querySelectorAll('button')].find(b=>b.textContent==='Retry 3D')!.click());
    expect(canvas()).not.toBeNull();expect(g().fix).toBe(fix);
  }finally{act(()=>root.unmount());el.remove();d().exit();g().close();useAppStore.setState(s);
    useExploration.setState(useExploration.getInitialState());vi.restoreAllMocks();vi.unstubAllGlobals();}
});
