import { lazy,Suspense,useLayoutEffect, useRef, type ReactNode } from 'react';
import { PanelLeftOpen, X } from 'lucide-react';
import type { SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { directoryAllowed } from '../lib/nearby';
import { LayersTab } from './LayersTab';
import { MobileSheet } from './MobileSheet';
import { t } from '../i18n/translations';
import {useCloseRequest} from '../lib/useCloseRequest';
import {useDrone} from '../store/drone';

const tabs=['plots','nearby','sun','layers'] as const;
const AnalysisTab=lazy(()=>import('./AnalysisTab').then(m=>({default:m.AnalysisTab})));
type Tab=typeof tabs[number];
const labels={he:['מגרשים','בסביבה','שמש וחתך','שכבות'],en:['Plots','Nearby','Sun & Cut','Layers']};

export function ToolsDrawer({meta,isMobile,onPhotoStudy,plots,nearby}:{meta:SceneMetadata;isMobile:boolean;onPhotoStudy?:()=>void;plots?:ReactNode;nearby?:ReactNode}) {
  const lang=useAppStore(s=>s.lang), he=lang==='he', tools=useAppStore(s=>s.toolsOpen), inNearby=useAppStore(s=>s.nearbyPanelOpen);
  const allowed=useAppStore(directoryAllowed), requested=useAppStore(s=>s.toolsTab);
  const hidden=useAppStore(s=>s.cameraPreset.startsWith('balcony')||s.chooserOpen);
  const open=!hidden && (tools||inNearby), active:Tab=inNearby?'nearby':requested==='sections'?'sun':requested;
  const picked=useAppStore(s=>s.selectedPlot!==null&&s.sheetSnap==='peek');
  const plotPeek=isMobile&&active==='plots'&&picked;
  const selectedPlot=useAppStore(s=>s.selectedPlot), panes=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(panes.current)panes.current.scrollTop=0;},[selectedPlot,active,plotPeek]);
  const tabsEl=useRef<HTMLDivElement>(null), wasOpen=useRef(false), wasHidden=useRef(false), restore=useRef(false);
  const lastTab=useRef<Tab>(active);
  const get=useAppStore.getState;
  function choose(tab:Tab){
    if(tab==='nearby')get().openNearby('tools');else get().setToolsTab(tab);
  }
  function collapse(){
    restore.current=true;
    if(inNearby)get().closeNearby();
    get().setToolsOpen(false);
  }
  const flying=useDrone(s=>s.active);
  useCloseRequest(isMobile&&open&&!flying,()=>{
    const back=active==='plots'?panes.current?.querySelector<HTMLButtonElement>('.back-results'):null;
    if(back&&!back.closest('[hidden]'))back.click();else collapse();
  });
  useLayoutEffect(()=>{
    if(open&&!wasOpen.current&&!inNearby&&!wasHidden.current){
      const target=isMobile?(plotPeek?document.querySelector<HTMLButtonElement>('#explore-panel .sheet-handle'):
        document.getElementById(active==='plots'?'scene-tools-toggle':`dock-${active}`)):tabsEl.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      target?.focus({preventScroll:true});
    }
    if(!open && !hidden && restore.current){document.getElementById(isMobile && lastTab.current!=='plots' ? `dock-${lastTab.current}` : 'scene-tools-toggle')?.focus({preventScroll:true});restore.current=false;}
    if(open)lastTab.current=active;
    wasOpen.current=open;wasHidden.current=hidden;
  },[open,inNearby,hidden,isMobile,active,plotPeek]);
  const header=<div ref={tabsEl} role="tablist" aria-label={he?'כלי סיור':'Explorer tools'} className="explore-tabs"
    onKeyDown={e=>{
      if(!['Home','End','ArrowRight','ArrowLeft'].includes(e.key)||e.altKey||e.ctrlKey||e.metaKey)return;
      const buttons=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i=buttons.indexOf(e.target as HTMLButtonElement);
      if(i<0)return;
      e.preventDefault();e.stopPropagation();
      const next=buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+buttons.length+((e.key==='ArrowRight')!==he?1:-1))%buttons.length];
      next.click();next.focus();
    }}>{tabs.map((id,i)=><button key={id} type="button" role="tab" id={`tools-tab-${id}`} aria-selected={active===id}
      disabled={id==='nearby'&&!allowed} tabIndex={active===id?0:-1} aria-controls={`tools-panel-${id}`} onClick={()=>choose(id)}>{labels[lang][i]}</button>)}</div>;
  const content=<div ref={panes} className="explore-panes custom-scroll">
    {tabs.map((id,i)=><div key={id} id={`tools-panel-${id}`} role="tabpanel"
      aria-labelledby={isMobile?undefined:`tools-tab-${id}`} aria-label={isMobile?labels[lang][i]:undefined} hidden={!open||active!==id}>
      {id==='plots' ? plots : id==='nearby' ? nearby : open&&active===id&&(id==='sun'?<>
        {!isMobile&&<button type="button" className="panel-action" onClick={()=>get().setTimelineOpen(true)}>{he?'פתיחת ציר הזמן':'Open sun timeline'}</button>}
        <Suspense fallback={<p role="status">{he?'טוען…':'Loading…'}</p>}><AnalysisTab meta={meta}/></Suspense></>:<>
        <LayersTab/>{onPhotoStudy&&<button type="button" id="photo-study-open" className="panel-action" aria-haspopup="dialog" onClick={onPhotoStudy}>{he?'השוואה לתצלומי נוף':'Compare landscape photos'}</button>}
        <button type="button" className="panel-action" aria-haspopup="dialog" onClick={e=>{e.currentTarget.focus();get().setProvenanceOpen(true);}}>{t(lang,'sourcesBtn')}</button></>)}
    </div>)}
  </div>;
  return <div onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();e.stopPropagation();collapse();}}}>
    {!isMobile&&!open&&!hidden&&<button type="button" id="scene-tools-toggle" className="explore-reopen ux-surface" data-nearby-reserve="" aria-expanded={false}
      aria-controls="explore-panel" onClick={()=>choose(lastTab.current==='nearby'&&!allowed?'plots':lastTab.current)}><PanelLeftOpen size={17} aria-hidden="true"/>{he?'מגרשים ונוף':'Plots & Views'}</button>}
    {isMobile?<MobileSheet he={he} header={<strong>{labels[lang][tabs.indexOf(active)]}</strong>} open={open} plotPeek={plotPeek} onDismiss={collapse}>{content}</MobileSheet>:
      <aside hidden={!open} id="explore-panel" className="explore-sidebar ux-surface" data-nearby-reserve="" aria-label={he?'חלונית סיור':'Explorer panel'}>
        <div className="panel-heading">{header}<button type="button" className="panel-close" aria-label={he?'סגירת חלונית':'Close panel'}
          onClick={collapse}><X aria-hidden="true" size={17}/></button></div>{content}
      </aside>}
  </div>;
}
