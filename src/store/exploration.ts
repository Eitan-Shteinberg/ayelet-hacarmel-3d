import {create} from 'zustand';
import {exploreEntry} from '../lib/exploreEntry';
import {readCameraPose} from '../lib/cameraPose';
import {prefersReducedMotion} from '../lib/devicePreferences';
import {useAppStore} from './useAppStore';
import {useDrone} from './drone';
import {useFlightGuide,type FlightFix,type GuideAction,type StopId} from './flightGuide';
import type {Plot1961} from '../types';

export const initialExploreSearch=typeof location==='undefined'?'':location.search;
type Surface='places'|'stops'|'notes'|'compose'|'received'|'invalid'|null;
interface ExploreState {
  enabled:boolean; panorama:boolean; surface:Surface; inspecting:boolean; noRenderer:boolean;
}
export const useExploration=create<ExploreState>(()=>({enabled:false,panorama:false,surface:null,inspecting:false,noRenderer:false}));
export function initializeExploration(search:string) {
  const {enabled,panorama}=exploreEntry(search,import.meta.env.VITE_EXPLORE_DEFAULT!=='0');
  useExploration.setState({enabled,panorama});
}
function captureExplorer() {
  const s=useAppStore.getState();
  return {activeProject:s.activeProject,selectedPlot:s.selectedPlot,selectedBuildingCode:s.selectedBuildingCode,
    selectedAptId:s.selectedAptId,toolsOpen:s.toolsOpen,toolsTab:s.toolsTab,sheetSnap:s.sheetSnap,nearbyPanelOpen:s.nearbyPanelOpen,
    selectedPlaceId:s.selectedPlaceId,nearbyFilter:s.nearbyFilter,nearbyEnabled:s.nearbyEnabled,nearbyReturnState:s.nearbyReturnState,
    cameraPreset:s.cameraPreset,pendingSharedPose:readCameraPose(),terrainMode:s.terrainMode,planMode:s.planMode,
    sunHour:s.sunHour,season:s.season,visibilityMode:s.visibilityMode,layers:s.layers,visualStyle:s.visualStyle,
    sectionEnabled:s.sectionEnabled,sectionId:s.sectionId,sectionZ:s.sectionZ,balconyFov:s.balconyFov,balconyReturn:s.balconyReturn,
    travelPace:s.travelPace,dragMode:s.dragMode,comparisonTrip:s.comparisonTrip,comparisonSlots:s.comparisonSlots,timelineOpen:s.timelineOpen};
}
type Parked=ReturnType<typeof captureExplorer>;
let origin:{state:Parked;scroll:number;detour:boolean}|null=null,visit:{scene:Parked;fix:FlightFix;speedMultiplier:number;stop:StopId|null;next:StopId|null}|null=null;
function restore(s:Parked,scroll?:number) {
  const live=useAppStore.getState();
  useAppStore.setState({...s,comparisonSlots:live.planMode===s.planMode?live.comparisonSlots:s.comparisonSlots,
    focusPoint:null,cameraAction:null,balconyExit:null,sunsetPlayback:'idle',cameraSeq:live.cameraSeq+1});
  if(scroll!==undefined)requestAnimationFrame(()=>{const el=document.querySelector<HTMLElement>('.explore-panes');if(el)el.scrollTop=scroll;});
}
export function startExploration(action?:GuideAction,opener?:HTMLElement|null) {
  if(!useExploration.getState().enabled)return;
  if(useExploration.getState().inspecting){backToFlight();return;}
  if(useDrone.getState().active){
    if(useFlightGuide.getState().enabled){closeSurface();useFlightGuide.getState().send(action??{kind:'takeover'});}
    return;
  }
  if(useExploration.getState().noRenderer){useExploration.setState({surface:'stops'});return;}
  origin={state:captureExplorer(),scroll:document.querySelector('.explore-panes')?.scrollTop??0,detour:false};
  useFlightGuide.getState().begin(action);
  useExploration.setState({surface:null,inspecting:false});
  useDrone.getState().enter(opener);
}
export function startRidgeTour(opener:HTMLElement){
  startExploration({kind:'stop',stop:'ridge'},opener);
  if(!useDrone.getState().active||prefersReducedMotion())return;
  const seq=useFlightGuide.getState().seq,brake=useDrone.getState().brakeSeq;
  const off=useFlightGuide.subscribe(g=>{
    if(g.seq!==seq||!g.enabled||(g.reason&&g.reason!=='layers')||useDrone.getState().brakeSeq!==brake){off();return;}
    if(!g.fix||g.stop!=='ridge')return;
    off();
    if(!document.hidden&&!useDrone.getState().paused&&!prefersReducedMotion())
      g.send({kind:'resume',stop:'terraces'});
  });
}
export function openSurface(surface:Surface) {
  if(useDrone.getState().active) {
    if(useFlightGuide.getState().fix)useFlightGuide.getState().send({kind:'pause'});
    useDrone.getState().setPaused(true);
    useFlightGuide.setState({clean:surface==='compose'||surface==='received'});
  }
  useExploration.setState({surface});
}
export function closeSurface() {
  useFlightGuide.setState({clean:false});useExploration.setState({surface:null});
  if(useDrone.getState().active){useDrone.getState().setPaused(false);useFlightGuide.getState().send({kind:'pause'});}
}
export function inspectFromFlight(plot:Plot1961,building?:string) {
  const g=useFlightGuide.getState(),fix=g.fix;
  if(!fix||!useDrone.getState().active)return;
  if(origin)origin.detour=true;
  visit={scene:captureExplorer(),fix,speedMultiplier:useDrone.getState().speedMultiplier,stop:g.stop,next:g.next};
  useExploration.setState({inspecting:true,surface:null});
  useDrone.getState().exit();
  const s=useAppStore.getState();
  const slots=plot.apartments.filter(a=>!building||a.building===building);
  const closest=slots.reduce<typeof slots[number]|null>((a,b)=>!a||Math.abs(b.eye_height_asl_m-fix.position[1])<Math.abs(a.eye_height_asl_m-fix.position[1])?b:a,null);
  s.setTerrainMode('proposed');s.selectPlot(plot.plot,closest?.id??null,'half',building??closest?.building);
  s.setCameraPreset('west_uphill');
}
export function inspectionHeight(){return visit?.fix.position[1]??null;}
export function backToFlight() {
  if(!visit)return;
  const parked=visit;visit=null;restore(parked.scene);
  useFlightGuide.getState().begin({kind:'restore',fix:parked.fix,stop:parked.stop,next:parked.next});
  useExploration.setState({inspecting:false,surface:null});useDrone.getState().enter();
  useDrone.setState({speedMultiplier:parked.speedMultiplier});
}
export function observeFlightExit() {
  return useDrone.subscribe((s,prev)=>{
    if(!prev.active||s.active||useExploration.getState().inspecting||!useFlightGuide.getState().enabled)return;
    if(origin){
      const {state:before,detour,scroll}=origin,now=useAppStore.getState();
      if(detour||(Object.keys(before) as (keyof Parked)[]).some(k=>k!=='pendingSharedPose'&&now[k]!==before[k]))restore(before,scroll);
    }
    origin=null;visit=null;useFlightGuide.getState().close();
    useExploration.setState({surface:s.unavailable?'stops':null});
  });
}
export function showProjects() {
  useExploration.setState({panorama:false,surface:null});
  const s=useAppStore.getState();s.setActiveProject('both',true);s.setToolsTab('plots');
}
export function showPanorama() {
  useExploration.setState({panorama:true,surface:null});
  useAppStore.setState({activeProject:'both',selectedPlot:null,selectedAptId:null,selectedBuildingCode:null,chooserOpen:false,
    sectionEnabled:false,toolsOpen:false,helpOpen:false,nearbyPanelOpen:false,cameraPreset:'east_to_sea',pendingSharedPose:null,
    pendingSharedPin:null,cameraSeq:useAppStore.getState().cameraSeq+1});
}
