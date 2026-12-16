import { create } from 'zustand';
import type {
  ApartmentSlot,
  CameraActionType,
  CameraPresetId,
  Language,
  NavigationAction,
  LayerVisibility,
  PlanMode,
  Plot1961,
  Project1961Data,
  ProjectScope,
  SeasonId,
  SidebarTab,
  SheetSnap,
  SightlineResult,
  TerrainMode,
  TravelPace,
  VisualStyle,
  VisibilityMode,
} from '../types';
import type { ActiveTerrainSunStudy } from '../lib/terrainHorizon';
import { isBookmarked, resolveComparisonSlot, validatedComparisonSlots, type ComparisonLetter, type ComparisonSlots, type ComparisonTrip } from '../lib/balconyComparison';
import { DEFAULT_LAYERS, decodeUrlState, inferProjectForPlot } from '../lib/geo';
import { needsCatalogLink, resolveCatalogLink } from '../lib/catalogLink';
import { savesData, prefersReducedMotion } from '../lib/devicePreferences';
import { readCameraPose, type CameraPose } from '../lib/cameraPose';
import { BALCONY_LENS, clampBalconyFov } from '../lib/balconyLens';
import { directoryAllowed, nearbyViewAllowed, type NearbyFilter } from '../lib/nearby';
import { isNavigationAction, isStreetPreset, presetForSelection, presetPace } from '../lib/navigation';
import { getSeasonSolarPresets, selectedMood, SUNSET_PLAYBACK_MS, MIN_SOLAR_HOUR, MAX_SOLAR_HOUR, type LightingMood } from '../lib/solar';

interface AppState {
  catalogLinkStatus: 'pending' | 'unidentified' | 'ready';
  lang: Language;
  activeProject: ProjectScope;
  chooserOpen: boolean;
  onboardingDismissed: boolean;
  dismissOnboarding: () => void;
  timelineOpen: boolean;
  setTimelineOpen: (open:boolean) => void;
  selectedPlot: string | null;
  selectedBuildingCode: string | null;
  selectedAptId: string | null;
  hoveredAptId: string | null;
  comparisonSlots: ComparisonSlots;
  comparisonTrip: ComparisonTrip | null;
  saveComparisonSlot: (letter: ComparisonLetter, apt: ApartmentSlot) => void;
  clearComparisonSlot: (letter: ComparisonLetter) => void;
  showComparisonSlot: (letter: ComparisonLetter, plots: readonly Plot1961[]) => void;
  browseComparisonSlots: (apt: ApartmentSlot) => void;
  cameraPreset: CameraPresetId;
  dragMode: 'orbit' | 'pan';
  setDragMode: (mode: AppState['dragMode']) => void;
  balconyFov: number;
  setBalconyFov: (fov: number) => void;
  balconyReturn: { preset: CameraPresetId; pose: CameraPose | null; pace: TravelPace; section: boolean } | null;
  balconyExit: { seq: number; pose: CameraPose | null; focusPlot: boolean } | null;
  exitBalcony: (deck?: Pick<ApartmentSlot,'id'|'plot'|'building'>) => void;
  pendingSharedPose: CameraPose | null;
  pendingSharedPin: {id:string; guideOpen:boolean} | null;
  travelPace: TravelPace;
  setTravelPace: (pace: TravelPace) => void;
  cameraSeq: number;
  cameraAction: { type: CameraActionType; seq: number } | null;
  navigationHeld: ReadonlySet<NavigationAction>;
  setNavigationHeld: (action: NavigationAction, held: boolean) => void;
  stopPadMotion: () => void;
  focusPoint: { pos: [number, number, number]; seq: number; map?: boolean } | null;
  showNearbyOnMap: (pos: [number, number, number], dismissPanel: boolean) => void;
  compassDeg: number;
  terrainMode: TerrainMode;
  visualStyle: VisualStyle;
  planMode: PlanMode;
  satelliteOverlay: boolean;
  aerialPreference: 'auto' | 'on' | 'off';
  aerialOrigin: 'link' | 'device' | 'saved';
  aerialStatus: 'off' | 'reference' | 'loading' | 'preview' | 'ready' | 'fallback';
  aerialVisible: boolean;
  aerialRetryable: boolean;
  aerialRetrySeq: number;
  aerialRetryAfter: number;
  retryAerial: () => void;
  syncAerialAuto: (saveData: boolean) => void;
  setAerialStatus: (status: AppState['aerialStatus'], visible: boolean, retryable?: boolean) => void;
  layers: LayerVisibility;
  approvedNearby: boolean;
  setApprovedNearby: (enabled: boolean) => void;
  futureSightlineRisk: boolean;
  setFutureSightlineRisk: (enabled: boolean) => void;
  season: SeasonId;
  sunHour: number;
  visibilityMode: VisibilityMode;
  setVisibilityMode: (mode: VisibilityMode) => void;
  terrainSunStudy: ActiveTerrainSunStudy | null;
  setTerrainSunStudy: (terrainSunStudy: ActiveTerrainSunStudy | null) => void;
  sunsetPlayback: 'idle' | 'playing' | 'paused';
  setLightingMood: (mood: LightingMood) => void;
  toggleSunsetPlayback: () => void;
  advanceSunsetPlayback: (elapsedMs: number) => void;
  sectionEnabled: boolean;
  sectionId: string;
  sectionZ: number;
  toolsOpen: boolean;
  sheetSnap: SheetSnap;
  setSheetSnap: (snap: SheetSnap) => void;
  nearbyEnabled: boolean;
  nearbyPanelOpen: boolean;
  nearbyReturnState: {selectedPlot:string | null; selectedAptId:string | null; cameraPreset:CameraPresetId} | null;
  nearbyOpener: 'map' | 'plot' | 'tools' | 'label' | 'share' | 'dock';
  selectedPlaceId: string | null;
  hoveredPlaceId: string | null;
  nearbyFilter: NearbyFilter;
  setNearbyEnabled: (enabled: boolean) => void;
  openNearby: (opener?: AppState['nearbyOpener']) => void;
  closeNearby: () => void;
  setSelectedPlace: (id: string | null) => void;
  setHoveredPlace: (id: string | null) => void;
  setNearbyFilter: (filter: NearbyFilter) => void;
  toolsTab: SidebarTab;
  helpOpen: boolean;
  provenanceOpen: boolean;
  sightline: SightlineResult | null;
  sightlineFrame: number | null;
  setSightlineFrame: (mask: number | null) => void;

