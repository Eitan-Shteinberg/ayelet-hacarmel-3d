import {useDrone} from '../store/drone';
import {useFlightGuide} from '../store/flightGuide';

type Activity='away'|'back'|'resize';
const listeners=new Set<(event:Activity)=>void>();
let away=false,remove:(()=>void)|undefined;
export const pageIsAway=()=>away||(typeof document!=='undefined'&&document.hidden);

/** Automatic interruptions stop motion, not the user's session. `paused` belongs
 * to an explicit pause or open sheet; it must not be latched or cleared here. */
export function stopInterruptedFlight() {
  const d=useDrone.getState();if(!d.active)return;
  const g=useFlightGuide.getState();
  if(g.enabled&&g.fix&&!g.reason){
    const manual=!d.paused&&g.mode==='manual'&&g.action?.kind!=='resume'&&g.action?.kind!=='orbit';
    const kind=manual?'takeover':'pause';
    if(g.action?.kind!==kind)g.send({kind});
  }
  d.brake();
}

export function watchPageActivity(fn:(event:Activity)=>void) {
  listeners.add(fn);
  if(!remove&&typeof document!=='undefined'){
    const win=typeof window==='undefined'?undefined:window;
    const notify=(event:Activity)=>{for(const observer of listeners)observer(event);};
    const park=()=>{if(!away){away=true;stopInterruptedFlight();notify('away');}};
    const back=()=>{if(away&&!document.hidden){away=false;notify('back');}};
    const visibility=()=>{if(document.hidden)park();else back();};
    const resize=()=>{if(!away&&!document.hidden){stopInterruptedFlight();notify('resize');}};
    const freshKey=(e:KeyboardEvent)=>{if(!e.repeat)back();};
    win?.addEventListener('blur',park);win?.addEventListener('pagehide',park);
    win?.addEventListener('pageshow',back);win?.addEventListener('focus',back);
    // Some mobile webviews never send focus after waking. Only a *new* contact
    // or key may wake input; a late pointermove or key repeat cannot do so.
    win?.addEventListener('pointerdown',back,true);win?.addEventListener('keydown',freshKey,true);
    win?.addEventListener('resize',resize);win?.addEventListener('orientationchange',resize);
    win?.visualViewport?.addEventListener?.('resize',resize);
    document.addEventListener('visibilitychange',visibility);document.addEventListener('freeze',park);document.addEventListener('resume',back);
    remove=()=>{
      win?.removeEventListener('blur',park);win?.removeEventListener('pagehide',park);
      win?.removeEventListener('pageshow',back);win?.removeEventListener('focus',back);
      win?.removeEventListener('pointerdown',back,true);win?.removeEventListener('keydown',freshKey,true);
      win?.removeEventListener('resize',resize);win?.removeEventListener('orientationchange',resize);
      win?.visualViewport?.removeEventListener?.('resize',resize);
      document.removeEventListener('visibilitychange',visibility);document.removeEventListener('freeze',park);document.removeEventListener('resume',back);
      away=false;remove=undefined;
    };
    visibility();
  }
  return ()=>{listeners.delete(fn);if(!listeners.size)remove?.();};
}
