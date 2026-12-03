import { useState } from 'react';
import {
  Check,
  Compass,
  Languages,
  Mountain,
  Navigation,
  Share2,
  SlidersHorizontal,
} from 'lucide-react';
import type { CameraPresetId, ProjectScope } from '../types';
import { useAppStore } from '../store/useAppStore';

interface TopBarProps {
  isMobile: boolean;
  onCopyShareUrl: () => void;
}

const SCOPE_OPTIONS: { id: ProjectScope; he: string; en: string; activeCls: string }[] = [
  { id: '1961', he: '1961', en: '1961', activeCls: 'bg-blue-600 text-white shadow' },
  { id: '1960', he: '1960', en: '1960', activeCls: 'bg-amber-500 text-slate-950 font-extrabold shadow' },
  { id: 'both', he: 'שניהם', en: 'Both', activeCls: 'bg-sky-500 text-slate-950 font-extrabold shadow' },
];

export function TopBar({ isMobile, onCopyShareUrl }: TopBarProps) {
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const activeProject = useAppStore((s) => s.activeProject);
  const selectedPlot = useAppStore(s => s.selectedPlot);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const setChooserOpen = useAppStore((s) => s.setChooserOpen);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const setToolsOpen = useAppStore((s) => s.setToolsOpen);
  const [copied, setCopied] = useState(false);

  if (chooserOpen) return null;

  const isHe = lang === 'he';
  const isBalcony = cameraPreset === 'balcony_west' || cameraPreset === 'balcony_east';
  const isSheves = planMode === 'sheves_2026';

  const view3dPreset: CameraPresetId =
    activeProject === '1961' ? 'focus_1961' : activeProject === '1960' ? 'focus_1960' : 'west_uphill';
  const streetPreset: CameraPresetId = selectedPlot && ['1', '8', '16'].includes(selectedPlot) ? 'street5_eye' : 'street3_eye';

  const viewPills: { id: CameraPresetId; he: string; en: string; isActive: boolean }[] = [
    {
      id: view3dPreset,
      he: 'מבט 3D',
      en: '3D View',
      isActive:
        cameraPreset === 'west_uphill' ||
        cameraPreset === 'focus_1961' ||
        cameraPreset === 'focus_1960',
    },
    { id: 'overview', he: 'מבט על', en: 'Top Map', isActive: cameraPreset === 'overview' },
    {
      id: streetPreset,
      he: streetPreset === 'street5_eye' ? 'רחוב 5' : 'רחוב 3',
      en: streetPreset === 'street5_eye' ? 'Street 5' : 'Street 3',
      isActive: cameraPreset === 'street3_eye' || cameraPreset === 'street5_eye',
    },
  ];

  const mobileScenarioLabel =
    activeProject === '1960'
      ? isSheves
        ? isHe
          ? 'מקדמי • 190'
          : 'Prelim. 190'
        : isHe
          ? 'תב״ע 160'
          : 'Base 160'
      : activeProject === '1961'
        ? isSheves
          ? isHe
            ? 'שבס ~107'
            : 'Sheves'
          : isHe
            ? 'תב״ע 90'
            : 'Base 90'
        : isSheves
          ? isHe
            ? '2026 (~297)'
            : '2026'
          : isHe
            ? '2019 (250)'
            : '2019';

  const handleShare = () => {
    onCopyShareUrl();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <header className="fixed top-0 inset-x-0 z-30 pointer-events-none safe-top px-3">
      <div className="flex items-center justify-between gap-2 max-w-[1600px] mx-auto">
        {/* Start: Brand Pill + Desktop Project Scope Switcher (1961 | 1960 | Both) */}
        <div className="flex items-center gap-1.5 pointer-events-auto min-w-0">
          <button
            type="button"
            onClick={() => setChooserOpen(true)}
            title={isHe ? 'חזור לבחירת פרויקט' : 'Open project chooser'}
            className="glass-panel rounded-full px-2.5 sm:px-3 py-1.5 flex items-center gap-2 shadow-xl hover:border-sky-400/50 transition-colors cursor-pointer shrink-0"
          >
            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-500 to-sky-400 flex items-center justify-center shrink-0">
              <Mountain className="w-3.5 h-3.5 text-white" />
            </div>
            <h1 className="text-xs sm:text-sm font-bold text-white leading-none whitespace-nowrap">
              {isHe ? 'איילת הכרמל' : 'Ayelet HaCarmel'}
            </h1>
          </button>

          {/* Desktop Always-Visible 1961 | 1960 | Both Pill */}
          {!isMobile && (
            <div
              role="group"
              aria-label={isHe ? 'בחירת פרויקט' : 'Select project'}
              className="glass-panel rounded-full p-1 flex items-center gap-0.5 shadow-xl"
            >
              {SCOPE_OPTIONS.map((opt) => {
                const active = activeProject === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveProject(opt.id)}
                    className={`px-2.5 py-1 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      active ? opt.activeCls : 'text-slate-300 hover:bg-slate-700/60 hover:text-white'
                    }`}
                  >
                    {isHe ? opt.he : opt.en}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Center: Clean 3-Preset View Switcher (Desktop) */}
        {!isMobile && (
          <nav
            aria-label="Camera views"
            className="glass-panel pointer-events-auto rounded-full p-1 flex items-center gap-1 shadow-xl"
          >
            {viewPills.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setCameraPreset(p.id)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                  p.isActive
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-200 hover:bg-slate-700/60'
                }`}
              >
                {p.id === 'overview' && <Compass className="w-3.5 h-3.5" />}
                {(p.id === 'street3_eye' || p.id === 'street5_eye') && (
                  <Navigation className="w-3.5 h-3.5" />
                )}
                <span>{isHe ? p.he : p.en}</span>
              </button>
            ))}
          </nav>
        )}

        {/* End: Compact Action Pill: Tools + Share + Language */}
        <div className="glass-panel pointer-events-auto rounded-full p-1 flex items-center gap-1 shadow-xl shrink-0">
          <button
            type="button"
            onClick={() => setToolsOpen(!toolsOpen)}
            className={`px-2.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              toolsOpen ? 'bg-blue-600 text-white' : 'text-slate-100 hover:bg-slate-700/70'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{isHe ? 'כלים' : 'Tools'}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            title={isHe ? 'שתף קישור' : 'Share view'}
            className="p-1.5 rounded-full text-slate-200 hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleLang}
            className="px-2 py-1 rounded-full text-xs font-bold bg-slate-800/80 hover:bg-slate-700 text-sky-300 border border-slate-600/50 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Languages className="w-3 h-3" />
            <span>{isHe ? 'EN' : 'עב'}</span>
          </button>
        </div>
      </div>

      {/* Mobile Slim Second Pill: Always-Accessible 1961 | 1960 | Both + Scenario Chip */}
      {isMobile && !isBalcony && (
        <div className="mt-1.5 flex justify-center">
          <div className="glass-panel pointer-events-auto rounded-full p-1 shadow-xl flex items-center gap-1 max-w-[96vw]">
            <div role="group" aria-label={isHe ? 'בחירת פרויקט' : 'Select project'} className="flex items-center gap-0.5">
              {SCOPE_OPTIONS.map((opt) => {
                const active = activeProject === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveProject(opt.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                      active ? opt.activeCls : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {isHe ? opt.he : opt.en}
                  </button>
                );
              })}
            </div>
            <div className="w-px h-4 bg-slate-600/70 mx-0.5" />
            <button
              type="button"
              onClick={() => setPlanMode(isSheves ? 'base_2019' : 'sheves_2026')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap border ${
                isSheves
                  ? activeProject === '1961'
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-emerald-500 text-slate-950 border-emerald-300'
                  : 'bg-slate-800/90 text-slate-200 border-slate-600/80'
              }`}
            >
              {mobileScenarioLabel}
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
