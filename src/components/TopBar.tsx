import { useEffect, useRef, useState } from 'react';
import { Building2, Compass, Layers, MapPinned, Mountain, Search, Sun } from 'lucide-react';
import type { CameraPresetId } from '../types';
import { useAppStore } from '../store/useAppStore';
import { directoryAllowed } from '../lib/nearby';
import { frontagePreset, isStreetPreset } from '../lib/navigation';
import type { CopyViewResult } from '../lib/sceneClock';
import { LightingPill } from './LightingPill';
import { CopyViewAction } from './CopyViewAction';
import './sceneNavigation.css';
import {useCloseRequest} from '../lib/useCloseRequest';
import {useDrone} from '../store/drone';
import {showPanorama,startExploration,useExploration} from '../store/exploration';

export function ProjectFocus() {
  const lang=useAppStore(s=>s.lang), selected=useAppStore(s=>s.activeProject), choose=useAppStore(s=>s.setActiveProject);
  return <div className="segmented" role="group" aria-label={lang==='he'?'בחירת פרויקט':'Choose project'}>
    {(['1961','1960','both'] as const).map(id=><button key={id} type="button" data-scope={id} aria-pressed={selected===id}
      onClick={()=>choose(id)}>{id==='both'?(lang==='he'?'שניהם':'Both'):id}</button>)}
  </div>;
}

export function ViewChoices({onSelect,showStreetChoices=false}:{onSelect?:()=>void;showStreetChoices?:boolean}) {
  const he=useAppStore(s=>s.lang==='he'), current=useAppStore(s=>s.cameraPreset), scope=useAppStore(s=>s.activeProject);
  const parked=useExploration(s=>s.inspecting),droneLabel=parked?(he?'חזרה לרחפן':'Back to flight'):(he?'רחפן':'Drone');
  const plot=useAppStore(s=>s.selectedPlot), set=useAppStore(s=>s.setCameraPreset);
  const frontage=frontagePreset(plot), streetName=he?'רחוב':'Street';
  const streets = frontage ? [frontage] : showStreetChoices||isStreetPreset(current)
    ? ['street3_eye','street5_eye'] as const : ['street3_eye'] as const;
  const views:[CameraPresetId,string,string,boolean][]=[
    [scope==='1961'?'focus_1961':scope==='1960'?'focus_1960':'west_uphill','3D',he?'מבט תלת־ממדי':'3D View',['west_uphill','focus_1960','focus_1961'].includes(current)],
    ['overview',he?'מפה':'Map',he?'מבט על':'Top Map',current==='overview'],
  ];
  for(const street of streets){
    const name=`${streetName} ${street==='street5_eye'?5:3}`;
    views.push([street,frontage||streets.length>1?name:streetName,name,current===street]);
  }
  return <nav className="segmented" aria-label={he?'זוויות צפייה':'Camera views'}>{views.map(([id,short,label,active])=>
    <button key={id} type="button" aria-label={label} title={isStreetPreset(id)&&plot
      ? `${label} · ${he?'מבט מהרחוב לכיוון הבניין, לא דרך גישה':'View toward the building, not an access route'}` : label} aria-pressed={active}
      onClick={()=>{set(id);onSelect?.();}}>{short}</button>)}
    <button id="enter-drone" type="button" className="view-drone" aria-label={droneLabel}
      title={he?'הטסת רחפן וירטואלי במבט מאחור':'Pilot a virtual drone in third person'}
      onClick={e=>{const opener=e.currentTarget;onSelect?.();if(useExploration.getState().enabled)startExploration(undefined,opener);else useDrone.getState().enter(opener);}}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="m6 6 12 12M18 6 6 18"/><rect x="9" y="8.5" width="6" height="7" rx="2" fill="currentColor"/>
        <circle cx="5" cy="5" r="3.3"/><circle cx="19" cy="5" r="3.3"/><circle cx="5" cy="19" r="3.3"/><circle cx="19" cy="19" r="3.3"/>
      </svg>{droneLabel}</button>
  </nav>;
}

