import { Building2, ChevronDown, ChevronUp, Layers, Sun } from 'lucide-react';
import type { CameraPresetId, Project1961Data, SceneMetadata, SidebarTab } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { ExplorerTab } from './ExplorerTab';
import { LayersTab } from './LayersTab';
import { AnalysisTab } from './AnalysisTab';

interface MobileBottomSheetProps {
  meta: SceneMetadata;
  p1961: Project1961Data;
}

const MOBILE_PRESETS: { id: CameraPresetId; key: 'camOverview' | 'camWestUphill' | 'camEastSea' | 'camStreet3' | 'camStreet5' }[] = [
  { id: 'overview', key: 'camOverview' },
  { id: 'west_uphill', key: 'camWestUphill' },
  { id: 'east_to_sea', key: 'camEastSea' },
  { id: 'street3_eye', key: 'camStreet3' },
  { id: 'street5_eye', key: 'camStreet5' },
];

export function MobileBottomSheet({ meta, p1961 }: MobileBottomSheetProps) {
  const lang = useAppStore((s) => s.lang);
  const sheetSnap = useAppStore((s) => s.sheetSnap);
  const setSheetSnap = useAppStore((s) => s.setSheetSnap);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const selectedPlot = useAppStore((s) => s.selectedPlot);
  const selectedAptId = useAppStore((s) => s.selectedAptId);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);

  const plot = p1961.plots.find((p) => p.plot === selectedPlot) ?? p1961.plots[3];
  const apt = plot.apartments.find((a) => a.id === selectedAptId);

  const heightClass =
    sheetSnap === 'peek'
      ? 'h-[118px]'
      : sheetSnap === 'half'
        ? 'h-[50dvh]'
        : 'h-[82dvh]';

  const cycleSnap = () => {
    setSheetSnap(sheetSnap === 'peek' ? 'half' : sheetSnap === 'half' ? 'full' : 'peek');
  };

  const tabs: { id: SidebarTab; key: 'tabExplore' | 'tabLayers' | 'tabAnalysis'; Icon: typeof Building2 }[] = [
    { id: 'explore', key: 'tabExplore', Icon: Building2 },
    { id: 'layers', key: 'tabLayers', Icon: Layers },
    { id: 'analysis', key: 'tabAnalysis', Icon: Sun },
  ];

  return (
    <section
      aria-label="Controls"
      className={`fixed bottom-0 inset-x-0 z-30 glass-panel rounded-t-3xl shadow-2xl transition-[height] duration-300 ease-out flex flex-col safe-bottom ${heightClass}`}
    >
      {/* Drag / Tap Handle Bar */}
      <button
        type="button"
        onClick={cycleSnap}
        className="w-full pt-2 pb-1.5 px-4 flex flex-col items-center gap-1.5 shrink-0 cursor-pointer"
      >
        <div className="w-10 h-1 rounded-full bg-slate-500/80" />
        <div className="w-full flex items-center justify-between gap-2">
          <div className="text-start min-w-0">
            <div className="text-xs font-bold text-white truncate">
              {apt
                ? lang === 'he'
                  ? apt.label_he
                  : apt.label_en
                : `${t(lang, 'plotWord')} ${plot.plot} • ${plot.statutory.units} ${t(lang, 'unitsShort')} (${plot.appendix_2019.prototype})`}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              {t(lang, 'mobileTouchHint')}
            </div>
          </div>
          <span className="px-2 py-1 rounded-lg bg-slate-800/90 text-sky-300 text-[11px] font-semibold flex items-center gap-1 shrink-0">
            {sheetSnap === 'full' ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>{t(lang, 'collapsePanel')}</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>{t(lang, 'expandPanel')}</span>
              </>
            )}
          </span>
        </div>
      </button>

      {/* Compact Tab Bar (visible even in peek!) */}
      <div className="px-3 pb-2 grid grid-cols-3 gap-1.5 shrink-0">
        {tabs.map(({ id, key, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveTab(id);
                if (sheetSnap === 'peek') setSheetSnap('half');
              }}
              className={`py-1.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t(lang, key)}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body (Half & Full snaps) */}
      {sheetSnap !== 'peek' && (
        <div className="flex-1 overflow-y-auto custom-scroll px-3 pb-4 space-y-3">
          {/* Quick camera strip on mobile */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {MOBILE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setCameraPreset(p.id);
                  setSheetSnap('peek');
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border cursor-pointer ${
                  cameraPreset === p.id
                    ? 'bg-sky-500 text-slate-950 border-sky-300 font-bold'
                    : 'bg-slate-800/80 text-slate-200 border-slate-700'
                }`}
              >
                {t(lang, p.key)}
              </button>
            ))}
          </div>

          {activeTab === 'explore' && <ExplorerTab p1961={p1961} />}
          {activeTab === 'layers' && <LayersTab />}
          {activeTab === 'analysis' && <AnalysisTab meta={meta} />}
        </div>
      )}
    </section>
  );
}
