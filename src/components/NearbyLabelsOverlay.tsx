import { memo, useCallback, type RefObject } from 'react';
import { Landmark, MapPin, Signpost, Waypoints } from 'lucide-react';
import { nameOf, nearbyViewAllowed, placeFilters, type NearbyDirectory, type NearbyPlace } from '../lib/nearby';
import { useAppStore } from '../store/useAppStore';
import type { Language } from '../types';
import './nearbyLabels.css';

type LabelRefs = RefObject<Map<string,HTMLButtonElement>>;
const icons = { street:Signpost, landmark:Landmark, entrance:Waypoints, destination:MapPin };

const PlaceButton = memo(function PlaceButton({p,lang,labelRefs,selected,hovered}: {
  p: NearbyPlace; lang: Language; labelRefs: LabelRefs; selected: boolean; hovered: boolean;
}) {
  const register = useCallback((el: HTMLButtonElement | null) => {
    if (el) labelRefs.current.set(p.id,el);
    else labelRefs.current.delete(p.id);
  },[p.id,labelRefs]);
  const highlight = () => useAppStore.getState().setHoveredPlace(p.id);
  const release = () => {
    const state = useAppStore.getState();
    if (state.hoveredPlaceId===p.id) state.setHoveredPlace(null);
  };
  const Icon = icons[p.kind];
  let text = nameOf(p,lang);
  if (p.status==='planned' && !/planned|מתוכנן/i.test(text)) text += lang==='he' ? ' (מתוכנן)' : ' (planned)';
  return <button type="button" className="nearby-scene-label" id={`nearby-label-${p.id}`}
    ref={register} data-kind={p.kind} data-planned={p.status==='planned'} data-highlight={hovered || selected}
    aria-pressed={selected} aria-haspopup="dialog" aria-controls="nearby-panel" aria-hidden="true" tabIndex={-1}
    title={text} onFocus={highlight} onBlur={release}
    onPointerEnter={e => { if (e.pointerType !== 'touch') highlight(); }}
    onPointerLeave={e => { if (document.activeElement!==e.currentTarget) release(); }}
    onClick={event => {
      event.stopPropagation();
      const state = useAppStore.getState();
      state.setSelectedPlace(p.id); state.openNearby('label');
    }}>
    <Icon aria-hidden="true" size={13} strokeWidth={1.7}/><bdi>{text}</bdi>
  </button>;
});

export function NearbyLabelsOverlay({directory,labelRefs}: {directory: NearbyDirectory; labelRefs: LabelRefs}) {
  const lang = useAppStore(s => s.lang), filter = useAppStore(s => s.nearbyFilter);
  const selected = useAppStore(s => s.selectedPlaceId), hovered = useAppStore(s => s.hoveredPlaceId);
  const enabled = useAppStore(s => s.nearbyEnabled && nearbyViewAllowed(s));
  if (!enabled) return null;
  return <div role="group" className="nearby-scene-labels" dir={lang==='he' ? 'rtl' : 'ltr'}
    aria-label={lang==='he' ? 'שמות מקומות בסביבה' : 'Nearby place labels'}>
    {[...directory.places,...directory.planned_streets].filter(p => p.in_model &&
      (filter==='all' || placeFilters[p.kind]===filter)).map(p =>
      <PlaceButton key={p.id} p={p} lang={lang} labelRefs={labelRefs} selected={selected===p.id} hovered={hovered===p.id}/>)}
  </div>;
}
