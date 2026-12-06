import { MousePointer2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function OnboardingTip(){
  const he=useAppStore(s=>s.lang==='he');
  const hidden=useAppStore(s=>s.onboardingDismissed||s.chooserOpen||s.toolsOpen||s.nearbyPanelOpen||s.helpOpen||
    s.provenanceOpen||!!s.selectedPlot||s.cameraPreset.startsWith('balcony'));
  if(hidden)return null;
  return <aside className="explore-tip ux-surface" data-nearby-reserve="" aria-label={he?'טיפ לסיור':'Exploring tip'}>
    <MousePointer2 size={17} aria-hidden="true"/><span>{he?'בחרו בניין כדי לעיין בקומות ובמבט מהמרפסת.':'Select a building to explore floors and balcony views.'}</span>
    <button type="button" aria-label={he?'סגירת הטיפ':'Dismiss tip'} onClick={()=>useAppStore.getState().dismissOnboarding()}><X size={16} aria-hidden="true"/></button>
  </aside>;
}
