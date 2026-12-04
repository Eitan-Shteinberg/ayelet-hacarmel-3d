import { create } from 'zustand';
import type {
  CameraActionType,
  CameraPresetId,
  Language,
  NavigationAction,
  LayerVisibility,
  PlanMode,
  ProjectScope,
  SeasonId,
  SidebarTab,
  SightlineResult,
  TerrainMode,
  TravelPace,
  VisualStyle,
  VisibilityMode,
} from '../types';
import type { ActiveTerrainSunStudy } from '../lib/terrainHorizon';
import { decodeUrlState, inferProjectForPlot } from '../lib/geo';
import { nearbyViewAllowed, type NearbyFilter } from '../lib/nearby';
import { isNavigationAction, presetPace } from '../lib/navigation';
import { getSeasonSolarPresets, selectedMood, SUNSET_PLAYBACK_MS, MIN_SOLAR_HOUR, MAX_SOLAR_HOUR, type LightingMood } from '../lib/solar';

interface AppState {
  lang: Language;
  activeProject: ProjectScope;
  chooserOpen: boolean;
  selectedPlot: string | null;
  selectedBuildingCode: string | null;
  selectedAptId: string | null;
  hoveredAptId: string | null;
  cameraPreset: CameraPresetId;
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
  aerialStatus: 'loading' | 'ready' | 'fallback';
  aerialVisible: boolean;
  setAerialStatus: (status: AppState['aerialStatus'], visible: boolean) => void;
  layers: LayerVisibility;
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
  nearbyEnabled: boolean;
  nearbyPanelOpen: boolean;
  nearbyReturnState: {selectedPlot:string | null; selectedAptId:string | null; cameraPreset:CameraPresetId} | null;
  nearbyOpener: 'map' | 'plot' | 'tools' | 'label';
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
  selectPlot: (plot: string | null, defaultAptId?: string | null) => void;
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

const initialUrl = typeof window !== 'undefined' ? decodeUrlState(window.location.search) : {};
const hasDeepLink = Boolean(initialUrl.project || initialUrl.plot || initialUrl.apt);
const NEARBY_KEY = 'ayelet-nearby-v1';
const dismissNearby = {nearbyPanelOpen:false, nearbyReturnState:null, hoveredPlaceId:null};
function savedNearby() {
  if (typeof window === 'undefined') return false;
  try { return window.localStorage?.getItem(NEARBY_KEY) === '1'; }
  catch (error) { console.warn('Nearby preference unavailable on this device', error); return false; }
}
function rememberNearby(enabled: boolean) {
  try { window.localStorage.setItem(NEARBY_KEY, enabled ? '1' : '0'); }
  catch (error) { console.warn('Nearby preference applies to this visit only', error); }
}

function presetForProject(scope: ProjectScope): CameraPresetId {
  if (scope === '1961') return 'focus_1961';
  if (scope === '1960') return 'focus_1960';
  return 'west_uphill';
}

export const useAppStore = create<AppState>((set) => ({
  lang: initialUrl.lang ?? 'he',
  activeProject: initialUrl.project ?? (initialUrl.plot ? inferProjectForPlot(initialUrl.plot) : 'both'),
  chooserOpen: !hasDeepLink,
  selectedPlot: initialUrl.plot ?? null,
  selectedBuildingCode: null,
  selectedAptId: initialUrl.apt ?? null,
  hoveredAptId: null,
  cameraPreset:
    initialUrl.view ??
    (initialUrl.project ? presetForProject(initialUrl.project) : 'west_uphill'),
  cameraSeq: 1,
  travelPace: presetPace(initialUrl.view ?? 'west_uphill'),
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
  planMode: initialUrl.plan ?? 'base_2019',
  satelliteOverlay: initialUrl.satelliteOverlay ?? true,
  aerialStatus: 'loading',
  aerialVisible: false,
  setAerialStatus: (aerialStatus, aerialVisible) => set({ aerialStatus, aerialVisible }),
  layers: {
    p1961: true,
    p1960: true,
    otherPlanned: true,
    publicSites: true,
    retainingWalls: true,
    proposedInfrastructure: true,
    osmExisting: true,
    trees: true,
    plotBadges: true,
    contextBadges: false,
  },
  season: initialUrl.season ?? 'equinox',
  sunHour: initialUrl.hour ?? 15.5,
  visibilityMode: initialUrl.visibilityMode ?? 'clear',
  setVisibilityMode: visibilityMode => set({ visibilityMode }),
  terrainSunStudy: null,
  setTerrainSunStudy: terrainSunStudy => set({ terrainSunStudy }),
  sunsetPlayback: 'idle',
  sectionEnabled: initialUrl.view === 'section',
  sectionId: 'sec-6-6',
  sectionZ: 246.7,
  toolsOpen: false,
  nearbyEnabled: initialUrl.nearbyEnabled ?? savedNearby(),
  nearbyPanelOpen: false,
  nearbyReturnState:null,
  nearbyOpener: 'map',
  nearbyFilter: 'all',
  selectedPlaceId: null,
  hoveredPlaceId: null,
  setNearbyEnabled: nearbyEnabled => {
    rememberNearby(nearbyEnabled);
    set(nearbyEnabled ? { nearbyEnabled } : { nearbyEnabled, ...dismissNearby, selectedPlaceId:null });
  },
  openNearby: (nearbyOpener = 'label') => set(s => {
    if (!nearbyViewAllowed(s)) return s;
    if (!s.nearbyEnabled) rememberNearby(true);
    return { nearbyPanelOpen:true, nearbyEnabled:true, nearbyOpener, toolsOpen:false, helpOpen:false, hoveredPlaceId:null,
      nearbyReturnState: s.nearbyPanelOpen ? s.nearbyReturnState : {selectedPlot:s.selectedPlot,selectedAptId:s.selectedAptId,cameraPreset:s.cameraPreset} };
  }),
  // Browsing never changes selection or pose: dismissing reveals the same inspector,
  // without requesting a new camera flight or undoing an explicit Show on map.
  closeNearby: () => set(dismissNearby),
  setSelectedPlace: selectedPlaceId => set({ selectedPlaceId }),
  setHoveredPlace: hoveredPlaceId => set(s => s.hoveredPlaceId === hoveredPlaceId ? s : { hoveredPlaceId }),
  setNearbyFilter: nearbyFilter => set(s => nearbyFilter === s.nearbyFilter ? s : { nearbyFilter, hoveredPlaceId:null, selectedPlaceId:null }),
  toolsTab: 'layers',
  helpOpen: false,
  provenanceOpen: false,
  sightline: null,
  sightlineFrame: null,
  setSightlineFrame: sightlineFrame => set(s => s.sightlineFrame === sightlineFrame ? s : { sightlineFrame }),

  setLang: (lang) => set({ lang }),
  toggleLang: () => set((s) => ({ lang: s.lang === 'he' ? 'en' : 'he' })),
  setActiveProject: (activeProject, fromWelcome = false) =>
    set((s) => {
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
        sightline: keepSelection ? s.sightline : null,
        cameraPreset: shouldMoveCamera ? presetForProject(activeProject) : s.cameraPreset,
        cameraSeq: shouldMoveCamera ? s.cameraSeq + 1 : s.cameraSeq,
      };
    }),
  setChooserOpen: (chooserOpen) => set(s => ({
    chooserOpen, ...(chooserOpen && dismissNearby), sunsetPlayback: chooserOpen && s.sunsetPlayback === 'playing' ? 'paused' : s.sunsetPlayback,
  })),
  selectPlot: (plot, defaultAptId = null) =>
    set((s) => ({
      chooserOpen: false,
      activeProject:
        plot === null
          ? s.activeProject
          : s.activeProject === 'both'
            ? 'both'
            : inferProjectForPlot(plot),
      selectedPlot: plot,
      ...dismissNearby,
      travelPace: plot !== s.selectedPlot && plot !== null ? 'fly' : s.travelPace,
      selectedBuildingCode: null,
      selectedAptId: defaultAptId,
      toolsOpen: false,
      sightline: null,
      cameraPreset:
        plot === null && s.cameraPreset.startsWith('balcony')
          ? presetForProject(s.activeProject)
          : s.cameraPreset,
    })),
  selectBuildingCode: (code) => set({ selectedBuildingCode: code }),
  selectApt: (aptId, flyToBalcony = false) =>
    set((s) => ({
      selectedAptId: aptId,
      sightline: aptId ? s.sightline : null,
      cameraPreset: flyToBalcony && aptId ? 'balcony_west' : s.cameraPreset,
      ...(flyToBalcony && aptId && dismissNearby),
      cameraSeq: flyToBalcony && aptId ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  setHoveredApt: (hoveredAptId) => set({ hoveredAptId }),
  setCameraPreset: (preset) =>
    set((s) => ({
      cameraPreset: preset,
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
  setTerrainMode: (terrainMode) => set({ terrainMode }),
  setVisualStyle: (visualStyle) => set({ visualStyle }),
  setPlanMode: (planMode) =>
    set((s) => ({
      planMode,
      selectedAptId: null,
      sightline: null,
      cameraPreset: s.cameraPreset.startsWith('balcony') ? 'west_uphill' : s.cameraPreset,
      cameraSeq: s.cameraPreset.startsWith('balcony') ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  setSatelliteOverlay: (satelliteOverlay) => set(s => satelliteOverlay === s.satelliteOverlay ? s :
    { satelliteOverlay, aerialStatus: 'loading', aerialVisible: false }),
  toggleLayer: (key) =>
    set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),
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
  setToolsOpen: (toolsOpen) => set((s) => ({ toolsOpen, ...(toolsOpen && dismissNearby), helpOpen: toolsOpen ? false : s.helpOpen })),
  setToolsTab: (toolsTab) => set({ toolsTab, toolsOpen: true, ...dismissNearby }),
  setHelpOpen: (helpOpen) => set((s) => ({ helpOpen, ...(helpOpen && dismissNearby), toolsOpen: helpOpen ? false : s.toolsOpen })),
  setProvenanceOpen: (provenanceOpen) => set({ provenanceOpen, ...(provenanceOpen && dismissNearby) }),
  setSightline: (sightline) => set({ sightline }),
}));
