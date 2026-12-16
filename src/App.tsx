import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  TreeTuple,
  VisibilityMode,
} from './types';
import { browseAfterUnidentifiedLink, hydrateCatalogLink, useAppStore } from './store/useAppStore';
import { t } from './i18n/translations';
import { ESRI_WORLD_IMAGERY, resolveActiveProject1961 } from './lib/geo';
import { resolveSharedPin, useSceneClock } from './lib/sceneClock';
import { SceneCanvas } from './scene/SceneCanvas';
import {restoreDroneFocus,useDrone} from './store/drone';
import {DroneBoundary,DroneStarting} from './components/DroneBoundary';
import {backToFlight,closeSurface,initialExploreSearch,inspectFromFlight,observeFlightExit,openSurface,showPanorama,startExploration,useExploration} from './store/exploration';
import {useFlightGuide} from './store/flightGuide';
import {readPostcard} from './lib/postcard';
import {ScenicOpening} from './components/ScenicOpening';
import { CanvasRecovery, LayerRecovery, ScenicBoundary } from './components/SceneRecovery';
import { useSceneAsset } from './lib/useSceneAsset';
import { TopBar, MobileDock } from './components/TopBar';
import { WelcomeChooser } from './components/WelcomeChooser';
import { PlotBadgesOverlay } from './components/PlotBadgesOverlay';
import { ApartmentPlots } from './components/ApartmentPlots';
import { DeckStudy, useLoadDeckStudy } from './lib/apartmentViews';
import { SunTimeline } from './components/SunTimeline';
import { OnboardingTip } from './components/OnboardingTip';
import { ToolsDrawer } from './components/ToolsDrawer';
import { NavigationHud } from './components/NavigationHud';
import { NearbyLabelsOverlay } from './components/NearbyLabelsOverlay';
import { nearbyViewAllowed } from './lib/nearby';
import { useNearbyDirectory } from './lib/useNearbyDirectory';
import type { PhotoReference } from './lib/photoMatch';
import { useCoreLoading } from './lib/useCoreLoading';
import { fetchJsonWithRetry } from './lib/fetchRetry';
import { SceneAnnouncement } from './components/SceneAnnouncement';
import './components/explorer.css';

const BASE = import.meta.env.BASE_URL;
const DroneHud=lazy(()=>import('./components/DroneHud').then(m=>({default:m.DroneHud})));
const ScenicDesk=lazy(()=>import('./components/ScenicDesk'));
const NO_BUILDINGS:OsmBuildingInstance[]=[];
const BalconyHud=lazy(()=>import('./components/BalconyHud').then(m=>({default:m.BalconyHud})));
const NearbyPanel=lazy(()=>import('./components/NearbyPanel').then(m=>({default:m.NearbyPanel})));
const PhotoComparison = lazy(() => import('./components/PhotoComparison'));
const Sources = lazy(() => import('./components/ProvenanceModal').then(m => ({default:m.ProvenanceModal})));

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

// Keep visited controls mounted for their existing return-focus and request-cache lifecycles.
function useVisited(open:boolean) {
  const [visited,setVisited]=useState(open);
  useEffect(()=>{if(open)setVisited(true);},[open]);
  return open||visited;
}

