import { useEffect, useRef } from 'react';
import { Compass, Mountain, Navigation, SlidersHorizontal } from 'lucide-react';
import type { CameraPresetId, ProjectScope } from '../types';
import { useAppStore } from '../store/useAppStore';
import { LightingPill } from './LightingPill';
import { nearbyViewAllowed } from '../lib/nearby';
import { frontagePreset, isStreetPreset } from '../lib/navigation';
import { CopyViewAction } from './CopyViewAction';
import type { CopyViewResult } from '../lib/sceneClock';
import './sceneNavigation.css';

interface TopBarProps {
  isMobile: boolean;
  onCopyShareUrl?: () => Promise<CopyViewResult>;
}

const scopes: ProjectScope[] = ['1961', '1960', 'both'];

export function TopBar({ isMobile, onCopyShareUrl }: TopBarProps) {
  const lang = useAppStore((s) => s.lang);
  const toggleLang = useAppStore((s) => s.toggleLang);
  const activeProject = useAppStore((s) => s.activeProject);
  const plotStreet = useAppStore(s => frontagePreset(s.selectedPlot));
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const chooserOpen = useAppStore((s) => s.chooserOpen);
  const setChooserOpen = useAppStore((s) => s.setChooserOpen);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const toolsOpen = useAppStore((s) => s.toolsOpen);
  const setToolsOpen = useAppStore((s) => s.setToolsOpen);
  const nearbyAllowed = useAppStore(nearbyViewAllowed);
  const nearbyOpen = useAppStore(s => s.nearbyPanelOpen);
  const openNearby = useAppStore(s => s.openNearby);
  const closeNearby = useAppStore(s => s.closeNearby);
  const chooserButton = useRef<HTMLButtonElement>(null);
  const wasChooserOpen = useRef(chooserOpen);

  useEffect(() => {
    if (wasChooserOpen.current && !chooserOpen) chooserButton.current?.focus({ preventScroll: true });
    wasChooserOpen.current = chooserOpen;
  }, [chooserOpen]);

  if (chooserOpen || cameraPreset.startsWith('balcony')) return null;

  const he = lang === 'he';
  const view3d: CameraPresetId =
    activeProject === '1961' ? 'focus_1961' : activeProject === '1960' ? 'focus_1960' : 'west_uphill';
  const street = plotStreet ?? (isStreetPreset(cameraPreset) ? cameraPreset : 'street3_eye');
  const streetNumber = street === 'street5_eye' ? 5 : 3;
  const views: { id: CameraPresetId; label: string; short: string; active: boolean; Icon?: typeof Compass }[] = [
    { id: view3d, label: he ? 'מבט תלת־ממדי' : '3D View', short: '3D',
      active: ['west_uphill', 'focus_1961', 'focus_1960'].includes(cameraPreset) },
    { id: 'overview', label: he ? 'מבט על' : 'Top Map', short: he ? 'מפה' : 'Map',
      active: cameraPreset === 'overview', Icon: Compass },
    { id: street, label: `${he ? 'רחוב' : 'Street'} ${streetNumber}`, short: he ? 'רחוב' : 'Street',
      active: cameraPreset === street, Icon: Navigation },
  ];
  const projectLabel = he ? 'בחירת פרויקט' : 'Choose project';
  const toolsLabel = he ? 'כלים' : 'Tools';
  return (
    <header className="scene-nav fixed top-0 inset-x-0 z-30 safe-top pointer-events-none">
      <div className="scene-nav-layout">
        <div className="scene-nav-row">
          <div className="scene-nav-panel glass-panel">
            <button type="button" ref={chooserButton} onClick={() => setChooserOpen(true)}
              className="scene-control scene-nav-brand" aria-label={projectLabel}
              title={projectLabel} aria-haspopup="dialog">
              <Mountain size={19} aria-hidden="true" />
              <span className="scene-nav-wordmark">{he ? 'איילת הכרמל' : 'Ayelet HaCarmel'}</span>
            </button>
            <div role="group" aria-label={projectLabel} className="flex items-center gap-0.5">
              {scopes.map((id) => (
                <button key={id} type="button" aria-pressed={activeProject === id}
                  onClick={() => setActiveProject(id)} data-scope={id} className="scene-control">
                  {id === 'both' ? (he ? 'שניהם' : 'Both') : id}
                </button>
              ))}
            </div>
          </div>
          <nav aria-label={he ? 'זוויות צפייה' : 'Camera views'} className="scene-nav-panel glass-panel">
            {views.map(({ id, label, short, active, Icon }) => (
              <button key={id} type="button" className="scene-control" aria-pressed={active}
                aria-label={label} title={plotStreet === id
                  ? `${label} · ${he ? 'מבט מהרחוב לכיוון הבניין, לא דרך גישה' : 'View toward the building, not an access route'}` : label}
                onClick={() => setCameraPreset(id)}>
                {Icon && !isMobile && <Icon aria-hidden="true" size={14} />}
                {isMobile ? short : label}
              </button>
            ))}
          </nav>
        </div>
        <div className="scene-nav-row">
          <div className="pointer-events-auto min-w-0 max-w-full"><LightingPill /></div>
          <div className="scene-nav-panel glass-panel">
            {nearbyAllowed && cameraPreset === 'overview' && <button type="button" id="nearby-open-map"
              className="scene-control" aria-expanded={nearbyOpen} aria-haspopup="dialog"
              onClick={() => nearbyOpen ? closeNearby() : openNearby('map')}>{he ? 'בסביבה' : 'Nearby'}</button>}
            <button type="button" id="scene-tools-toggle" className="scene-control" aria-expanded={toolsOpen}
              aria-label={toolsLabel} title={toolsLabel} onClick={() => setToolsOpen(!toolsOpen)}>
              <SlidersHorizontal aria-hidden="true" size={16} />
              {!isMobile && toolsLabel}
            </button>
            <CopyViewAction onCopy={onCopyShareUrl}/>
            <button type="button" className="scene-control text-sky-300" onClick={toggleLang}
              aria-label={he ? 'החלפה לאנגלית' : 'Switch to Hebrew'} title={he ? 'English' : 'עברית'}>
              <span lang={he ? 'en' : 'he'}>{he ? 'EN' : 'עב'}</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
