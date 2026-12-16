import { createContext, useSyncExternalStore } from 'react';

export const ScenicDisplay = createContext(false);
const hidden = () => typeof document !== 'undefined' && document.hidden;
const watch = (notify:()=>void) => {
  if(typeof document==='undefined') return ()=>{};
  document.addEventListener('visibilitychange',notify);
  return ()=>document.removeEventListener('visibilitychange',notify);
};
export const usePageHidden = () => useSyncExternalStore(watch,hidden,()=>false);

/** Adjust only pixel count, never simulation time. Deliberately idle/hidden frames aren't samples. */
export class ResolutionBudget {
  private seconds=0;
  private frames=0;
  private good=0;
  sample(dt:number, active:boolean, current:number, cap:number, mobile:boolean) {
    if(!active || !(dt>0) || dt>.25) {
      this.seconds=this.frames=this.good=0;
      return current;
    }
    this.seconds+=dt; this.frames++;
    if(this.seconds<1) return current;
    const average=this.seconds/this.frames, budget=1/(mobile ? 30 : 60);
    this.seconds=this.frames=0;
    if(average>budget*1.22) {
      this.good=0;
      return Math.max(1,current-.25);
    }
    this.good=average<budget*1.08 ? this.good+1 : 0;
    if(this.good<4) return current;
    this.good=0;
    return Math.min(cap,current+.125);
  }
}

/** Demand stills retain a bounded wake-up for async assets, camera settling and the sea. */
export function scenicCadence(flightRunning:boolean, pageHidden:boolean, reduce:boolean) {
  return pageHidden ? {loop:'demand' as const, tick:0} : flightRunning ?
    {loop:'always' as const, tick:0} : {loop:'demand' as const, tick:reduce ? 400 : 100};
}
