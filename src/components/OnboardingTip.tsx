import { MousePointer2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function OnboardingTip({isMobile}:{isMobile:boolean}){
  const he=useAppStore(s=>s.lang==='he');
  const hidden=useAppStore(s=>s.onboardingDismissed||s.chooserOpen||s.toolsOpen||s.nearbyPanelOpen||s.helpOpen||
    s.provenanceOpen||!!s.selectedPlot||s.cameraPreset.startsWith('balcony'));
  const pan=useAppStore(s=>s.cameraPreset==='overview'||s.dragMode==='pan');
  if(hidden)return null;
  return <aside className="explore-tip ux-surface" data-nearby-reserve="" aria-label={he?'טיפ לסיור':'Exploring tip'}>
    <MousePointer2 size={17} aria-hidden="true"/><span>{he
      ? `${pan?'גררו להזזה':'גררו לסיבוב'} · ${isMobile?'צבטו לזום · הקישו על בניין בפרויקט':'גללו לזום · לחצו על בניין בפרויקט'}`
      : `Drag to ${pan?'pan':'rotate'} · ${isMobile?'pinch to zoom · tap a project building':'scroll to zoom · click a project building'}`}</span>
    <button type="button" aria-label={he?'סגירת הטיפ':'Dismiss tip'} onClick={()=>useAppStore.getState().dismissOnboarding()}><X size={16} aria-hidden="true"/></button>
  </aside>;
}