export function App() {
  const isMobile = useIsMobile();
  const flying=useDrone(s=>s.active),droneUnavailable=useDrone(s=>s.unavailable);
  const {enabled:explore,panorama,inspecting,surface,noRenderer}=useExploration();
  const scenic=panorama&&!inspecting;
  const guide=useFlightGuide(s=>s.enabled);
  const suppressPilot=!!surface&&guide;
  const entered=useRef(false);
  useLayoutEffect(observeFlightExit,[]);
  const wasFlying=useRef(false);
  useLayoutEffect(()=>{
    if(wasFlying.current&&!flying)restoreDroneFocus();
    wasFlying.current=flying;
  },[flying]);
  const [studyOpen,setStudyOpen] = useState(false), [photo,setPhoto] = useState<PhotoReference | null>(null);
  useSceneClock(studyOpen||flying,explore&&(panorama||guide||inspecting));
  const lang = useAppStore((s) => s.lang);
  const planMode = useAppStore((s) => s.planMode);
  const linkStatus = useAppStore(s => s.catalogLinkStatus);
  const selectedPlot = useAppStore(s => s.selectedPlot);
  const nearbyActive = useAppStore(s => s.nearbyEnabled && nearbyViewAllowed(s));
  const guideOpen=useAppStore(s=>s.nearbyPanelOpen);
  const renderGuide=useVisited(guideOpen);
  const renderBalcony=useVisited(useAppStore(s=>s.cameraPreset.startsWith('balcony')));
  const provenanceOpen = useAppStore(s => s.provenanceOpen);
  const aerialVisible = useAppStore(s => s.aerialVisible && s.satelliteOverlay && s.visualStyle === 'concept');

  const [meta, setMeta] = useState<SceneMetadata | null>(null);
  const [p1961, setP1961] = useState<Project1961Data | null>(null);
  const [p1960, setP1960] = useState<Project1961Data | null>(null);
  const {onCoreMounted,loadContext} = useCoreLoading(Boolean(meta && p1960 && p1961 && linkStatus === 'ready'),studyOpen||flying);
  const deckStudyActive=useAppStore(s=>s.cameraPreset.startsWith('balcony')||!!s.selectedAptId||
    (s.toolsOpen&&(['plots','sun','sections'].includes(s.toolsTab))));
  const deckStudy=useLoadDeckStudy(loadContext&&!studyOpen&&deckStudyActive,p1961,p1960);
  const {state: nearbyState, retry: retryNearby} = useNearbyDirectory(loadContext &&
    ((!scenic&&nearbyActive)||guideOpen||guide||surface==='places'||(noRenderer&&surface==='stops')) && !studyOpen);
  const nearby = nearbyActive && nearbyState.status === 'ready' && nearbyState.geometry === 'ready' ? nearbyState.directory : null;
  const directory = nearbyState.status === 'ready' ? nearbyState.directory : null;
  useEffect(() => { if (linkStatus === 'ready') resolveSharedPin(directory); }, [linkStatus, nearbyActive, directory]);
  const osmBuildings=useSceneAsset<OsmBuildingInstance[]>('osm-buildings.json',loadContext&&!noRenderer)??NO_BUILDINGS;
  const trees=useSceneAsset<TreeTuple[]>('carmel-trees.json',loadContext&&!noRenderer);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const badgeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const nearbyLabels = useRef(new Map<string,HTMLButtonElement>());
  const [photoAir,setPhotoAir] = useState<VisibilityMode>('clear'), [readyPhoto,setReadyPhoto] = useState<string|null>(null);
  const photoFrame = useRef<HTMLDivElement>(null), returnToStudyButton = useRef(false);
  const closeStudy = () => { returnToStudyButton.current=true; setPhoto(null); setReadyPhoto(null); setStudyOpen(false); };
  useEffect(() => {
    if (!studyOpen && returnToStudyButton.current) {
      document.getElementById('photo-study-open')?.focus({preventScroll:true});
      returnToStudyButton.current=false;
    }
  }, [studyOpen]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    document.title = t(lang, 'appTitle');
  }, [lang]);

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      const options = {signal, cache:loadAttempt ? 'no-cache' : 'default'} as const;
      const [m, p61, p60] = await Promise.all([
        fetchJsonWithRetry<SceneMetadata>(`${BASE}data/scene-metadata.json`, options),
        fetchJsonWithRetry<Project1961Data>(`${BASE}data/project1961-architecture.json`, options),
        fetchJsonWithRetry<Project1961Data>(`${BASE}data/project1960-architecture.json`, options),
      ]);
      if (signal.aborted) return;
      hydrateCatalogLink([p61,p60]);
      setMeta(m);
      setP1961(p61);
      setP1960(p60);
    }).catch(err => {
      if (signal.aborted) return;
      controller.abort(); // Do not keep sibling requests retrying behind the error screen.
      setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => controller.abort();
  }, [loadAttempt]);

  const activeP1961 = useMemo(
    () => (p1961 ? resolveActiveProject1961(p1961, planMode) : null),
    [p1961, planMode]
  );

  const activeP1960 = useMemo(
    () => (p1960 ? resolveActiveProject1961(p1960, planMode) : null),
    [p1960, planMode]
  );

  const combinedProjects = useMemo(() => {
    if (!activeP1961 || !activeP1960) return null;
    return {
      ...activeP1961,
      plots: [...activeP1961.plots, ...activeP1960.plots],
    };
  }, [activeP1961, activeP1960]);

  const activeMeta = useMemo(() => {
    if (!meta || !activeP1961 || !activeP1960 || planMode !== 'sheves_2026') return meta;
    const byPlot = new Map([
      ...activeP1961.plots.map((pl) => [pl.plot, pl] as const),
      ...activeP1960.plots.map((pl) => [pl.plot, pl] as const),
    ]);
    return {
      ...meta,
      plot_badges: meta.plot_badges.map((b) => {
        if (b.group !== 'lottery_1961' && b.group !== 'lottery_1960') return b;
        const pl = byPlot.get(b.plot);
        if (!pl) return b;
        const maxRoof = Math.max(...pl.buildings.map((bl) => bl.roof_peak_asl_m));
        return {
          ...b,
          units: pl.apartments.length,
          pos_3js: [b.pos_3js[0], Number((maxRoof + 4.0).toFixed(2)), b.pos_3js[2]] as [
            number,
            number,
            number,
          ],
        };
      }),
    };
  }, [meta, activeP1961, activeP1960, planMode]);

  useLayoutEffect(()=>{
    if(!panorama||entered.current||!combinedProjects||linkStatus!=='ready')return;
    entered.current=true;
    const q=new URLSearchParams(initialExploreSearch);
    if(q.has('card')){
      const card=readPostcard(initialExploreSearch);
      if(!card){openSurface('invalid');return;}
      const {fix,stop,clean,...scene}=card;useAppStore.setState({...scene,activeProject:'both'});
      if(noRenderer){openSurface('stops');return;}
      startExploration({kind:'restore',fix,stop});
      useDrone.getState().setPaused(true);useFlightGuide.setState({clean:clean!==false});useExploration.setState({surface:'received'});
    }else{
      showPanorama();useAppStore.setState({sunHour:17.5});
      if(q.has('chapter'))openSurface('stops');
    }
  },[panorama,combinedProjects,linkStatus,noRenderer]);

  if (loadError) {
    return (
      <main lang={lang} dir={lang === 'he' ? 'rtl' : 'ltr'} className="grid min-h-dvh place-items-center bg-slate-950 p-6">
        <section className="ux-surface w-full max-w-sm space-y-3 rounded-xl p-5">
          <div role="alert">
            <h1 className="text-lg font-semibold">{t(lang, 'sceneLoadError')}</h1>
            <p>{t(lang, 'sceneLoadRetryHint')}</p>
            <bdi dir="ltr" className="mt-2 block break-all text-xs text-slate-400">{loadError}</bdi>
          </div>
          <button type="button" className="min-h-11 rounded-lg bg-blue-600 px-4 font-semibold text-white"
            onClick={() => {setLoadError(null); setLoadAttempt(n => n + 1);}}>{t(lang, 'sceneLoadRetry')}</button>
        </section>
      </main>
    );
  }

  if (linkStatus === 'unidentified') {
    const he = lang === 'he';
    return <main lang={lang} dir={he ? 'rtl' : 'ltr'} className="grid min-h-dvh place-items-center bg-slate-950 p-6">
      <section className="ux-surface w-full max-w-sm space-y-3 rounded-xl p-5">
        <div role="alert">
          <h1 className="text-lg font-semibold">{he ? 'לא ניתן לזהות את המיקום בקישור' : 'This link does not identify a modeled location'}</h1>
          <p>{he ? 'פרטי הקישור אינם תואמים למיקום יחיד בקטלוג התכנון. לא נבחרה דירה חלופית.' :
            'The link’s details do not match one location in the plan catalog. No substitute apartment was selected.'}</p>
        </div>
        <button type="button" className="scene-control min-h-11" onClick={browseAfterUnidentifiedLink}>
          {he ? 'בחירת מגרש ודירה' : 'Choose a plot and apartment'}</button>{' '}
        <button type="button" lang={he ? 'en' : 'he'} className="scene-control min-h-11" onClick={useAppStore.getState().toggleLang}>
          {he ? 'English' : 'עברית'}</button>
      </section>
    </main>;
  }

  if (linkStatus !== 'ready' || !activeMeta || !activeP1961 || !activeP1960 || !combinedProjects) {
    return (
      <div role="status" className="w-full h-full flex flex-col items-center justify-center bg-slate-950 text-slate-200 gap-3">
        <Loader2 aria-hidden="true" className="w-8 h-8 text-sky-400 animate-spin" />
        <p className="text-sm font-medium">{t(lang, 'loadingScene')}</p>
      </div>
    );
  }

  return (
    <DeckStudy.Provider value={deckStudy}><div className="relative w-full h-[100dvh] overflow-hidden bg-slate-950">
      {/* Unobstructed Full-Bleed Interactive 3D Viewport */}
      <main className="w-full h-full">
        <CanvasRecovery><SceneCanvas exploring={scenic||guide}
          meta={activeMeta}
          p1961={activeP1961}
          p1960={activeP1960}
          combinedProjects={combinedProjects}
          osmBuildings={osmBuildings}
          trees={trees}
          badgeElMapRef={badgeElMapRef}
          nearby={nearby}
          nearbyLabels={nearbyLabels}
          isMobile={isMobile}
          loadContext={loadContext}
          photoStudyOpen={studyOpen}
          onCoreMounted={onCoreMounted}
          photoStudy={photo ? {photo,air:photoAir,frame:photoFrame,onReady:setReadyPhoto} : undefined}
        /></CanvasRecovery>
        {!flying&&<LayerRecovery/>}
        {!studyOpen && aerialVisible && <div className={flying?'drone-imagery-credit':scenic?'scenic-imagery-credit':'absolute start-2 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10'}>
          <a href={ESRI_WORLD_IMAGERY} target="_blank" rel="noreferrer" dir="ltr" className="glass-panel px-1.5 rounded text-[10px] text-slate-200">
            © Esri World Imagery · Vantor
          </a>
        </div>}
      </main>

      {/* Crisp Zero-Portal Screen-Space 3D Plot Badges (z-10, never overlaps drawers/modals!) */}
      {!scenic&&<div hidden={studyOpen||flying}>
      <SceneAnnouncement project={combinedProjects}/>
      <PlotBadgesOverlay badges={activeMeta.plot_badges} elMapRef={badgeElMapRef} />
      {nearby && <NearbyLabelsOverlay directory={nearby} labelRefs={nearbyLabels}/>}

      <WelcomeChooser />
      <OnboardingTip isMobile={isMobile}/>

      {/* Minimal Floating Top Bar */}
      <TopBar isMobile={isMobile} />

      {/* First-Person Balcony HUD (supports all 17 plots across 1961 & 1960) */}
      {renderBalcony&&<Suspense fallback={null}><BalconyHud p1961={combinedProjects} isMobile={isMobile}/></Suspense>}

      <ToolsDrawer meta={activeMeta} isMobile={isMobile} onPhotoStudy={() => {setPhotoAir('clear');setStudyOpen(true);}}
        plots={<ApartmentPlots p1961={activeP1961} p1960={activeP1960} isMobile={isMobile}/>}
        nearby={renderGuide&&<Suspense fallback={<p role="status">{t(lang,'loadingScene')}</p>}><NearbyPanel crest={activeMeta.terrain.carmel_crest?.bounds_local} state={nearbyState} retry={retryNearby} isMobile={isMobile}
          plot={combinedProjects.plots.find(p => p.plot === selectedPlot) ?? null}/></Suspense>}/>

      {/* Interactive Compass, Zoom +/- & Mouse/Keyboard Controls Guide */}
      <NavigationHud isMobile={isMobile} />

      {isMobile?<MobileDock/>:<SunTimeline/>}

      {/* Data Provenance & Geodetic Accuracy Modal */}
      {provenanceOpen && <Suspense fallback={<span role="status" className="sr-only">{t(lang,'loadingScene')}</span>}><Sources meta={activeMeta}/></Suspense>}
      {droneUnavailable&&<div className="drone-load-message ux-surface" role="alert">
        {lang==='he'?'הרחפן לא נטען. אפשר להמשיך בסיור או לנסות שוב דרך תצוגה.':'The drone could not start. Continue exploring or try Drone again from View.'}
        <button type="button" onClick={()=>useDrone.setState({unavailable:false})}>{lang==='he'?'סגירה':'Dismiss'}</button>
      </div>}
      </div>}
      {scenic&&!flying&&!noRenderer&&<ScenicOpening/>}
      {flying&&!suppressPilot&&<div hidden={noRenderer}><DroneBoundary><Suspense fallback={<DroneStarting he={lang==='he'}/>}>
        <DroneHud isMobile={isMobile} directory={directory} project={combinedProjects} crestBounds={activeMeta.terrain.carmel_crest.bounds_local}
          onInspect={(id,building)=>{const pl=combinedProjects.plots.find(p=>p.plot===id);if(pl)inspectFromFlight(pl,building);}}
          onNotes={()=>openSurface('notes')} onCompose={()=>openSurface('compose')}
          onCompare={()=>{const s=useAppStore.getState();useDrone.getState().brake();
            s.setTerrainMode(s.terrainMode==='existing'?'proposed':'existing');}}/></Suspense></DroneBoundary></div>}
      {explore&&(surface||inspecting)&&!(noRenderer&&(surface==='compose'||surface==='received'))&&<ScenicBoundary onBack={inspecting?backToFlight:()=>{closeSurface();if(useDrone.getState().active)useDrone.getState().exit();}} he={lang==='he'}>
        <Suspense fallback={<p className="scenic-received" role="status">{t(lang,'loadingScene')}</p>}>
          <ScenicDesk project={combinedProjects} directory={directory} crest={activeMeta.terrain.carmel_crest.bounds_local}
            directoryError={nearbyState.status==='error'} retryDirectory={retryNearby}/>
        </Suspense></ScenicBoundary>}
      {studyOpen && <Suspense fallback={<div role="status" className="absolute inset-0 z-50 grid place-content-center bg-slate-900 text-white">{t(lang,'loadingScene')}</div>}>
        <PhotoComparison lang={lang} frame={photoFrame} readyId={readyPhoto} onSelect={setPhoto} onClose={closeStudy}
          air={photoAir} setAir={setPhotoAir}/>
      </Suspense>}
    </div></DeckStudy.Provider>
  );
}

export default App;
