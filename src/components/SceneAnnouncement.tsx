import { useAppStore } from '../store/useAppStore';
import type { CameraPresetId, Project1961Data } from '../types';

const views: Record<CameraPresetId, [string,string]> = {
  overview:['Map','מפה'], west_uphill:['Uphill view','מבט במעלה ההר'], east_to_sea:['Sea view','מבט לים'],
  focus_1960:['Project 1960 view','מבט לפרויקט 1960'], focus_1961:['Project 1961 view','מבט לפרויקט 1961'],
  carmel_outlook:['Carmel aerial outlook, not a balcony','תצפית אווירית לכרמל, לא ממרפסת'],
  street3_eye:['Street 3','רחוב 3'], street5_eye:['Street 5','רחוב 5'], section:['Section','חתך'],
  balcony_west:['West balcony view','מבט מערבה מהמרפסת'], balcony_east:['East-facing view from the balcony','מבט מזרחה מהמרפסת'],
};

/** Announce deliberate scene changes, not camera coordinates, hover, sunlight frames or loading progress. */
export function SceneAnnouncement({project}: {project: Project1961Data}) {
  const lang = useAppStore(s => s.lang), scope = useAppStore(s => s.activeProject);
  const selected = useAppStore(s => s.selectedPlot), apt = useAppStore(s => s.selectedAptId);
  const preset = useAppStore(s => s.cameraPreset), terrain = useAppStore(s => s.terrainMode);
  const he = lang === 'he', slot = project.plots.find(p => p.plot===selected)?.apartments.find(a => a.id===apt);
  const description = [
    scope === 'both' ? (he ? 'שני הפרויקטים' : 'Both projects') : `${he ? 'פרויקט' : 'Project'} ${scope}`,
    selected && `${he ? 'מגרש' : 'Plot'} ${selected}`, slot && `${he ? 'קומה' : 'Floor'} ${slot.floor}`,
    views[preset][he ? 1 : 0], terrain === 'existing' ? (he ? 'מצב קיים' : 'Existing site') : (he ? 'בינוי מוצע' : 'Proposed build-out'),
  ].filter(Boolean).join(' · ');
  return <p aria-live="polite" aria-atomic="true" className="sr-only" data-scene-announcement>{description}</p>;
}
