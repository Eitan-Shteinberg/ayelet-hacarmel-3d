import {useCallback,useLayoutEffect,useMemo,useRef} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import {DirectionalLight,Quaternion,Vector3} from 'three';
import {useConstrainedConnection,useReducedMotion} from '../lib/devicePreferences';
import {fitFlightShadow,flightShadowAnchor,type fitSunShadow} from '../lib/shadow';
import type {SolarPosition3D} from '../lib/solar';
import {useDrone} from '../store/drone';
import {useFlightGuide} from '../store/flightGuide';
import type {SceneMetadata} from '../types';
import {ResolutionBudget,scenicCadence} from './displayQuality';
import {pageIsAway,watchPageActivity} from '../lib/flightLifecycle';

export function ScenicQuality({mobile,flight,onDensity}:{mobile:boolean;flight:boolean;onDensity:(value:number|null)=>void}) {
  const get=useThree(s=>s.get), limited=useConstrainedConnection(), reduced=useReducedMotion();
  const paused=useDrone(s=>s.paused), running=flight&&!paused;
  const cap=useCallback(()=>Math.max(1,Math.min(window.devicePixelRatio || 1,mobile ? limited ? 1.25 : 1.5 : 2)),[mobile,limited]);
  const budget=useMemo(()=>new ResolutionBudget(),[mobile,limited,running]);
  const wakeUntil=useRef(0);
  useLayoutEffect(()=>{
    const state=get(), original=state.frameloop;
    let timer:number|undefined;
    const changeLoop=(loop:typeof original)=>{
      // Fiber resets its elapsed clock when changing frame policy. Keep all clients' timestamps monotone.
      if(get().frameloop!==loop) {
        const elapsed=state.clock.elapsedTime;
        state.setFrameloop(loop); state.clock.elapsedTime=elapsed;
      }
    };
    const sync=()=>{
      clearInterval(timer);
      const {loop,tick}=scenicCadence(running,pageIsAway(),reduced);
      changeLoop(loop);
      if(pageIsAway()) return;
      const elapsed=state.clock.elapsedTime;
      state.clock.start(); state.clock.elapsedTime=elapsed;
      if(tick) timer=window.setInterval(state.invalidate,tick);
      state.invalidate();
    };
    const wake=()=>{
      if(!pageIsAway()){wakeUntil.current=performance.now()+350; state.invalidate();}
    };
    sync();
    const unwatch=watchPageActivity(event=>{if(event!=='resize')sync();else wake();});
    for(const ev of ['pointerdown','keydown','wheel']) window.addEventListener(ev,wake,{capture:true,passive:true});
    return ()=>{
      clearInterval(timer); unwatch();
      for(const ev of ['pointerdown','keydown','wheel']) window.removeEventListener(ev,wake,true);
      changeLoop(original); state.invalidate();
    };
  },[get,running,reduced]);
  useLayoutEffect(()=>()=>{const s=get();if(s.viewport.dpr!==cap()) s.setDpr(cap());onDensity(null);},[get,cap,onDensity]);
  const previous=useMemo(()=>({eye:new Vector3(Infinity,0,0),q:new Quaternion()}),[]);
  useFrame((state,dt)=>{
    if(pageIsAway()) return;
    if(!running && (previous.eye.distanceToSquared(state.camera.position)>1e-7 ||
      previous.q.angleTo(state.camera.quaternion)>1e-5)) {
      previous.eye.copy(state.camera.position);previous.q.copy(state.camera.quaternion);
      wakeUntil.current=performance.now()+250;
    }
    const now=performance.now(),busy=running || now<wakeUntil.current;
    if(busy && !running) state.invalidate();
    const ceiling=cap(),dpr=state.viewport.dpr;
    const sampled=budget.sample(dt,busy,dpr,ceiling,mobile);
    const next=!busy && now-wakeUntil.current>900 ? ceiling : Math.min(ceiling,sampled);
    if(next!==dpr) {
      state.setDpr(next);
      // Fiber also reconciles Canvas.dpr on a DOM-side render. Preserve the active budget there.
      onDensity(next<ceiling ? next : null);
    }
  });
  return null;
}

export function installShadow(light:DirectionalLight,shadow:ReturnType<typeof fitSunShadow>,resolution:number) {
  light.target.position.copy(shadow.target);
  light.target.updateMatrixWorld();
  light.position.copy(shadow.eye);
  light.updateMatrixWorld();
  Object.assign(light.shadow.camera, { left: -shadow.width/2, right: shadow.width/2,
    top: shadow.height/2, bottom: -shadow.height/2, near: shadow.near, far: shadow.far });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.bias = shadow.bias;
  light.shadow.normalBias = shadow.normalBias;
  light.shadow.mapSize.set(resolution, resolution);
  if (light.shadow.map && light.shadow.map.width !== resolution) {
    light.shadow.map.dispose();
    light.shadow.map = null;
  }
}

export function FlightShadow({light,solar,resolution,crest,project}:{light:DirectionalLight;solar:SolarPosition3D;
  resolution:number;crest:SceneMetadata['terrain']['carmel_crest'];project:ReturnType<typeof fitSunShadow>}) {
  const state=useMemo(()=>({anchor:null as ReturnType<typeof flightShadowAnchor>|null}),[solar,resolution,crest,project]);
  useLayoutEffect(()=>()=>installShadow(light,project,resolution),[light,project,resolution]);
  useFrame(()=>{
    const {fix}=useFlightGuide.getState(), {height}=useDrone.getState().telemetry;
    if(!fix || height===null) {
      if(state.anchor){installShadow(light,project,resolution);state.anchor=null;}
      return;
    }
    const next=flightShadowAnchor(state.anchor,fix.position,height);
    if(next===state.anchor) return;
    state.anchor=next;
    installShadow(light,fitFlightShadow(next,solar.direction,resolution,crest),resolution);
  });
  return null;
}
