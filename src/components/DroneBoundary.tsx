import {Component,type ReactNode} from 'react';
import {useDrone} from '../store/drone';
import {useCloseRequest} from '../lib/useCloseRequest';

/** Optional pilot UI and renderer chunks must never take down the normal explorer. */
export class DroneBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error:Error){console.warn('Virtual drone unavailable',error);useDrone.getState().fail();}
  render(){return this.state.failed?null:this.props.children;}
}

export function DroneStarting({he}:{he:boolean}){
  const exit=useDrone(s=>s.exit);
  useCloseRequest(true,exit);
  return <div className="drone-load-message ux-surface" onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();exit();}
  }}>
    <span role="status">{he?'הכנת הרחפן…':'Preparing drone…'}</span>{' '}
    <button type="button" autoFocus onClick={exit}>{he?'יציאה':'Exit'}</button>
  </div>;
}
