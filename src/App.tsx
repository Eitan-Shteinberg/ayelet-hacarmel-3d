import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  OsmBuildingInstance,
  Project1961Data,
  SceneMetadata,
  TreeTuple,
} from './types';
import { useAppStore } from './store/useAppStore';
import { t } from './i18n/translations';
import { encodeUrlState, resolveActiveProject1961 } from './lib/geo';
import { SceneCanvas } from './scene/SceneCanvas';
import { TopBar } from './components/TopBar';
import { WelcomeChooser } from './components/WelcomeChooser';
import { PlotBadgesOverlay } from './components/PlotBadgesOverlay';
import { PlotQuickBar } from './components/PlotQuickBar';
import { PlotInspectorCard } from './components/PlotInspectorCard';
import { ToolsDrawer } from './components/ToolsDrawer';
import { NavigationHud } from './components/NavigationHud';
import { BalconyHud } from './components/BalconyHud';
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
  const activeProject = useAppStore((s) => s.activeProject);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const terrainMode = useAppStore((s) => s.terrainMode);
  const visualStyle = useAppStore((s) => s.visualStyle);
  const planMode = useAppStore((s) => s.planMode);
  const season = useAppStore((s) => s.season);
  const sunHour = useAppStore((s) => s.sunHour);

  const [meta, setMeta] = useState<SceneMetadata | null>(null);
  const [p1961, setP1961] = useState<Project1961Data | null>(null);
  const [p1960, setP1960] = useState<Project1961Data | null>(null);
  const [osmBuildings, setOsmBuildings] = useState<OsmBuildingInstance[]>([]);
  const [trees, setTrees] = useState<TreeTuple[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const badgeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    document.title = t(lang, 'appTitle');
  }, [lang]);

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
      fetch(`${BASE}data/project1960-architecture.json`).then((r) => {
        if (!r.ok) throw new Error(`project1960-architecture.json HTTP ${r.status}`);
        return r.json();
      }),
    ])
      .then(([m, p61, p60]) => {
        if (!alive) return;
        setMeta(m);
        setP1961(p61);
        setP1960(p60);
      })
      .catch((err) => {
        if (alive) setLoadError(String(err));
      });

    fetch(`${BASE}data/osm-buildings.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`osm-buildings.json HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => alive && setOsmBuildings(d))
      .catch(err => console.warn('OSM context unavailable; withholding enabled-layer sightlines.', err));

    fetch(`${BASE}data/carmel-trees.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => alive && setTrees(d))
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    // Keep clean root URL while welcome chooser is still open so refreshing still shows the chooser cleanly
    if (chooserOpen) return;
    const query = encodeUrlState({
      lang,
      project: activeProject,
      plot: selectedPlot,
      apt: selectedAptId,
      view: cameraPreset,
      terrain: terrainMode,
      style: visualStyle,
      plan: planMode,
      season,
      hour: sunHour,
    });
    const nextUrl = `${window.location.pathname}${query}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    chooserOpen,
    lang,
    activeProject,
    selectedPlot,
    selectedAptId,
    cameraPreset,
    terrainMode,
    visualStyle,
    planMode,
    season,
    sunHour,
  ]);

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

  if (!activeMeta || !activeP1961 || !activeP1960 || !combinedProjects) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-950 text-slate-200 gap-3">
        <Loader2 className="w-8 h-8 text-sky-400 animate-spin" />
        <p className="text-sm font-medium">{t(lang, 'loadingScene')}</p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-slate-950">
      {/* Unobstructed Full-Bleed Interactive 3D Viewport */}
      <main className="w-full h-full">
        <SceneCanvas
          meta={activeMeta}
          p1961={activeP1961}
          p1960={activeP1960}
          combinedProjects={combinedProjects}
          osmBuildings={osmBuildings}
          trees={trees}
          badgeElMapRef={badgeElMapRef}
          isMobile={isMobile}
        />
      </main>

      {/* Crisp Zero-Portal Screen-Space 3D Plot Badges (z-10, never overlaps drawers/modals!) */}
      <PlotBadgesOverlay badges={activeMeta.plot_badges} elMapRef={badgeElMapRef} />

      {/* First-Visit Project Chooser (1961 / 1960 / Both) over live sunlit 3D hillside */}
      <WelcomeChooser />

      {/* Minimal Floating Top Bar */}
      <TopBar isMobile={isMobile} onCopyShareUrl={handleCopyShareUrl} />

      {/* First-Person Balcony HUD (supports all 17 plots across 1961 & 1960) */}
      <BalconyHud p1961={combinedProjects} />

      {/* Compact Focused Plot & Floor Card (works seamlessly for 1961, 1960, or Both) */}
      <PlotInspectorCard p1961={activeP1961} p1960={activeP1960} isMobile={isMobile} />

      {/* On-Demand Unified Tools Drawer (Layers, Sun, Section, Sources — hidden by default) */}
      <ToolsDrawer meta={activeMeta} isMobile={isMobile} />

      {/* Interactive Compass, Zoom +/- & Mouse/Keyboard Controls Guide */}
      <NavigationHud isMobile={isMobile} />

      {/* Sleek Zero-Cutoff Plot Quick Selector at Bottom Center */}
      <PlotQuickBar p1961={activeP1961} p1960={activeP1960} isMobile={isMobile} />

      {/* Data Provenance & Geodetic Accuracy Modal */}
      <ProvenanceModal meta={activeMeta} />
    </div>
  );
}

export default App;
