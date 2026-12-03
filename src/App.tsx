import { useCallback, useEffect, useState } from 'react';
import { Building2, Layers, Loader2, Sun } from 'lucide-react';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  SidebarTab,
  TreeTuple,
} from './types';
import { useAppStore } from './store/useAppStore';
import { t } from './i18n/translations';
import { encodeUrlState } from './lib/geo';
import { SceneCanvas } from './scene/SceneCanvas';
import { TopBar } from './components/TopBar';
import { ExplorerTab } from './components/ExplorerTab';
import { LayersTab } from './components/LayersTab';
import { AnalysisTab } from './components/AnalysisTab';
import { BalconyHud } from './components/BalconyHud';
import { MobileBottomSheet } from './components/MobileBottomSheet';
import { ProvenanceModal } from './components/ProvenanceModal';

const BASE = import.meta.env.BASE_URL;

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

export function App() {
  const isMobile = useIsMobile();
  const lang = useAppStore((s) => s.lang);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const terrainMode = useAppStore((s) => s.terrainMode);
  const visualStyle = useAppStore((s) => s.visualStyle);
  const season = useAppStore((s) => s.season);
  const sunHour = useAppStore((s) => s.sunHour);

  const [meta, setMeta] = useState<SceneMetadata | null>(null);
  const [p1961, setP1961] = useState<Project1961Data | null>(null);
  const [osmBuildings, setOsmBuildings] = useState<OsmBuildingInstance[]>([]);
  const [trees, setTrees] = useState<TreeTuple[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Sync HTML dir & lang attributes dynamically for flawless Hebrew RTL / English LTR
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    document.title = t(lang, 'appTitle');
  }, [lang]);

  // Progressive static JSON data load (hero 1961 + metadata first, context right alongside)
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch(`${BASE}data/scene-metadata.json`).then((r) => {
        if (!r.ok) throw new Error(`scene-metadata.json HTTP ${r.status}`);
        return r.json();
      }),
      fetch(`${BASE}data/project1961-architecture.json`).then((r) => {
        if (!r.ok) throw new Error(`project1961-architecture.json HTTP ${r.status}`);
        return r.json();
      }),
    ])
      .then(([m, p]) => {
        if (!alive) return;
        setMeta(m);
        setP1961(p);
      })
      .catch((err) => {
        if (alive) setLoadError(String(err));
      });

    // Stream background context instances asynchronously
    fetch(`${BASE}data/osm-buildings.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => alive && setOsmBuildings(d))
      .catch(() => {});

    fetch(`${BASE}data/carmel-trees.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => alive && setTrees(d))
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  // Keep shareable URL query state cleanly synced
  useEffect(() => {
    const query = encodeUrlState({
      lang,
      plot: selectedPlot,
      apt: selectedAptId,
      view: cameraPreset,
      terrain: terrainMode,
      style: visualStyle,
      season,
      hour: sunHour,
    });
    const nextUrl = `${window.location.pathname}${query}`;
    window.history.replaceState(null, '', nextUrl);
  }, [lang, selectedPlot, selectedAptId, cameraPreset, terrainMode, visualStyle, season, sunHour]);

  const handleCopyShareUrl = useCallback(() => {
    navigator.clipboard?.writeText(window.location.href).catch(() => {});
  }, []);

  if (loadError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-950 text-red-300 p-6 text-sm">
        Failed to load scene data: {loadError}
      </div>
    );
  }

  if (!meta || !p1961) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-950 text-slate-200 gap-3">
        <Loader2 className="w-8 h-8 text-sky-400 animate-spin" />
        <p className="text-sm font-medium">{t(lang, 'loadingScene')}</p>
      </div>
    );
  }

  const tabs: { id: SidebarTab; key: 'tabExplore' | 'tabLayers' | 'tabAnalysis'; Icon: typeof Building2 }[] = [
    { id: 'explore', key: 'tabExplore', Icon: Building2 },
    { id: 'layers', key: 'tabLayers', Icon: Layers },
    { id: 'analysis', key: 'tabAnalysis', Icon: Sun },
  ];

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-slate-950">
      {/* Full-Bleed Interactive 3D Viewport */}
      <main className="w-full h-full">
        <SceneCanvas
          meta={meta}
          p1961={p1961}
          osmBuildings={osmBuildings}
          trees={trees}
          isMobile={isMobile}
        />
      </main>

      {/* Top Navigation & Camera Preset Bar */}
      <TopBar isMobile={isMobile} onCopyShareUrl={handleCopyShareUrl} />

      {/* Balcony First-Person Elevator / Aspect HUD */}
      <BalconyHud p1961={p1961} />

      {/* Desktop Collapsible Side Inspector (Right in RTL, Left in LTR via inset-inline-start) */}
      {!isMobile && sidebarOpen && (
        <aside className="fixed top-[72px] bottom-4 start-4 z-20 w-[352px] glass-panel rounded-3xl shadow-2xl flex flex-col overflow-hidden">
          <div className="p-2 border-b border-slate-700/70 grid grid-cols-3 gap-1 shrink-0">
            {tabs.map(({ id, key, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t(lang, key)}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto custom-scroll p-3.5">
            {activeTab === 'explore' && <ExplorerTab p1961={p1961} />}
            {activeTab === 'layers' && <LayersTab />}
            {activeTab === 'analysis' && <AnalysisTab meta={meta} />}
          </div>
        </aside>
      )}

      {/* Mobile Thumb-Zone 3-State Bottom Sheet */}
      {isMobile && <MobileBottomSheet meta={meta} p1961={p1961} />}

      {/* Data Provenance, Georeferencing Accuracy & Inquiry Modal */}
      <ProvenanceModal meta={meta} />
    </div>
  );
}

export default App;
