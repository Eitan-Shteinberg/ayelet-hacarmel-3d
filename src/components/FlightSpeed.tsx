import type {KeyboardEvent} from 'react';
import {Minus,Plus} from 'lucide-react';
import {useAppStore} from '../store/useAppStore';
import {useDrone} from '../store/drone';

export function handleSpeedKey(e:KeyboardEvent) {
  const {code,key}=e;
  const direction=key==='+'||key==='='||code==='Equal'||code==='NumpadAdd'?1:
    key==='-'||code==='Minus'||code==='NumpadSubtract'?-1:0;
  if(!direction&&code!=='Digit1'&&code!=='Numpad1')return false;
  e.preventDefault();
  if(!e.repeat){const d=useDrone.getState();if(direction)d.adjustSpeed(direction);else d.resetSpeed();}
  return true;
}

export function FlightSpeed() {
  const he=useAppStore(s=>s.lang==='he'),n=useDrone(s=>s.speedMultiplier);
  const reset=he?'איפוס למהירות רגילה':'Reset to normal speed',value=n<100000?String(n):n.toExponential(1);
  return <div id="flight-speed" className="flight-speed-control drone-panel" role="group" aria-label={he?'מהירות טיסה':'Flight speed'}>
    <span className="flight-speed-caption">{he?'מהירות טיסה':'Flight speed'}<small>{he?'לחצו + להאצה':'Tap + to fly faster'}</small></span>
    <div dir="ltr">
      <button id="flight-slower" type="button" aria-label={he?'הפחתת מהירות':'Decrease speed'} aria-keyshortcuts="-" disabled={n<=1}
        onClick={()=>useDrone.getState().adjustSpeed(-1)}><Minus aria-hidden="true"/></button>
      <button id="flight-speed-reset" type="button" title={reset} aria-label={`${reset} · ${value}×`} aria-keyshortcuts="1"
        onClick={()=>useDrone.getState().resetSpeed()}><bdi aria-live="polite" aria-atomic="true">{value}×</bdi></button>
      <button id="flight-faster" type="button" aria-label={he?'הגברת מהירות':'Increase speed'} aria-keyshortcuts="Plus" disabled={!Number.isFinite(n*2)}
        onClick={()=>useDrone.getState().adjustSpeed(1)}><Plus aria-hidden="true"/></button>
    </div>
  </div>;
}
