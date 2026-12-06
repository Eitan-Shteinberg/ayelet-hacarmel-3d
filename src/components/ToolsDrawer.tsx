import { Compass, Info, Layers, Navigation, Scissors, Sun, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { CameraPresetId, SceneMetadata, SidebarTab } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { LayersTab } from './LayersTab';
import { AnalysisTab } from './AnalysisTab';
import { frontagePreset, isStreetPreset } from '../lib/navigation';

interface ToolsDrawerProps {
  meta: SceneMetadata;
  isMobile: boolean;
  onPhotoStudy?: () => void;
}

export function ToolsDrawer({ meta, isMobile, onPhotoStudy }: ToolsDrawerProps) {
  const lang = useAppStore((s) => s.lang);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const toolsTab = useAppStore((s) => s.toolsTab);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const activeProject = useAppStore((s) => s.activeProject);
  const plotStreet = useAppStore(s => frontagePreset(s.selectedPlot));
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const setToolsOpen = useAppStore((s) => s.setToolsOpen);
  const setToolsTab = useAppStore((s) => s.setToolsTab);
  const setProvenanceOpen = useAppStore((s) => s.setProvenanceOpen);
  const tabList = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (toolsOpen) tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({preventScroll:true});
  }, [toolsOpen]);
  const close = () => {
    setToolsOpen(false);
    document.getElementById('scene-tools-toggle')?.focus({preventScroll:true});
  };

  if (!toolsOpen || cameraPreset.startsWith('balcony')) return null;

  const isHe = lang === 'he';
  const view3d: CameraPresetId =
    activeProject === '1961' ? 'focus_1961' : activeProject === '1960' ? 'focus_1960' : 'west_uphill';
  const mobileViews: { id: CameraPresetId; label: string }[] = [
    { id: view3d, label: isHe ? 'מבט 3D' : '3D' },
    { id: 'overview', label: isHe ? 'מבט על' : 'Map' },
    { id: 'street3_eye', label: isHe ? 'רח׳ 3' : 'St. 3' },
    { id: 'street5_eye', label: isHe ? 'רח׳ 5' : 'St. 5' },
  ];

  const tabs: { id: SidebarTab; labelHe: string; labelEn: string; Icon: typeof Layers }[] = [
    { id: 'layers', labelHe: 'שכבות ושטח', labelEn: 'Layers', Icon: Layers },
    { id: 'sun', labelHe: 'שמש וחתך', labelEn: 'Sun & Cut', Icon: Sun },
  ];

  return (
    <aside
      aria-label={isHe ? 'כלים ושכבות' : 'Tools & Layers'}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(); }
      }}
      className={
        isMobile
          ? 'fixed bottom-[62px] inset-x-3 z-30 max-h-[60dvh] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
          : 'fixed top-[68px] end-3 z-30 w-[312px] max-h-[calc(100dvh-146px)] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
      }
    >
      <div className="px-3 py-2 border-b border-slate-700/70 flex items-center justify-between gap-2 shrink-0">
        <div ref={tabList} role="tablist" aria-label={isHe ? 'כלים' : 'Tools'} className="flex items-center gap-1 flex-1"
          onKeyDown={e => {
            if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
            const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
            const i = buttons.indexOf(e.target as HTMLButtonElement);
            if (i < 0) return;
            e.preventDefault(); e.stopPropagation();
            const step = (e.key === 'ArrowRight') !== isHe ? 1 : -1;
            const j = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length-1 : (i+buttons.length+step)%buttons.length;
            setToolsTab(tabs[j].id); buttons[j].focus();
          }}>
          {tabs.map(({ id, labelHe, labelEn, Icon }) => {
            const active = toolsTab === id || (id === 'sun' && toolsTab === 'sections');
            return (
              <button
                key={id}
                type="button"
                onClick={() => setToolsTab(id)}
                id={`tools-tab-${id}`} role="tab" aria-selected={active} aria-controls={`tools-panel-${id}`} tabIndex={active ? 0 : -1}
                className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon aria-hidden="true" className="w-3.5 h-3.5" />
                <span>{isHe ? labelHe : labelEn}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={close}
          className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          aria-label={t(lang, 'closeBtn')}
        >
          <X aria-hidden="true" className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scroll p-3.5">
        {/* Quick Camera Angles on Mobile */}
        {isMobile && (
          <div className={`grid ${plotStreet ? 'grid-cols-3' : 'grid-cols-4'} gap-1 mb-3.5 p-1 rounded-xl bg-slate-900/80 border border-slate-700/80`}>
            {mobileViews.filter(v => !plotStreet || !isStreetPreset(v.id) || v.id === plotStreet).map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={cameraPreset === v.id}
                onClick={() => {
                  setCameraPreset(v.id);
                  setToolsOpen(false);
                }}
                className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  cameraPreset === v.id ? 'bg-blue-600 text-white shadow' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {v.id === 'overview' && <Compass className="w-3 h-3" />}
                {(v.id === 'street3_eye' || v.id === 'street5_eye') && <Navigation className="w-3 h-3" />}
                <span>{v.label}</span>
              </button>
            ))}
          </div>
        )}

        <div id="tools-panel-layers" role="tabpanel" aria-labelledby="tools-tab-layers" hidden={toolsTab !== 'layers'}>
          {toolsTab === 'layers' && <LayersTab />}
        </div>
        <div id="tools-panel-sun" role="tabpanel" aria-labelledby="tools-tab-sun" hidden={toolsTab === 'layers'}>
          {toolsTab !== 'layers' && <AnalysisTab meta={meta} />}
        </div>

        {onPhotoStudy && <button type="button" id="photo-study-open" onClick={onPhotoStudy}
          aria-haspopup="dialog" className="scene-control mt-3 min-h-11 w-full border border-slate-700">
          {isHe ? 'השוואה לתצלומי נוף' : 'Compare landscape photos'}</button>}
        <div className="mt-4 pt-3 border-t border-slate-700/70 flex items-center justify-between">
          <button
            type="button"
            onClick={e => {
              e.currentTarget.focus({preventScroll:true});
              setProvenanceOpen(true);
            }}
            className="w-full py-2 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-xs font-semibold text-sky-300 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
            <span>{t(lang, 'sourcesBtn')}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
export { Scissors };
