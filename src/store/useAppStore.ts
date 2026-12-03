import { create } from 'zustand';
import type {
  CameraPresetId,
  Language,
  LayerVisibility,
  SeasonId,
  SheetSnap,
  SidebarTab,
  SightlineResult,
  TerrainMode,
  VisualStyle,
} from '../types';
import { decodeUrlState } from '../lib/geo';

interface AppState {
  lang: Language;
  selectedPlot: string | null;
  selectedBuildingCode: string | null;
  selectedAptId: string | null;
  hoveredAptId: string | null;
  cameraPreset: CameraPresetId;
  cameraSeq: number;
  terrainMode: TerrainMode;
  visualStyle: VisualStyle;
  satelliteOverlay: boolean;
  layers: LayerVisibility;
  season: SeasonId;
  sunHour: number;
  sectionEnabled: boolean;
  sectionId: string;
  sectionZ: number;
  activeTab: SidebarTab;
  sidebarOpen: boolean;
  sheetSnap: SheetSnap;
  provenanceOpen: boolean;
  sightline: SightlineResult | null;

  setLang: (lang: Language) => void;
  toggleLang: () => void;
  selectPlot: (plot: string | null, defaultAptId?: string | null) => void;
  selectBuildingCode: (code: string | null) => void;
  selectApt: (aptId: string | null, flyToBalcony?: boolean) => void;
  setHoveredApt: (aptId: string | null) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  setTerrainMode: (mode: TerrainMode) => void;
  setVisualStyle: (style: VisualStyle) => void;
  setSatelliteOverlay: (on: boolean) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setSeason: (season: SeasonId) => void;
  setSunHour: (hour: number) => void;
  setSectionEnabled: (enabled: boolean) => void;
  selectSection: (sectionId: string, z3js: number) => void;
  setSectionZ: (z3js: number) => void;
  setActiveTab: (tab: SidebarTab) => void;
  setSidebarOpen: (open: boolean) => void;
  setSheetSnap: (snap: SheetSnap) => void;
  setProvenanceOpen: (open: boolean) => void;
  setSightline: (res: SightlineResult | null) => void;
}

const initialUrl = typeof window !== 'undefined' ? decodeUrlState(window.location.search) : {};

export const useAppStore = create<AppState>((set) => ({
  lang: initialUrl.lang ?? 'he',
  selectedPlot: initialUrl.plot ?? '5',
  selectedBuildingCode: null,
  selectedAptId: initialUrl.apt ?? null,
  hoveredAptId: null,
  cameraPreset: initialUrl.view ?? 'west_uphill',
  cameraSeq: 1,
  terrainMode: initialUrl.terrain ?? 'proposed',
  visualStyle: initialUrl.style ?? 'concept',
  satelliteOverlay: false,
  layers: {
    p1961: true,
    p1960: true,
    otherPlanned: true,
    publicSites: true,
    retainingWalls: true,
    osmExisting: true,
    trees: true,
    plotBadges: true,
  },
  season: initialUrl.season ?? 'equinox',
  sunHour: initialUrl.hour ?? 15.5,
  sectionEnabled: initialUrl.view === 'section',
  sectionId: 'sec-6-6',
  sectionZ: 246.0,
  activeTab: 'explore',
  sidebarOpen: true,
  sheetSnap: 'peek',
  provenanceOpen: false,
  sightline: null,

  setLang: (lang) => set({ lang }),
  toggleLang: () => set((s) => ({ lang: s.lang === 'he' ? 'en' : 'he' })),
  selectPlot: (plot, defaultAptId = null) =>
    set((s) => ({
      selectedPlot: plot,
      selectedBuildingCode: null,
      selectedAptId: defaultAptId,
      activeTab: 'explore',
      sightline: null,
      // Keep user out of stuck balcony view if plot cleared
      cameraPreset: plot === null && s.cameraPreset.startsWith('balcony') ? 'west_uphill' : s.cameraPreset,
    })),
  selectBuildingCode: (code) => set({ selectedBuildingCode: code }),
  selectApt: (aptId, flyToBalcony = false) =>
    set((s) => ({
      selectedAptId: aptId,
      sightline: aptId ? s.sightline : null,
      cameraPreset: flyToBalcony && aptId ? 'balcony_west' : s.cameraPreset,
      cameraSeq: flyToBalcony && aptId ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  setHoveredApt: (hoveredAptId) => set({ hoveredAptId }),
  setCameraPreset: (preset) =>
    set((s) => ({
      cameraPreset: preset,
      cameraSeq: s.cameraSeq + 1,
      sectionEnabled: preset === 'section' ? true : s.sectionEnabled,
    })),
  setTerrainMode: (terrainMode) => set({ terrainMode }),
  setVisualStyle: (visualStyle) => set({ visualStyle }),
  setSatelliteOverlay: (satelliteOverlay) => set({ satelliteOverlay }),
  toggleLayer: (key) =>
    set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),
  setSeason: (season) => set({ season }),
  setSunHour: (sunHour) => set({ sunHour }),
  setSectionEnabled: (sectionEnabled) =>
    set((s) => ({
      sectionEnabled,
      cameraPreset: sectionEnabled ? 'section' : s.cameraPreset === 'section' ? 'west_uphill' : s.cameraPreset,
      cameraSeq: sectionEnabled ? s.cameraSeq + 1 : s.cameraSeq,
    })),
  selectSection: (sectionId, z3js) =>
    set((s) => ({
      sectionId,
      sectionZ: z3js,
      sectionEnabled: true,
      cameraPreset: 'section',
      cameraSeq: s.cameraSeq + 1,
    })),
  setSectionZ: (sectionZ) => set({ sectionZ }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setSheetSnap: (sheetSnap) => set({ sheetSnap }),
  setProvenanceOpen: (provenanceOpen) => set({ provenanceOpen }),
  setSightline: (sightline) => set({ sightline }),
}));