  setLang: (lang: Language) => void;
  toggleLang: () => void;
  setActiveProject: (project: ProjectScope, fromWelcome?: boolean) => void;
  setChooserOpen: (open: boolean) => void;
  selectPlot: (plot: string | null, defaultAptId?: string | null, snap?: SheetSnap, building?: string | null) => void;
  selectPlotFromScene: (plot: string, aptId?: string | null, building?: string) => void;
  selectBuildingCode: (code: string | null) => void;
  selectApt: (aptId: string | null, flyToBalcony?: boolean) => void;
  setHoveredApt: (aptId: string | null) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  triggerCameraAction: (type: CameraActionType) => void;
  flyToPoint: (pos: [number, number, number]) => void;
  setCompassDeg: (deg: number) => void;
  setTerrainMode: (mode: TerrainMode) => void;
  setVisualStyle: (style: VisualStyle) => void;
  setPlanMode: (mode: PlanMode) => void;
  setSatelliteOverlay: (on: boolean) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setSeason: (season: SeasonId) => void;
  setSunHour: (hour: number) => void;
  setSectionEnabled: (enabled: boolean) => void;
  selectSection: (sectionId: string, z3js: number) => void;
  setSectionZ: (z3js: number) => void;
  setToolsOpen: (open: boolean) => void;
  setToolsTab: (tab: SidebarTab) => void;
  setHelpOpen: (open: boolean) => void;
  setProvenanceOpen: (open: boolean) => void;
  setSightline: (res: SightlineResult | null) => void;
}

const initialSearch = typeof window !== 'undefined' ? window.location.search : '';
const initialUrl = decodeUrlState(initialSearch);
let catalogPlots: Record<PlanMode, Plot1961[]> | undefined;
const hasDeepLink = Boolean(initialUrl.project || initialUrl.plot || initialUrl.apt || initialUrl.view || initialUrl.pose || initialUrl.pin);
function readPreference(key:string) {
  try { return typeof window === 'undefined' ? null : window.localStorage?.getItem(key); }
  catch { return null; } // Storage can be disabled; never block the scene.
}
function writePreference(key:string,value:string) {
  try { window.localStorage?.setItem(key,value); }
  catch (error) { console.warn('Scene preference applies to this visit only',error); }
}
const savedProject=readPreference('ayelet-project-v1');
const AERIAL_KEY = 'ayelet-satellite-v1';
const savedAerial = readPreference(AERIAL_KEY);
const explicitAerial = initialUrl.satelliteOverlay ?? (savedAerial === '1' ? true : savedAerial === '0' ? false : undefined);
const initialAerial = explicitAerial ?? !savesData();
const initialProject=initialUrl.project ?? (initialUrl.plot ? inferProjectForPlot(initialUrl.plot) :
  savedProject==='1960' || savedProject==='1961' ? savedProject : 'both');
