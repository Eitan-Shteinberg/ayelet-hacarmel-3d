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
import type { CameraPresetId } from '../types';
import { useAppStore } from '../store/useAppStore';

interface TopBarProps {
  isMobile: boolean;
  onCopyShareUrl: () => void;
}

const VIEW_PILLS: { id: CameraPresetId; he: string; en: string }[] = [
  { id: 'west_uphill', he: 'מבט 3D', en: '3D View' },
  { id: 'overview', he: 'מבט על', en: 'Top Map' },
  { id: 'street3_eye', he: 'רחוב 3', en: 'Street' },
];

export function TopBar({ isMobile, onCopyShareUrl }: TopBarProps) {
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const setToolsOpen = useAppStore((s) => s.setToolsOpen);
  const [copied, setCopied] = useState(false);

  const handleShare = () => {
    onCopyShareUrl();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <header className="fixed top-0 inset-x-0 z-30 pointer-events-none safe-top px-3">
      <div className="flex items-center justify-between gap-2 max-w-[1600px] mx-auto">
        {/* Compact Brand Pill */}
        <div className="glass-panel pointer-events-auto rounded-full px-3 py-1.5 flex items-center gap-2 shadow-xl">
          <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-500 to-sky-400 flex items-center justify-center shrink-0">
            <Mountain className="w-3.5 h-3.5 text-white" />
          </div>
          <h1 className="text-xs sm:text-sm font-bold text-white leading-none whitespace-nowrap">
            {lang === 'he' ? 'איילת הכרמל • 1961 / 1960' : 'Ayelet HaCarmel • 1961 / 1960'}
          </h1>
        </div>

        {/* Clean 3-Preset View Switcher (Desktop) */}
        {!isMobile && (
          <nav
            aria-label="Camera views"
            className="glass-panel pointer-events-auto rounded-full p-1 flex items-center gap-1 shadow-xl"
          >
            {VIEW_PILLS.map((p) => {
              const active = cameraPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setCameraPreset(p.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-slate-200 hover:bg-slate-700/60'
                  }`}
                >
                  {p.id === 'overview' && <Compass className="w-3.5 h-3.5" />}
                  {p.id === 'street3_eye' && <Navigation className="w-3.5 h-3.5" />}
                  <span>{lang === 'he' ? p.he : p.en}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Compact Action Pill: Tools + Share + Language */}
        <div className="glass-panel pointer-events-auto rounded-full p-1 flex items-center gap-1 shadow-xl shrink-0">
          <button
            type="button"
            onClick={() => setToolsOpen(!toolsOpen)}
            className={`px-2.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              toolsOpen
                ? 'bg-blue-600 text-white'
                : 'text-slate-100 hover:bg-slate-700/70'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{lang === 'he' ? 'כלים' : 'Tools'}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            title={lang === 'he' ? 'שתף קישור' : 'Share view'}
            className="p-1.5 rounded-full text-slate-200 hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={toggleLang}
            className="px-2 py-1 rounded-full text-xs font-bold bg-slate-800/80 hover:bg-slate-700 text-sky-300 border border-slate-600/50 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Languages className="w-3 h-3" />
            <span>{lang === 'he' ? 'EN' : 'עב'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
