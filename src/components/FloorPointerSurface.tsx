import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApartmentSlot } from '../types';
import { t } from '../i18n/translations';
import { useAppStore } from '../store/useAppStore';
import { isSpacePanPress } from '../scene/spacePan';
import type { BuildingPick } from '../scene/buildingPickOwners';
import './floorPointer.css';
import {useDrone} from '../store/drone';
import {useExploration} from '../store/exploration';

type Point = Pick<MouseEvent, 'clientX' | 'clientY'>;
const sceneBlocked = (s: ReturnType<typeof useAppStore.getState>) =>
  useDrone.getState().active || s.cameraPreset.startsWith('balcony') || s.chooserOpen || s.provenanceOpen;

class FloorPointer {
  hover: BuildingPick | null = null;
  private press: { apt: BuildingPick; down: PointerEvent } | null = null;
  constructor(private display: (apt: BuildingPick | null) => void, private position: (p: Point) => void) {}

  over(apt: BuildingPick, e: PointerEvent) {
    if (e.buttons || e.pointerType === 'touch' || sceneBlocked(useAppStore.getState())) return;
    this.position(e);
    if (this.hover === apt) return;
    this.hover = apt;
    this.display(apt);
    useAppStore.getState().setHoveredApt(apt.id ?? null);
  }
  out(apt = this.hover) {
    if (!apt || this.hover !== apt) return;
    this.hover = null;
    this.display(null);
    const s = useAppStore.getState();
    if (s.hoveredAptId === apt.id) s.setHoveredApt(null);
  }
  down(apt: BuildingPick, e: PointerEvent) {
    if (e.button === 0 && e.isPrimary && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey &&
        !isSpacePanPress(e) && !sceneBlocked(useAppStore.getState())) this.press = { apt, down: e };
  }
  private moved(p: Point) {
    const down = this.press?.down;
    return down && Math.hypot(p.clientX-down.clientX, p.clientY-down.clientY) > (down.pointerType === 'touch' ? 12 : 6);
  }
  readonly move = (e: PointerEvent) => {
    if (this.press?.down.pointerId === e.pointerId && this.moved(e)) this.press = null;
  };
  click(apt: BuildingPick, e: MouseEvent) {
    const pick = this.press?.apt === apt && e.button === 0 && !this.moved(e) && !sceneBlocked(useAppStore.getState());
    this.reset();
    if (!pick) return;
    const s = useAppStore.getState();
    const visit=useExploration.getState();
    if(visit.panorama&&!visit.inspecting)useExploration.setState({panorama:false,surface:null});
    s.selectPlotFromScene(apt.plot, apt.id ?? null, apt.building);
  }
  readonly reset = () => { this.press = null; this.out(); };
}

const FloorPointerContext = createContext<FloorPointer | null>(null);
export const useFloorPointer = () => useContext(FloorPointerContext);
export function sameModeledFloor(a?: ApartmentSlot, b?: ApartmentSlot) {
  return !!a && !!b && a.plot === b.plot && a.building === b.building && a.floor === b.floor;
}

export function FloorPointerSurface({ children }: { children: ReactNode }) {
  const lang = useAppStore(s => s.lang);
  const [apt, setApt] = useState<BuildingPick | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const input = useMemo(() => new FloorPointer(setApt, p => {
    const el = tip.current;
    if (!el) return;
    const left = p.clientX < window.innerWidth / 2, below = p.clientY < window.innerHeight / 2;
    el.style.left = `${p.clientX + (left ? 12 : -12)}px`;
    el.style.top = `${p.clientY + (below ? 12 : -12)}px`;
    el.style.transform = `translate(${left ? 0 : '-100%'},${below ? 0 : '-100%'})`;
  }), []);
  useEffect(() => {
    const hidden = () => { if (document.hidden) input.reset(); };
    const unsubscribeFlight=useDrone.subscribe((s,prev)=>{if(s.active!==prev.active)input.reset();});
    const unsubscribe = useAppStore.subscribe((s, prev) => {
      if ((sceneBlocked(s) && !sceneBlocked(prev)) || s.planMode !== prev.planMode || s.layers !== prev.layers ||
          s.terrainMode !== prev.terrainMode || s.cameraSeq !== prev.cameraSeq || s.sectionZ !== prev.sectionZ) input.reset();
    });
    // Track maximum excursion even outside a mesh (or when a drag returns to its start).
    window.addEventListener('pointerdown', input.reset, true);
    window.addEventListener('pointermove', input.move, true);
    window.addEventListener('pointerup', input.move, true);
    window.addEventListener('pointercancel', input.reset, true);
    window.addEventListener('wheel', input.reset, { capture: true, passive: true });
    window.addEventListener('blur', input.reset);
    window.addEventListener('keydown', input.reset);
    window.addEventListener('resize', input.reset);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      unsubscribe();
      unsubscribeFlight();
      window.removeEventListener('pointerdown', input.reset, true);
      window.removeEventListener('pointermove', input.move, true);
      window.removeEventListener('pointerup', input.move, true);
      window.removeEventListener('pointercancel', input.reset, true);
      window.removeEventListener('wheel', input.reset, true);
      window.removeEventListener('blur', input.reset);
      window.removeEventListener('keydown', input.reset);
      window.removeEventListener('resize', input.reset);
      document.removeEventListener('visibilitychange', hidden);
      input.reset();
    };
  }, [input]);

  return <FloorPointerContext.Provider value={input}>
    <div className="floor-pointer-surface" data-floor-hover={apt ? '' : undefined} onPointerLeave={input.reset}>
      {children}
      <div aria-live="polite" aria-atomic="true"><div id="modeled-floor-tooltip" role="tooltip" hidden={!apt}
        ref={tip} className="floor-pointer-tip" dir={lang === 'he' ? 'rtl' : 'ltr'}>
        {apt && <>{t(lang, 'plotWord')} <bdi>{apt.plot}</bdi> · {t(lang,'buildingWord')} <bdi>{apt.building}</bdi>
          {apt.id && <> · {t(lang, 'floorWord')} <bdi>{apt.floor}</bdi> · <bdi dir="ltr">~{Math.round(apt.elevation_asl_m)}</bdi> {t(lang,'aslShort')}</>}</>}
      </div></div>
    </div>
  </FloorPointerContext.Provider>;
}
