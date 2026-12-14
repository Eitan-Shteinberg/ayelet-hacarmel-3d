import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { PerspectiveCamera } from 'three';
import { expect,it,vi } from 'vitest';
import { PlotBadgesOverlay } from '../components/PlotBadgesOverlay';
import { useAppStore } from '../store/useAppStore';
import type { PlotBadge } from '../types';
import { PlotBadgesProjector } from './ContextLayers';

type Frame={camera:PerspectiveCamera;clock:{elapsedTime:number};size:{width:number;height:number;left:number;top:number}};
let next:(f:Frame)=>void;
vi.mock('@react-three/fiber',async original=>({...await original<typeof import('@react-three/fiber')>(),useFrame:(f:typeof next)=>{next=f;}}));

it('projects at the exact canvas offset; a focused hit wins conflicts but never projects through a panel',()=>{
  const original=useAppStore.getState();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
  const camera=new PerspectiveCamera(60,1,.1,500);
  camera.position.set(0,0,100);camera.lookAt(0,0,0);
  const state={camera,size:{width:320,height:320,left:20,top:15},clock:{elapsedTime:0}};
  const badges:PlotBadge[]=[['1',0],['3',1],['4',26]].map(([id,x])=>({
    plot:String(id),group:'lottery_1961',units:8,prototype:'sample',pos_3js:[Number(x),0,0]}));
  const elMapRef={current:new Map<string,HTMLDivElement>()};
  const tick=()=>{state.clock.elapsedTime+=.12;act(()=>next(state));};
  try{
    useAppStore.setState({selectedPlot:'3',activeProject:'1961',cameraPreset:'focus_1961',visualStyle:'concept',terrainMode:'proposed',
      chooserOpen:false,layers:{...original.layers,p1961:true,plotBadges:true}});
    act(()=>root.render(<><PlotBadgesOverlay badges={badges} elMapRef={elMapRef}/><PlotBadgesProjector badges={badges} elMapRef={elMapRef}/></>));
    for(const el of elMapRef.current.values())Object.defineProperties(el,{offsetWidth:{get:()=>52},offsetHeight:{get:()=>44}});
    tick();
    const [a,b,c]=['1','3','4'].map(id=>elMapRef.current.get(id)!);
    expect(a.style.visibility).toBe('hidden');expect(b.style.visibility).toBe('visible');expect(c.style.visibility).toBe('visible');
    expect(b.style.transform).toBe('translate3d(182.8px,175.0px,0) translate(-50%,-50%)');
    act(()=>b.querySelector('button')!.focus());act(()=>useAppStore.setState({selectedPlot:'1'}));tick();
    expect(b.style.visibility).toBe('visible');expect(a.style.visibility).toBe('hidden');
    const sidebar=host.appendChild(document.createElement('aside'));
    sidebar.setAttribute('data-nearby-reserve','');sidebar.getBoundingClientRect=()=>new DOMRect(135,30,70,200);
    tick();expect(b.style.visibility).toBe('hidden');expect(a.style.visibility).toBe('hidden');expect(c.style.visibility).toBe('visible');
    camera.lookAt(0,0,200);tick();expect(c.style.visibility).toBe('hidden');
  }finally{act(()=>root.unmount());host.remove();useAppStore.setState(original);vi.unstubAllGlobals();}
});