export function MobileDock() {
  const he=useAppStore(s=>s.lang==='he'), tab=useAppStore(s=>s.toolsTab), tools=useAppStore(s=>s.toolsOpen);
  const near=useAppStore(s=>s.nearbyPanelOpen), allowed=useAppStore(directoryAllowed);
  const hidden=useAppStore(s=>s.chooserOpen || s.cameraPreset.startsWith('balcony'));
  const [views,setViews]=useState(false), viewButton=useRef<HTMLButtonElement>(null), dock=useRef<HTMLElement>(null);
  const closeViews=()=>{setViews(false);viewButton.current?.focus({preventScroll:true});};
  useCloseRequest(views&&!hidden,closeViews);
  useEffect(()=>{if(hidden)setViews(false);},[hidden]);
  useEffect(()=>{
    if(!views) return;
    const outside=(e:PointerEvent)=>{if(!dock.current?.contains(e.target as Node))setViews(false);};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[views]);
  if(hidden) return null;
  const get=useAppStore.getState;
  const tabs=[
    ['plots',he?'מגרשים':'Plots',Building2],['views',he?'תצוגה':'View',Compass],['nearby',he?'בסביבה':'Nearby',MapPinned],
    ['sun',he?'שמש':'Sun',Sun],['layers',he?'שכבות':'Layers',Layers],
  ] as const;
  return <nav ref={dock} className="thumb-dock ux-surface" data-nearby-reserve="" aria-label={he?'ניווט ראשי':'Main navigation'}
    onKeyDown={e=>{if(e.key==='Escape'&&views){e.preventDefault();e.stopPropagation();closeViews();}}}>
    {views&&<div className="view-popover ux-surface" data-nearby-reserve="" id="dock-camera-views"><ViewChoices showStreetChoices onSelect={closeViews}/></div>}
    {tabs.map(([id,label,Icon])=>{
      const active=id==='views'?views:id==='nearby'?near:tools&&(tab===id||(id==='sun'&&tab==='sections'));
      return <button type="button" key={id} ref={id==='views'?viewButton:undefined}
        id={id==='plots'?'scene-tools-toggle':`dock-${id}`} aria-expanded={active}
        aria-controls={id==='views'?(views?'dock-camera-views':undefined):'explore-panel'} disabled={id==='nearby'&&!allowed}
        onClick={()=>{
          if(id==='views'){setViews(!views);return;}
          setViews(false);
          if(id==='nearby'){if(near)get().closeNearby();else get().openNearby('dock');}
          else if(active&&get().sheetSnap!=='peek')get().setToolsOpen(false);else get().setToolsTab(id);
        }}><Icon size={17} aria-hidden="true"/>{label}</button>;
    })}
  </nav>;
}

export function TopBar({isMobile,onCopyShareUrl}:{isMobile:boolean;onCopyShareUrl?:()=>Promise<CopyViewResult>}) {
  const he=useAppStore(s=>s.lang==='he'), chooser=useAppStore(s=>s.chooserOpen), balcony=useAppStore(s=>s.cameraPreset.startsWith('balcony'));
  const explore=useExploration(s=>s.enabled&&!s.inspecting);
  const allowed=useAppStore(directoryAllowed), nearby=useAppStore(s=>s.nearbyPanelOpen), terrain=useAppStore(s=>s.terrainMode);
  const showLegend=useAppStore(s=>!s.toolsOpen&&!s.nearbyPanelOpen&&!s.helpOpen&&!s.provenanceOpen);
  const wasOpen=useRef(chooser), brand=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(wasOpen.current&&!chooser)(brand.current ?? document.getElementById('mobile-choose-project') ?? document.getElementById('scene-tools-toggle'))?.focus({preventScroll:true});
    wasOpen.current=chooser;
  },[chooser]);
  if(chooser||balcony)return null;
  const get=useAppStore.getState, projectLabel=he?'בחירת פרויקט':'Choose project';
  return <header className="explore-header ux-surface" data-mobile={isMobile} data-nearby-reserve="">
    {!isMobile&&<>
      <button type="button" ref={brand} className="brand-mark" title={projectLabel} aria-label={projectLabel} aria-haspopup="dialog"
        onClick={()=>get().setChooserOpen(true)}><Mountain size={20} aria-hidden="true"/><span>{he?'איילת הכרמל':'Ayelet HaCarmel'}</span></button>
      <ProjectFocus/><ViewChoices/>
    </>}
    {explore&&<button type="button" id="explore-panorama" onClick={showPanorama}><Compass size={16}/>{he?'נוף':'Explore'}</button>}
    {(!isMobile||!explore)&&<button type="button" className="top-search" id="nearby-open-map" aria-expanded={nearby} disabled={!allowed}
      aria-controls="explore-panel" onClick={()=>nearby?get().closeNearby():get().openNearby('map')}><Search size={16} aria-hidden="true"/>{he?'בסביבה':'Nearby'}</button>}
    <button type="button" className="terrain-chip" aria-pressed={terrain==='existing'}
      aria-label={he?'מעבר בין מצב קיים לבינוי מוצע':'Switch existing / proposed terrain'} onClick={()=>get().setTerrainMode(terrain==='existing'?'proposed':'existing')}>
      <Layers size={15} aria-hidden="true"/>{terrain==='existing'?(he?'מצב קיים':'Existing'):(he?'בינוי מוצע':'Proposed')}</button>
    <LightingPill/><CopyViewAction onCopy={onCopyShareUrl}/>
    <button type="button" aria-label={he?'החלפה לאנגלית':'Switch to Hebrew'} onClick={()=>get().toggleLang()}><span lang={he?'en':'he'}>{he?'EN':'עב'}</span></button>
    {isMobile&&showLegend&&<div className="project-legend ux-surface" data-nearby-reserve=""><ProjectFocus/></div>}
  </header>;
}
