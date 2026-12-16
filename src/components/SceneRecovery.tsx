import {Component, useEffect, useState, type ReactNode} from 'react';
import {useSceneIssues} from '../lib/sceneIssues';
import {useAppStore} from '../store/useAppStore';
import {useDrone} from '../store/drone';
import {useFlightGuide} from '../store/flightGuide';
import {openSurface,showProjects,useExploration} from '../store/exploration';

class CanvasBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error:Error){console.warn('3D view unavailable',error);}
  render(){return this.state.failed?this.props.fallback:this.props.children;}
}
export function ScenicBoundary({children,onBack,he}:{children:ReactNode;onBack:()=>void;he:boolean}){
  return <CanvasBoundary fallback={<section className="scenic-received" role="alert">
    <strong>{he?'כלי הסיור לא נטען':'The exploration panel could not load'}</strong>
    <button onClick={onBack}>{he?'חזרה למבט הקודם':'Back to the previous view'}</button>
    <button onClick={()=>location.reload()}>{he?'טעינה מחדש':'Reload app'}</button>
  </section>}>{children}</CanvasBoundary>;
}

export function CanvasRecovery({children}:{children:ReactNode}){
  const [generation,retry]=useState(0);
  return <CanvasBoundary key={generation} fallback={<RendererUnavailable retry={()=>retry(n=>n+1)}/>}>{children}</CanvasBoundary>;
}

export function RendererUnavailable({retry,recoverFlight=false}:{retry:()=>void;recoverFlight?:boolean}){
  const he=useAppStore(s=>s.lang==='he');
  const flying=useDrone(s=>s.active);
  const exploring=useExploration(s=>s.enabled);
  const parked=useFlightGuide(s=>recoverFlight&&s.enabled)&&flying;
  useEffect(()=>{
    useExploration.setState({noRenderer:true});
    return ()=>useExploration.setState({noRenderer:false});
  },[]);
  useEffect(()=>{if(flying&&!parked)useDrone.getState().fail();},[flying,parked]);
  return <section className="scene-fallback ux-surface" aria-live="polite">
    <strong>{he?'התצוגה התלת־ממדית אינה זמינה':'3D view unavailable'}</strong>
    <p>{parked?(he?'הטיסה נעצרה. נסו לשחזר את התצוגה כדי לחזור לאותו מבט.':'Flight is stopped. Retry 3D to recover your viewpoint.'):
      (he?'אפשר לעיין במגרשים ובחישובי הים והשמש גם בלי תלת־ממד.':'You can still browse the plots and their precomputed water and sun studies.')}</p>
    <button type="button" onClick={()=>{if(parked)useDrone.getState().exit();const s=useAppStore.getState();if(s.cameraPreset.startsWith('balcony'))s.exitBalcony();if(exploring)showProjects();else s.setToolsTab('plots');}}>
      {he?'עיון במגרשים ללא תלת־ממד':'Browse plots in 2D'}</button>
    <button type="button" onClick={retry}>{he?'ניסיון נוסף בתלת־ממד':'Retry 3D'}</button>
    {exploring&&<div className="scenic-fallback-actions"><button onClick={()=>openSurface('places')}>{he?'מדריך המקומות':'Place directory'}</button>
      <button onClick={()=>openSurface('stops')}>{he?'קריאת התחנות':'Read the stops'}</button>
      <button onClick={()=>openSurface('notes')}>{he?'יומן שטח':'Field Notes'}</button>
      <button lang={he?'en':'he'} onClick={useAppStore.getState().toggleLang}>{he?'English':'עברית'}</button></div>}
  </section>;
}

export function LayerRecovery(){
  const layers=useSceneIssues(s=>s.layers),he=useAppStore(s=>s.lang==='he');
  if(!layers.size)return null;
  return <aside className="layer-recovery ux-surface" aria-live="polite">
    <strong>{he?'חסרות שכבות בתצוגה החיה':'Layers missing from the live view'}</strong>
    <p>{he?'הדירוג המחושב מראש לא השתנה.':'The precomputed ratings have not changed.'}</p>
    {[...layers].map(([file,retry])=><button type="button" key={file} onClick={retry}>{he?'ניסיון נוסף':'Retry'} · <bdi>{file}</bdi></button>)}
  </aside>;
}
