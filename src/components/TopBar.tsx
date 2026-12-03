import { useState } from 'react';
import {
  Compass,
  Eye,
  Info,
  Languages,
  Mountain,
  PanelRightClose,
  PanelRightOpen,
  Share2,
  Check,
  Navigation,
} from 'lucide-react';
import type { CameraPresetId } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t } from '../i18n/translations';

interface TopBarProps {
  isMobile: boolean;
  onCopyShareUrl: () => void;
}

const DESKTOP_PRESETS: { id: CameraPresetId; labelKey: 'camOverview' | 'camWestUphill' | 'camEastSea' | 'camStreet3' | 'camStreet5' }[] = [
  { id: 'overview', labelKey: 'camOverview' },
  { id: 'west_uphill', labelKey: 'camWestUphill' },
  { id: 'east_to_sea', labelKey: 'camEastSea' },
  { id: 'street3_eye', labelKey: 'camStreet3' },
  { id: 'street5_eye', labelKey: 'camStreet5' },
];

export function TopBar({ isMobile, onCopyShareUrl }: TopBarProps) {
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const setProvenanceOpen = useAppStore((s) => s.setProvenanceOpen);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const [copied, setCopied] = useState(false);

  const handleShare = () => {
    onCopyShareUrl();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <header className="fixed top-0 inset-x-0 z-30 pointer-events-none safe-top px-2.5 sm:px-4">
      <div className="flex items-center justify-between gap-2 max-w-[1600px] mx-auto">
        {/* Brand / Title pill */}
        <div className="glass-panel pointer-events-auto rounded-2xl px-3 py-2 flex items-center gap-2.5 shadow-xl min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-500 to-sky-400 flex items-center justify-center shrink-0 shadow-md shadow-blue-500/30">
            <Mountain className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-bold text-white leading-tight truncate">
              {t(lang, 'appTitle')}
            </h1>
            {!isMobile && (
              <p className="text-[11px] text-slate-300/90 leading-tight truncate">
                {t(lang, 'appSubtitle')}
              </p>
            )}
          </div>
        </div>

        {/* Desktop Camera Presets Strip */}
        {!isMobile && (
          <nav
            aria-label="Camera views"
            className="glass-panel pointer-events-auto rounded-2xl p-1 flex items-center gap-1 shadow-xl"
          >
            {DESKTOP_PRESETS.map((p) => {
              const active = cameraPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setCameraPreset(p.id)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                      : 'text-slate-200 hover:bg-slate-700/60'
                  }`}
                >
                  {p.id === 'overview' && <Compass className="w-3.5 h-3.5" />}
                  {p.id === 'east_to_sea' && <Eye className="w-3.5 h-3.5" />}
                  {p.id === 'street3_eye' && <Navigation className="w-3.5 h-3.5" />}
                  <span>{t(lang, p.labelKey)}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Right utility controls */}
        <div className="glass-panel pointer-events-auto rounded-2xl p-1 flex items-center gap-1 shadow-xl shrink-0">
          <button
            type="button"
            onClick={() => setCameraPreset('overview')}
            title={t(lang, 'resetNorth')}
            className="p-2 rounded-xl text-slate-200 hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            <Compass className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleShare}
            title={t(lang, 'shareView')}
            className="p-2 rounded-xl text-slate-200 hover:bg-slate-700/70 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setProvenanceOpen(true)}
            title={t(lang, 'sourcesBtn')}
            className="px-2 py-1.5 rounded-xl text-xs font-medium text-slate-200 hover:bg-slate-700/70 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Info className="w-4 h-4 text-sky-400" />
            {!isMobile && <span>{t(lang, 'sourcesBtn')}</span>}
          </button>

          <button
            type="button"
            onClick={toggleLang}
            className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800/90 hover:bg-slate-700 text-sky-300 border border-slate-600/60 transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{t(lang, 'langSwitch')}</span>
          </button>

          {!isMobile && (
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={sidebarOpen ? t(lang, 'collapsePanel') : t(lang, 'expandPanel')}
              className="p-2 rounded-xl text-slate-200 hover:bg-slate-700/70 transition-colors cursor-pointer"
            >
              {sidebarOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
