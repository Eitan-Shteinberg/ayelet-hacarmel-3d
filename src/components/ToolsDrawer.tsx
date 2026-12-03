import { Info, Layers, Scissors, Sun, X } from 'lucide-react';
import type { SceneMetadata, SidebarTab } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';
import { LayersTab } from './LayersTab';
import { AnalysisTab } from './AnalysisTab';

interface ToolsDrawerProps {
  meta: SceneMetadata;
  isMobile: boolean;
}

export function ToolsDrawer({ meta, isMobile }: ToolsDrawerProps) {
  const lang = useAppStore((s) => s.lang);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const toolsTab = useAppStore((s) => s.toolsTab);
  const setToolsOpen = useAppStore((s) => s.setToolsOpen);
  const setToolsTab = useAppStore((s) => s.setToolsTab);
  const setProvenanceOpen = useAppStore((s) => s.setProvenanceOpen);

  if (!toolsOpen) return null;

  const tabs: { id: SidebarTab; labelHe: string; labelEn: string; Icon: typeof Layers }[] = [
    { id: 'layers', labelHe: 'שכבות ושטח', labelEn: 'Layers', Icon: Layers },
    { id: 'sun', labelHe: 'שמש וחתך', labelEn: 'Sun & Cut', Icon: Sun },
  ];

  return (
    <aside
      aria-label={lang === 'he' ? 'כלים ושכבות' : 'Tools & Layers'}
      className={
        isMobile
          ? 'fixed bottom-[66px] inset-x-3 z-30 max-h-[60dvh] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
          : 'fixed top-[68px] end-3 z-30 w-[312px] max-h-[calc(100dvh-146px)] glass-panel rounded-2xl shadow-2xl flex flex-col overflow-hidden'
      }
    >
      <div className="px-3 py-2 border-b border-slate-700/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 flex-1">
          {tabs.map(({ id, labelHe, labelEn, Icon }) => {
            const active = toolsTab === id || (id === 'sun' && toolsTab === 'sections');
            return (
              <button
                key={id}
                type="button"
                onClick={() => setToolsTab(id)}
                className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{lang === 'he' ? labelHe : labelEn}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setToolsOpen(false)}
          className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          aria-label={t(lang, 'closeBtn')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scroll p-3.5">
        {toolsTab === 'layers' ? <LayersTab /> : <AnalysisTab meta={meta} />}

        <div className="mt-4 pt-3 border-t border-slate-700/70 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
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
