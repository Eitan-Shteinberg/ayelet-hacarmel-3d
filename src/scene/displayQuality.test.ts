import {act,createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {Clock,DirectionalLight,PerspectiveCamera,Vector3} from 'three';
import {afterEach,expect,it,vi} from 'vitest';
import {ResolutionBudget} from './displayQuality';
import {FlightShadow,installShadow,ScenicQuality} from './ScenicRendering';
import {fitSunShadow} from '../lib/shadow';
import {computeSolarPosition} from '../lib/solar';
import {useFlightGuide,type FlightFix} from '../store/flightGuide';
import {useDrone} from '../store/drone';
import type {SceneMetadata} from '../types';

const clock=new Clock(false);
const state={
  frameloop:'always',setFrameloop:(v:string)=>{state.frameloop=v;clock.start();},
  clock,viewport:{dpr:1.5},setDpr:(v:number)=>{state.viewport.dpr=v;},
  camera:new PerspectiveCamera(),invalidate:vi.fn(),
};
const get=()=>state;
let frame:(s:typeof state,dt:number)=>void;
vi.mock('@react-three/fiber',()=>({useThree:(f:(s:{get:typeof get})=>unknown)=>f({get}),useFrame:(cb:typeof frame)=>{frame=cb;}}));
afterEach(()=>{
  useDrone.setState(useDrone.getInitialState());useFlightGuide.getState().close();
  vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
});

it('avoids intentional idle/hidden gaps as FPS samples and recovers gradually within the device cap',()=>{
  const q=new ResolutionBudget();let dpr=1.5;
  const run=(n:number,dt:number,busy:boolean)=>{for(let i=0;i<n;i++) dpr=q.sample(dt,busy,dpr,1.5,true);};
  run(300,.1,false);expect(dpr).toBe(1.5);run(20,.05,true);expect(dpr).toBe(1.25);
  run(60,.05,true);expect(dpr).toBe(1);run(240,1/60,true);expect(dpr).toBeGreaterThan(1);
  run(1000,1/60,true);expect(dpr).toBe(1.5);
});

it('wakes stills without a self-invalidating loop, stops hidden ticks, restores flight cadence, time and DPR on exit',()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers();vi.stubGlobal('devicePixelRatio',2);
  const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
  state.frameloop='always';state.viewport.dpr=1.5;clock.elapsedTime=26;state.invalidate.mockClear();
  const root=createRoot(document.createElement('div'));
  const onDensity=vi.fn();
  const draw=(flight:boolean)=>act(()=>root.render(h(ScenicQuality,{mobile:true,flight,onDensity})));
  try {
    draw(false);expect(clock.elapsedTime).toBe(26);expect(state.frameloop).toBe('demand');
    frame(state,1/60);vi.advanceTimersByTime(600);
    const before=state.invalidate.mock.calls.length;frame(state,.1);expect(state.invalidate).toHaveBeenCalledTimes(before);
    vi.advanceTimersByTime(1000);expect(state.invalidate.mock.calls.length-before).toBe(10);
    hidden.mockReturnValue(true);document.dispatchEvent(new Event('visibilitychange'));
    state.invalidate.mockClear();vi.advanceTimersByTime(1000);expect(state.invalidate).not.toHaveBeenCalled();
    draw(true);expect(state.frameloop).toBe('demand');
    hidden.mockReturnValue(false);document.dispatchEvent(new Event('visibilitychange'));
    expect(state.frameloop).toBe('always');expect(clock.elapsedTime).toBe(26);
    window.dispatchEvent(new Event('pagehide'));expect(state.frameloop).toBe('demand');
    state.invalidate.mockClear();vi.advanceTimersByTime(60000);expect(state.invalidate).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pageshow'));expect(state.frameloop).toBe('always');
    expect(state.invalidate).toHaveBeenCalled();expect(clock.elapsedTime).toBe(26);
    for(let i=0;i<40;i++)frame(state,.05);
    expect(state.viewport.dpr).toBe(1);expect(onDensity).toHaveBeenLastCalledWith(1);
    act(()=>useDrone.getState().setPaused(true));expect(state.frameloop).toBe('demand');
    vi.advanceTimersByTime(2000);frame(state,.1);
    expect(state.viewport.dpr).toBe(1.5);expect(onDensity).toHaveBeenLastCalledWith(null);
    act(()=>useDrone.getState().setPaused(false));expect(state.frameloop).toBe('always');
  } finally {act(()=>root.unmount());}
  expect(state.viewport.dpr).toBe(1.5);expect(state.frameloop).toBe('always');expect(clock.elapsedTime).toBe(26);
  state.invalidate.mockClear();vi.advanceTimersByTime(2500);window.dispatchEvent(new Event('keydown'));
  expect(state.invalidate).not.toHaveBeenCalled();
});

it('moves a single, hysteretic flight shadow frustum along the chart and restores the original project fit',()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const solar=computeSolarPosition('equinox',12), light=new DirectionalLight(),resolution=1024;
  const crest={bounds_local:[1990,-3280,7150,3320],peak_m:542} as SceneMetadata['terrain']['carmel_crest'];
  const project=fitSunShadow([new Vector3(2,147,32),new Vector3(72,119,-210)],solar.direction,resolution,crest);
  installShadow(light,project,resolution);
  const root=createRoot(document.createElement('div'));
  const at=(x:number,y:number)=>{
    useFlightGuide.setState({fix:{position:[x,y,-220]} as FlightFix});
    useDrone.setState({telemetry:{status:'flying',height:80,heading:270,speed:0,distance:0}});
    frame(state,.2);
  };
  try {
    act(()=>root.render(h(FlightShadow,{light,solar,resolution,crest,project})));
    at(-1443,162);const held=light.position.clone(), update=vi.spyOn(light.shadow.camera,'updateProjectionMatrix');
    at(-1442,162);at(-1425,162.2);expect(update).not.toHaveBeenCalled();
    at(-1375,161);expect(update).toHaveBeenCalledTimes(1);expect(light.position.distanceTo(held)).toBeGreaterThan(30);
    light.shadow.updateMatrices(light);
    for(const y of [81,161])expect(Math.max(...new Vector3(-1375,y,-220).project(light.shadow.camera).toArray().map(Math.abs))).toBeLessThan(1);
    expect(light.shadow.mapSize.toArray()).toEqual([1024,1024]);
  } finally {act(()=>root.unmount());}
  expect(light.position.toArray()).toEqual(project.eye.toArray());expect(light.target.position.toArray()).toEqual(project.target.toArray());
  expect(light.shadow.camera.left).toBe(-project.width/2);
});