const NEARBY_KEY = 'ayelet-nearby-v1';
const dismissNearby = {nearbyPanelOpen:false, nearbyReturnState:null, hoveredPlaceId:null, pendingSharedPin:null};
export function openedNearbyGuide(s: AppState, nearbyOpener: AppState['nearbyOpener']) {
  return { nearbyPanelOpen:true, nearbyEnabled:true, nearbyOpener, toolsOpen:false, sheetSnap:'half' as const, helpOpen:false, hoveredPlaceId:null,
    nearbyReturnState: s.nearbyPanelOpen ? s.nearbyReturnState : {selectedPlot:s.selectedPlot,selectedAptId:s.selectedAptId,cameraPreset:s.cameraPreset} };
}
const emptySightline = { sightline: null, sightlineFrame: null };
// Keep the two permissions separate in shares: risk also displays records, but does not own a user's layer choice.
export const showApprovedNearby = (s: Pick<AppState, 'approvedNearby' | 'futureSightlineRisk'>) => s.approvedNearby || s.futureSightlineRisk;
const freezeComparisonLight = (s: AppState) => s.sunsetPlayback === 'playing' ? {sunsetPlayback:'paused' as const} : {};
function savedNearby() {
  if (typeof window === 'undefined') return true;
  try { return window.localStorage?.getItem(NEARBY_KEY) !== '0'; }
  catch (error) { console.warn('Nearby preference unavailable on this device', error); return true; }
}
function rememberNearby(enabled: boolean) {
  try { window.localStorage.setItem(NEARBY_KEY, enabled ? '1' : '0'); }
  catch (error) { console.warn('Nearby preference applies to this visit only', error); }
}

export function presetForProject(scope: ProjectScope): CameraPresetId {
  if (scope === '1961') return 'focus_1961';
  if (scope === '1960') return 'focus_1960';
  return 'west_uphill';
}

/** Capture the displayed pose before any entry path can reposition the real camera.
 * Comparison browsing is a detour within a visit, not a new return destination. */
function balconyTransition(s: AppState, next: Partial<AppState>): Partial<AppState> {
  if (s === next) return next;
  const moving = (next.cameraSeq !== undefined && next.cameraSeq !== s.cameraSeq) || !!next.focusPoint || !!next.cameraAction ||
    (next.activeProject !== undefined && next.activeProject !== s.activeProject) ||
    (next.selectedPlot !== undefined && next.selectedPlot !== s.selectedPlot) ||
    (next.selectedAptId !== undefined && next.selectedAptId !== s.selectedAptId);
  if (moving && (s.pendingSharedPose || s.pendingSharedPin)) next = {...next,pendingSharedPose:null,pendingSharedPin:null};
  // Don't install a late return after the user has already started another move.
  if (s.balconyExit && !next.balconyExit && (next.focusPoint || next.cameraAction || next.cameraPreset || next.selectedPlot !== undefined))
    next = {...next,balconyExit:null};
  if (next.cameraPreset === undefined && next.selectedPlot === undefined) return next;
  const view = next.cameraPreset ?? s.cameraPreset;
  const was = s.cameraPreset.startsWith('balcony'), is = view.startsWith('balcony');
  if (!was && !is) return next;
  if (was === is && s.cameraPreset === view) return next;
  const resuming = next.comparisonTrip?.kind === 'resume';
  return { ...next, balconyFov: next.balconyFov ?? BALCONY_LENS.normal, pendingSharedPose: null,
    balconyReturn: !was && is && !resuming
      ? { preset:s.cameraPreset, pose:readCameraPose(), pace:s.travelPace, section:s.sectionEnabled }
      : is || next.comparisonTrip?.kind === 'browse' ? s.balconyReturn : null };
}

