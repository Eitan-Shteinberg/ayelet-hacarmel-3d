import { useLayoutEffect, useMemo, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Matrix4, Vector3 } from 'three';
import type { SceneMetadata } from '../types';
import { nearbyViewAllowed, type NearbyDirectory } from '../lib/nearby';
import { labelFits, layoutNearby, nearbyCandidates, NearbyRoadIndex, projectLabel, type LabelRect, type PlacedLabel } from '../lib/nearbyLabels';
import { TerrainElevationIndex } from '../lib/terrainCollision';
import { useAppStore } from '../store/useAppStore';
import { useOccluderRoots } from './Occluders';
import { NearbyDepthBudget, NearbyLabelDepth } from './nearbyOcclusion';

type Props = {
  directory: NearbyDirectory; labelRefs: RefObject<Map<string,HTMLButtonElement>>;
  plotBadgeRefs: RefObject<Map<string,HTMLDivElement>>; isMobile: boolean; terrain: SceneMetadata['terrain'];
};
function hide(el: HTMLButtonElement) {
  if (el.getAttribute('aria-hidden') !== 'true') {
    if (document.activeElement===el) el.blur();
    el.setAttribute('aria-hidden','true'); el.tabIndex=-1;
  }
}
function paint(el: HTMLButtonElement, p: PlacedLabel, x: number, y: number, transforms: WeakMap<HTMLButtonElement,string>) {
  const transform = `translate3d(${(x-p.width/2).toFixed(1)}px,${(y-p.height/2).toFixed(1)}px,0)`;
  if (transforms.get(el)!==transform) { el.style.transform=transform; transforms.set(el,transform); }
  if (el.tabIndex!==0) { el.setAttribute('aria-hidden','false'); el.tabIndex=0; }
}
function reserve(el: HTMLElement, boxes: LabelRect[], x: number, y: number) {
  if (el.hidden || el.style.visibility==='hidden' || el.style.opacity==='0') return;
  const r = el.getBoundingClientRect();
  if (r.width && r.height) boxes.push({left:r.left-x,right:r.right-x,top:r.top-y,bottom:r.bottom-y});
}

/** Mount after the camera rig, inside the occluder registry. No pointer, GPU or render-loop ownership. */
export function NearbyProjector({directory,labelRefs,plotBadgeRefs,isMobile,terrain}: Props) {
  const roots = useOccluderRoots();
  const allowed = useAppStore(s => s.nearbyEnabled && nearbyViewAllowed(s));
  const mode = useAppStore(s => s.terrainMode), style = useAppStore(s => s.visualStyle);
  const plan = useAppStore(s => s.planMode);
  const index = useMemo(() => new TerrainElevationIndex(terrain,mode,roots),[terrain,mode,roots]);
  const roads = useMemo(() => new NearbyRoadIndex(directory),[directory]);
  const memory = useMemo(() => ({
    budget:new NearbyDepthBudget(new NearbyLabelDepth(roots,index)),
    previous:new Map<string,PlacedLabel>(),
    transforms:new WeakMap<HTMLButtonElement,string>(),
    height:new Map<string,number>(), matrix:new Matrix4(), projection:new Matrix4(),
    last:-Infinity, keepUntil:-Infinity, signature:'',
  }),[roots,directory,mode,style,plan,isMobile,index]);
  useLayoutEffect(() => {
    const buttons = labelRefs.current;
    return () => { for (const el of buttons.values()) hide(el); };
  },[memory,labelRefs]);

  useFrame(({camera,clock,controls,size}) => {
    const buttons = labelRefs.current;
    if (!buttons.size) return;
    const s = useAppStore.getState();
    if (!allowed || !index.ready) {
      for (const el of buttons.values()) hide(el);
      memory.previous.clear(); memory.signature='';
      return;
    }
    const {width,height,left,top} = size;
    const now = clock.elapsedTime, tick = now-memory.last >= (isMobile ? .15 : .12);
    const signature = [s.nearbyFilter,s.selectedPlaceId,s.hoveredPlaceId,s.cameraPreset,s.lang,s.selectedPlot,
      s.nearbyPanelOpen,s.toolsOpen,s.helpOpen,width,height,left,top].join('|');
    const layout = tick || signature!==memory.signature;
    camera.updateWorldMatrix(true,false);
    const moving = !camera.matrixWorld.equals(memory.matrix) || !camera.projectionMatrix.equals(memory.projection);
    if (moving) {
      memory.keepUntil = now + .4;
      memory.matrix.copy(camera.matrixWorld); memory.projection.copy(camera.projectionMatrix);
    }
    if (!layout) {
      if (!moving) return;
      // Paint only: a temporary clip must not forget an anchor or trigger new depth/layout decisions.
      for (const p of memory.previous.values()) {
        const el = buttons.get(p.id);
        if (!el) continue;
        const screen = projectLabel(p.world,camera,width,height);
        if (screen && labelFits(screen.x,screen.y,p.width,p.height,width,height))
          paint(el,p,screen.x+left,screen.y+top,memory.transforms);
        else hide(el);
      }
      return;
    }
    if (tick) { memory.last=now; memory.budget.begin(isMobile,now); }
    memory.signature=signature;
    const target = controls && 'target' in controls ? controls.target : null;
    const range = target instanceof Vector3 ? camera.position.distanceTo(target) : Infinity;
    const candidates: PlacedLabel[] = [];
    const reserved: LabelRect[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('.glass-panel,[role="dialog"],[data-nearby-reserve]'))
      reserve(el,reserved,left,top);
    const ground = (x: number,z: number) => {
      const key = `${x},${z}`;
      let value = memory.height.get(key);
      if (value===undefined) {
        value=index.groundY(x,z);
        if (memory.height.size>=2048) memory.height.clear();
        memory.height.set(key,value);
      }
      return value;
    };
    for (const p of nearbyCandidates(directory,roads,camera,ground,width,height,
      s.cameraPreset==='street3_eye' || s.cameraPreset==='street5_eye',range,
      s.nearbyFilter,s.selectedPlaceId,s.hoveredPlaceId,memory.previous)) {
      const el = buttons.get(p.id);
      if (!el) continue;
      const w = el.offsetWidth, h = el.offsetHeight;
      if (w && h) candidates.push({...p,width:w,height:h});
    }
    if (tick) memory.budget.refreshVisible(camera.position,candidates.filter(p => memory.previous.has(p.id)));
    for (const el of plotBadgeRefs.current.values()) reserve(el,reserved,left,top);
    const visible = layoutNearby(candidates,width,height,isMobile,s.selectedPlaceId,s.hoveredPlaceId,
      memory.previous,reserved,p => memory.budget.clear(p.id,camera.position,p.world,true),s.cameraPreset==='overview' || range>500,
      now < memory.keepUntil);
    for (const id of memory.previous.keys()) {
      const el = buttons.get(id);
      if (el && !visible.has(id)) hide(el);
    }
    for (const p of visible.values()) {
      const el = buttons.get(p.id);
      if (el) paint(el,p,p.x+left,p.y+top,memory.transforms);
    }
    memory.previous=visible;
  });
  return null;
}