type Patch = Partial<AppState> | ((s: AppState) => Partial<AppState>);
const initialState = (set: (patch: Patch) => void): AppState => ({
  catalogLinkStatus: needsCatalogLink(initialSearch) ? 'pending' : 'ready',
  lang: initialUrl.lang ?? 'he',
  activeProject: initialProject,
  chooserOpen: false,
  onboardingDismissed: hasDeepLink || readPreference('ayelet-onboarding-v1')==='1',
  dismissOnboarding: () => {writePreference('ayelet-onboarding-v1','1');set({onboardingDismissed:true});},
  timelineOpen:false,
  setTimelineOpen:timelineOpen=>set({timelineOpen}),
  selectedPlot: null,
  selectedBuildingCode: null,
  selectedAptId: null,
  hoveredAptId: null,
  comparisonSlots: { A: null, B: null },
  comparisonTrip: null,
  saveComparisonSlot: (letter, apt) => set(s => {
    const pin = { plot:apt.plot, aptId:apt.id, plan:s.planMode };
    if (catalogPlots) {
      const current = resolveComparisonSlot(pin,s.planMode,catalogPlots[s.planMode]);
      if (!current || current.building !== apt.building || current.wing !== apt.wing) return s;
    }
    if (isBookmarked(s.comparisonSlots.A, apt, s.planMode) || isBookmarked(s.comparisonSlots.B, apt, s.planMode))
      return s.sunsetPlayback === 'playing' ? freezeComparisonLight(s) : s;
    return { ...freezeComparisonLight(s), comparisonSlots: { ...s.comparisonSlots, [letter]: pin } };
  }),
  clearComparisonSlot: letter => set(s => s.comparisonSlots[letter]
    ? { ...freezeComparisonLight(s), comparisonSlots: { ...s.comparisonSlots, [letter]: null } } : s),
  showComparisonSlot: (letter, plots) => set(s => {
    const apt = resolveComparisonSlot(s.comparisonSlots[letter], s.planMode, plots);
    if (!apt) return s;
    const balcony = s.cameraPreset === 'balcony_west' || s.cameraPreset === 'balcony_east';
    if (balcony && s.selectedPlot === apt.plot && s.selectedAptId === apt.id && !s.chooserOpen)
      return s.sunsetPlayback === 'playing' ? freezeComparisonLight(s) : s;
    const browse = !balcony && s.comparisonTrip?.kind === 'browse' ? s.comparisonTrip : null;
    return {
      activeProject: s.activeProject === 'both' ? 'both' : inferProjectForPlot(apt.plot),
      selectedPlot: apt.plot, selectedBuildingCode: apt.building, selectedAptId: apt.id, hoveredAptId: null,
      cameraPreset: balcony ? s.cameraPreset : browse?.aspect ?? 'balcony_west', cameraSeq: balcony ? s.cameraSeq : s.cameraSeq + 1,
      comparisonTrip: browse ? { kind: 'resume', seq: s.cameraSeq+1 } : null,
      ...(browse && {balconyFov:browse.fov}),
      terrainMode: balcony ? s.terrainMode : 'proposed',
      ...freezeComparisonLight(s),
      chooserOpen: false, toolsOpen: false, helpOpen: false, sectionEnabled: false,
      ...dismissNearby, ...emptySightline,
    };
  }),
  browseComparisonSlots: apt => set(s => ({
    ...freezeComparisonLight(s),
    activeProject: 'both', selectedPlot: apt.plot, selectedBuildingCode: apt.building, selectedAptId: apt.id,
    cameraPreset: 'west_uphill', cameraSeq: s.cameraSeq + 1, travelPace: 'fly', sectionEnabled: false,
    comparisonTrip: { kind: 'browse', aspect: s.cameraPreset === 'balcony_east' ? 'balcony_east' : 'balcony_west', seq: s.cameraSeq+1, fov:s.balconyFov },
    chooserOpen: false, toolsOpen: true, toolsTab:'plots', helpOpen: false, ...dismissNearby, sightlineFrame: null,
  })),
  cameraPreset: initialUrl.view?.startsWith('balcony') ? presetForProject(initialProject) :
    presetForSelection(initialUrl.view ?? presetForProject(initialProject), initialUrl.plot ?? null),
  dragMode: 'orbit',
  setDragMode: dragMode => set({dragMode}),
  balconyReturn: null, balconyExit: null,
  balconyFov: initialUrl.view?.startsWith('balcony') && initialUrl.pose ? clampBalconyFov(initialUrl.pose.fov) : BALCONY_LENS.normal,
  setBalconyFov: fov => set(s => {
    if (!s.cameraPreset.startsWith('balcony') || !Number.isFinite(fov)) return s;
    const balconyFov = clampBalconyFov(fov);
    return balconyFov === s.balconyFov ? s : {balconyFov, pendingSharedPose:null};
  }),
  exitBalcony: deck => set(s => {
    if (!s.cameraPreset.startsWith('balcony')) return s;
    const back = s.balconyReturn, selectedPlot = deck?.plot ?? s.selectedPlot, cameraSeq = s.cameraSeq + 1;
    return { selectedPlot, selectedAptId:deck?.id ?? s.selectedAptId,
      selectedBuildingCode:deck?.building ?? s.selectedBuildingCode,
      cameraPreset:back?.preset ?? presetForProject(selectedPlot ? inferProjectForPlot(selectedPlot) : s.activeProject),
      cameraSeq, travelPace:back?.pace ?? 'fly', sectionEnabled:back?.section ?? false,
      balconyExit:{seq:cameraSeq, pose:back?.pose ?? null, focusPlot:!back && !!selectedPlot},
      toolsOpen:!!selectedPlot, toolsTab:'plots', sheetSnap:'half', comparisonTrip:null, sightlineFrame:null };
  }),
  cameraSeq: 1,
  pendingSharedPose: initialUrl.pose ?? null,
  pendingSharedPin: initialUrl.pin ? {id:initialUrl.pin, guideOpen:initialUrl.guideOpen === true} : null,
  travelPace: initialUrl.pace ?? presetPace(initialUrl.view ?? 'west_uphill'),
  setTravelPace: travelPace => set({ travelPace }),
  cameraAction: null,
  navigationHeld: new Set(),
  setNavigationHeld: (action, held) => set(s => {
    if (s.navigationHeld.has(action) === held) return s;
    const navigationHeld = new Set(s.navigationHeld);
    if (held) navigationHeld.add(action);
    else navigationHeld.delete(action);
    return { navigationHeld };
  }),
  stopPadMotion: () => set(s => ({
    navigationHeld: s.navigationHeld.size ? new Set<NavigationAction>() : s.navigationHeld,
    cameraAction: s.cameraAction && isNavigationAction(s.cameraAction.type) ? null : s.cameraAction,
  })),
  focusPoint: null,
  showNearbyOnMap: (pos, dismissPanel) => set(s => ({
    cameraPreset:'overview', cameraSeq:s.cameraSeq+1, travelPace:'fly', sectionEnabled:false,
    focusPoint:{pos,seq:(s.focusPoint?.seq ?? 0)+1,map:true}, hoveredPlaceId:null,
    nearbyPanelOpen:s.nearbyPanelOpen && !dismissPanel, nearbyReturnState:null,
  })),
  compassDeg: 0,
  terrainMode: initialUrl.terrain ?? 'proposed',
  visualStyle: initialUrl.style ?? 'concept',
  planMode: initialUrl.plan ?? 'sheves_2026',
  satelliteOverlay: initialAerial,
  aerialPreference: explicitAerial === undefined ? 'auto' : explicitAerial ? 'on' : 'off',
  aerialOrigin: initialUrl.satelliteOverlay !== undefined ? 'link' : explicitAerial !== undefined ? 'saved' : 'device',
  aerialStatus: initialAerial && initialUrl.style !== 'zoning' ? 'loading' : 'off',
  aerialVisible: false,
  aerialRetryable: false, aerialRetrySeq: 0, aerialRetryAfter: 0,
  setAerialStatus: (aerialStatus, aerialVisible, aerialRetryable = false) => set(s =>
    s.aerialStatus === aerialStatus && s.aerialVisible === aerialVisible && s.aerialRetryable === aerialRetryable
      ? s : {aerialStatus, aerialVisible, aerialRetryable}),
  retryAerial: () => set(s => s.satelliteOverlay && s.visualStyle === 'concept' && s.aerialRetryable && Date.now() >= s.aerialRetryAfter
    ? {aerialRetrySeq:s.aerialRetrySeq+1, aerialRetryable:false, aerialRetryAfter:Date.now()+5_000} : s),
  syncAerialAuto: saveData => set(s => s.aerialPreference === 'auto' && s.satelliteOverlay === saveData
    ? {satelliteOverlay:!saveData, aerialStatus:saveData ? 'off' : 'loading', aerialVisible:false, aerialRetryable:false} : s),
  layers: initialUrl.layers ?? {...DEFAULT_LAYERS},
  approvedNearby: initialUrl.approvedNearby ?? false,
  setApprovedNearby: approvedNearby => set(approvedNearby ? {approvedNearby} : {approvedNearby, futureSightlineRisk:false}),
  futureSightlineRisk: initialUrl.futureSightlineRisk ?? false,
  setFutureSightlineRisk: futureSightlineRisk => set({futureSightlineRisk}),
  season: initialUrl.season ?? 'equinox',
  sunHour: initialUrl.hour ?? 15.5,
  visibilityMode: initialUrl.visibilityMode ?? 'clear',
  setVisibilityMode: visibilityMode => set({ visibilityMode }),
  terrainSunStudy: null,
  setTerrainSunStudy: terrainSunStudy => set({ terrainSunStudy }),
  sunsetPlayback: 'idle',
  sectionEnabled: initialUrl.view === 'section' || !!initialUrl.section,
  sectionId: initialUrl.section?.id ?? 'sec-6-6',
  sectionZ: initialUrl.section?.z ?? 246.7,
  toolsOpen: Boolean(initialUrl.plot),
  sheetSnap: 'half',
  setSheetSnap: sheetSnap => set({sheetSnap}),
  nearbyEnabled: savedNearby() && initialUrl.nearbyEnabled !== false,
  nearbyPanelOpen: false,
  nearbyReturnState:null,
  nearbyOpener: 'map',
  nearbyFilter: initialUrl.category ?? 'all',
  selectedPlaceId: null,
  hoveredPlaceId: null,
  setNearbyEnabled: nearbyEnabled => {
    rememberNearby(nearbyEnabled);
    set(nearbyEnabled ? { nearbyEnabled } : { nearbyEnabled, ...dismissNearby, selectedPlaceId:null });
  },
  openNearby: (nearbyOpener = 'label') => set(s => {
    if (!directoryAllowed(s) || (nearbyOpener === 'label' && !nearbyViewAllowed(s))) return s;
    if (!s.nearbyEnabled) rememberNearby(true);
    return openedNearbyGuide(s,nearbyOpener);
  }),
  // Browsing never changes selection or pose: dismissing reveals the same inspector,
  // without requesting a new camera flight or undoing an explicit Show on map.
  closeNearby: () => set(s=>({...dismissNearby, ...(s.nearbyOpener==='plot' && s.selectedPlot && {toolsOpen:true,toolsTab:'plots'})})),
  setSelectedPlace: selectedPlaceId => set({ selectedPlaceId, pendingSharedPin:null }),
  setHoveredPlace: hoveredPlaceId => set(s => s.hoveredPlaceId === hoveredPlaceId ? s : { hoveredPlaceId }),
  setNearbyFilter: nearbyFilter => set(s => nearbyFilter === s.nearbyFilter ? s : { nearbyFilter, hoveredPlaceId:null }),
  toolsTab: 'plots',
  helpOpen: false,
  provenanceOpen: false,
  sightline: null,
  sightlineFrame: null,
  setSightlineFrame: sightlineFrame => set(s => s.sightlineFrame === sightlineFrame ? s : { sightlineFrame }),

  setLang: (lang) => set({ lang }),
  toggleLang: () => set((s) => ({ lang: s.lang === 'he' ? 'en' : 'he' })),
  setActiveProject: (activeProject, fromWelcome = false) =>
    set((s) => {
      writePreference('ayelet-project-v1',activeProject);
      const keepSelection =
        !fromWelcome &&
        s.selectedPlot !== null &&
        (activeProject === 'both' || inferProjectForPlot(s.selectedPlot) === activeProject);
      const shouldMoveCamera = fromWelcome || !keepSelection;
      return {
        activeProject,
        ...dismissNearby,
        chooserOpen: false,
        travelPace: shouldMoveCamera ? 'fly' : s.travelPace,
        selectedPlot: keepSelection ? s.selectedPlot : null,
        selectedBuildingCode: keepSelection ? s.selectedBuildingCode : null,
        selectedAptId: keepSelection ? s.selectedAptId : null,
        ...(!keepSelection && emptySightline),
        cameraPreset: shouldMoveCamera ? presetForProject(activeProject) : s.cameraPreset,
        cameraSeq: shouldMoveCamera ? s.cameraSeq + 1 : s.cameraSeq,
      };
    }),
  setChooserOpen: (chooserOpen) => set(s => ({
    chooserOpen, ...(chooserOpen && dismissNearby), sunsetPlayback: chooserOpen && s.sunsetPlayback === 'playing' ? 'paused' : s.sunsetPlayback,
  })),
  selectPlotFromScene: (plot, aptId, building) => useAppStore.getState().selectPlot(plot,aptId,'peek',building),
  selectPlot: (plot, defaultAptId = null, sheetSnap = 'half', building = null) => {
    if (plot && !useAppStore.getState().onboardingDismissed) writePreference('ayelet-onboarding-v1','1');
    set((s) => ({
      chooserOpen: false,
      onboardingDismissed: s.onboardingDismissed || !!plot,
      activeProject:
        plot === null
          ? s.activeProject
          : s.activeProject === 'both'
            ? 'both'
            : inferProjectForPlot(plot),
      selectedPlot: plot,
      ...dismissNearby,
      travelPace: plot !== s.selectedPlot && plot !== null ? 'fly' : s.travelPace,
      selectedBuildingCode: building,
      selectedAptId: defaultAptId,
      toolsOpen: true, toolsTab:'plots', sheetSnap, helpOpen:false,
      ...((plot !== s.selectedPlot || defaultAptId !== s.selectedAptId) && emptySightline),
      cameraPreset:
        plot && plot !== s.selectedPlot && isStreetPreset(s.cameraPreset)
          ? presetForProject(s.activeProject === 'both' ? 'both' : inferProjectForPlot(plot))
          : !defaultAptId && s.cameraPreset.startsWith('balcony')
            ? presetForProject(s.activeProject)
            : s.cameraPreset,
    }));
  },
  selectBuildingCode: code => set(s => ({ selectedBuildingCode: code,
    ...(code && s.selectedAptId && catalogPlots && selectedCatalogSlot(s)?.building !== code
      && {selectedAptId:null, ...emptySightline}) })),
  selectApt: (aptId, flyToBalcony = false) =>
    set((s) => ({
      selectedAptId: aptId,
      ...((aptId !== s.selectedAptId || !aptId) && emptySightline),
      cameraPreset: flyToBalcony && aptId ? 'balcony_west' : s.cameraPreset,
      ...(flyToBalcony && aptId && { ...dismissNearby, comparisonTrip: null }),
      cameraSeq: flyToBalcony && aptId ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  setHoveredApt: (hoveredAptId) => set({ hoveredAptId }),
  setCameraPreset: (preset) =>
    set((s) => ({
      cameraPreset: presetForSelection(preset, s.selectedPlot),
      ...(s.cameraPreset.startsWith('balcony') && !preset.startsWith('balcony') && s.selectedPlot && {toolsOpen:true,toolsTab:'plots'}),
      comparisonTrip: null,
      sightlineFrame: null,
      ...dismissNearby,
      travelPace: presetPace(preset),
      cameraSeq: s.cameraSeq + 1,
      sectionEnabled: preset === 'section' ? true : preset !== 'balcony_west' && preset !== 'balcony_east' ? false : s.sectionEnabled,
    })),
  triggerCameraAction: (type) =>
    set((s) => ({
      cameraAction: { type, seq: (s.cameraAction?.seq ?? 0) + 1 },
      cameraPreset: type === 'resetView' ? presetForProject(s.activeProject) : s.cameraPreset,
      travelPace: type === 'resetView' ? 'fly' : s.travelPace,
      cameraSeq: type === 'resetView' ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  flyToPoint: (pos) =>
    set((s) => ({
      focusPoint: { pos, seq: (s.focusPoint?.seq ?? 0) + 1 },
    })),
  setCompassDeg: (compassDeg) => set({ compassDeg }),
  setTerrainMode: terrainMode => set(s => terrainMode === s.terrainMode ? s : { terrainMode, ...emptySightline }),
  setVisualStyle: visualStyle => set(s => visualStyle === s.visualStyle ? s : { visualStyle, ...emptySightline }),
  setPlanMode: (planMode) =>
    set((s) => planMode === s.planMode ? s : ({
      planMode,
      selectedAptId: null,
      comparisonSlots: { A: null, B: null }, comparisonTrip: null, pendingSharedPose:null, ...emptySightline,
      ...((s.comparisonSlots.A || s.comparisonSlots.B) && freezeComparisonLight(s)),
      cameraPreset: s.cameraPreset.startsWith('balcony') ? 'west_uphill' : s.cameraPreset,
      cameraSeq: s.cameraPreset.startsWith('balcony') ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  setSatelliteOverlay: satelliteOverlay => {
    const value = satelliteOverlay ? '1' : '0';
    writePreference(AERIAL_KEY, value);
    set(s => ({
      satelliteOverlay, aerialPreference:satelliteOverlay ? 'on' : 'off', aerialOrigin:'saved',
      ...(s.satelliteOverlay !== satelliteOverlay && {aerialStatus:satelliteOverlay ? 'loading' : 'off', aerialVisible:false, aerialRetryable:false}),
    }));
    // Scenic and postcard entries preserve their own address instead of syncing the project URL.
    // Replace only an existing link override, otherwise a reload would undo this direct choice.
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('sat') && url.searchParams.get('sat') !== value) {
        url.searchParams.set('sat', value);
        try { window.history.replaceState(window.history.state, '', url.href); } catch { /* Optional in embeds. */ }
      }
    }
  },
  toggleLayer: (key) =>
    set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] }, ...emptySightline })),
  setSeason: (season) => set(s => {
    const mood = selectedMood(s.season, s.sunHour);
    return { season, sunHour: mood ? getSeasonSolarPresets(season)[mood] : s.sunHour, sunsetPlayback: 'idle' };
  }),
  setSunHour: (sunHour) => {
    if (!Number.isFinite(sunHour)) throw new RangeError('Solar hour must be finite');
    set({ sunHour: Math.max(MIN_SOLAR_HOUR, Math.min(MAX_SOLAR_HOUR, sunHour)), sunsetPlayback: 'idle' });
  },
  setLightingMood: (mood) => set(s => ({ sunHour: getSeasonSolarPresets(s.season)[mood], sunsetPlayback: 'idle',
    ...((mood === 'sunset' || mood === 'dusk') && dismissNearby) })),
  toggleSunsetPlayback: () => set(s => {
    if (s.sunsetPlayback === 'playing') return { sunsetPlayback: 'paused' };
    if (prefersReducedMotion()) return s;
    const { actualSunset } = getSeasonSolarPresets(s.season);
    return { sunsetPlayback: 'playing', ...dismissNearby, sunHour: s.sunsetPlayback === 'paused' ? s.sunHour : actualSunset-1.5 };
  }),
  advanceSunsetPlayback: (elapsedMs) => set(s => {
    if (s.sunsetPlayback !== 'playing') return s;
    const { actualSunset, dusk } = getSeasonSolarPresets(s.season);
    const hour = s.sunHour + (dusk - (actualSunset-1.5)) * elapsedMs / SUNSET_PLAYBACK_MS;
    return hour >= dusk - 1e-10 ? { sunHour: dusk, sunsetPlayback: 'idle' } : { sunHour: hour };
  }),
  setSectionEnabled: (sectionEnabled) =>
    set((s) => ({
      sectionEnabled,
      ...(sectionEnabled && dismissNearby),
      travelPace: 'fly',
      cameraPreset: sectionEnabled ? 'section' : s.cameraPreset === 'section' ? 'west_uphill' : s.cameraPreset,
      cameraSeq: sectionEnabled ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  selectSection: (sectionId, z3js) =>
    set((s) => ({
      sectionId,
      ...dismissNearby,
      travelPace: 'fly',
      sectionZ: z3js,
      sectionEnabled: true,
      cameraPreset: 'section',
      cameraSeq: s.cameraSeq + 1,
    })),
  setSectionZ: (sectionZ) => set({ sectionZ }),
  setToolsOpen: (toolsOpen) => set((s) => ({ toolsOpen, sheetSnap:'half', ...(toolsOpen && dismissNearby), helpOpen: toolsOpen ? false : s.helpOpen })),
  setToolsTab: (toolsTab) => set({ toolsTab, toolsOpen: true, sheetSnap:'half', ...dismissNearby }),
  setHelpOpen: (helpOpen) => set((s) => ({ helpOpen, ...(helpOpen && dismissNearby), toolsOpen: helpOpen ? false : s.toolsOpen })),
  setProvenanceOpen: (provenanceOpen) => set({ provenanceOpen, ...(provenanceOpen && dismissNearby) }),
  setSightline: (sightline) => set({ sightline }),
});

export const useAppStore = create<AppState>(commit => initialState(patch =>
  commit(s => balconyTransition(s, typeof patch === 'function' ? patch(s) : patch))));

function selectedCatalogSlot(s:AppState) {
  if (!catalogPlots || !s.selectedPlot || !s.selectedAptId) return;
  return resolveComparisonSlot({plan:s.planMode,plot:s.selectedPlot,aptId:s.selectedAptId},s.planMode,catalogPlots[s.planMode]);
}

export function sharedCatalogSelection(s: AppState) {
  if (!catalogPlots) return {apt:s.selectedAptId,building:s.selectedBuildingCode,comparisonSlots:s.comparisonSlots};
  const slot = selectedCatalogSlot(s);
  const apt = slot && (!s.selectedBuildingCode || s.selectedBuildingCode === slot.building) ? slot : null;
  return {apt:apt?.id, building:apt?.building ?? s.selectedBuildingCode, wing:apt?.wing,
    comparisonSlots:validatedComparisonSlots(s.comparisonSlots,s.planMode,catalogPlots[s.planMode])};
}

/** Called once both catalogs are available, before mounting the scene. Do not treat hydration as a camera move. */
export function hydrateCatalogLink(projects: readonly [Project1961Data, Project1961Data]) {
  catalogPlots = {base_2019:projects.flatMap(p => p.plots),sheves_2026:projects.flatMap(p => p.sheves_scenario?.plots ?? [])};
  if (useAppStore.getState().catalogLinkStatus !== 'pending') return;
  const found = resolveCatalogLink(initialSearch,projects,initialProject);
  if (!found) {
    useAppStore.setState({catalogLinkStatus:'unidentified', pendingSharedPose:null, pendingSharedPin:null,
      sectionEnabled:false, balconyFov:BALCONY_LENS.normal, travelPace:'fly'});
    return;
  }
  useAppStore.setState({catalogLinkStatus:'ready', planMode:found.plan, activeProject:found.project,
    selectedPlot:found.plot, selectedBuildingCode:found.building, selectedAptId:found.apt?.id ?? null,
    cameraPreset:presetForSelection(initialUrl.view ?? presetForProject(found.project),found.plot),
    toolsOpen:!!found.plot, comparisonSlots:found.comparisonSlots});
}

export function browseAfterUnidentifiedLink() {
  const s = useAppStore.getState();
  if (s.catalogLinkStatus !== 'unidentified') return;
  useAppStore.setState({catalogLinkStatus:'ready', cameraPreset:presetForProject(s.activeProject), selectedPlot:null,
    selectedAptId:null, selectedBuildingCode:null, toolsOpen:true,toolsTab:'plots',onboardingDismissed:true});
}
