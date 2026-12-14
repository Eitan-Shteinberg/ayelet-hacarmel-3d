import { Building2, Layers, Mountain, Satellite } from 'lucide-react';
import type { LayerVisibility } from '../types';
import { useAppStore } from '../store/useAppStore';
import { t, type TranslationKey } from '../i18n/translations';
import { availableLayer } from '../lib/comparison';
import { nearbyViewAllowed } from '../lib/nearby';
import { ApprovedNearbyControl } from './ApprovedNearbyControl';

const LAYER_ITEMS: { key: keyof LayerVisibility; labelKey: TranslationKey; swatch: string }[] = [
  { key: 'p1961', labelKey: 'layer1961', swatch: 'bg-blue-500 border-sky-300' },
  { key: 'p1960', labelKey: 'layer1960', swatch: 'bg-amber-500 border-amber-200' },
  { key: 'otherPlanned', labelKey: 'layerOtherPlanned', swatch: 'bg-slate-400 border-slate-200' },
  { key: 'publicSites', labelKey: 'layerPublic', swatch: 'bg-teal-500 border-teal-200' },
  { key: 'retainingWalls', labelKey: 'layerWalls', swatch: 'bg-stone-400 border-stone-200' },
  { key: 'proposedInfrastructure', labelKey: 'layerInfrastructure', swatch: 'bg-stone-500 border-amber-100' },
  { key: 'osmExisting', labelKey: 'layerOsm', swatch: 'bg-zinc-300 border-zinc-100' },
  { key: 'trees', labelKey: 'layerTrees', swatch: 'bg-emerald-600 border-emerald-300' },
  { key: 'plotBadges', labelKey: 'layerBadges', swatch: 'bg-sky-500 border-white' },
  { key: 'contextBadges', labelKey: 'layerContextBadges', swatch: 'bg-amber-500 border-amber-200' },
];
const GROUPS: {title: TranslationKey; note: TranslationKey; keys: (keyof LayerVisibility)[]}[] = [
  {title:'statusExisting', note:'statusExistingNote', keys:['osmExisting','trees']},
  {title:'statusStatutory', note:'statusStatutoryNote', keys:['plotBadges','contextBadges']},
  {title:'statusProposed', note:'statusProposedNote', keys:['p1961','p1960','otherPlanned','publicSites','retainingWalls','proposedInfrastructure']},
];

export function LayersTab() {
  const lang = useAppStore((s) => s.lang);
  const terrainMode = useAppStore((s) => s.terrainMode);
  const setTerrainMode = useAppStore((s) => s.setTerrainMode);
  const visualStyle = useAppStore((s) => s.visualStyle);
  const setVisualStyle = useAppStore((s) => s.setVisualStyle);
  const planMode = useAppStore((s) => s.planMode);
  const setPlanMode = useAppStore((s) => s.setPlanMode);
  const satelliteOverlay = useAppStore((s) => s.satelliteOverlay);
  const dataSaver = useAppStore(s => !s.satelliteOverlay && s.aerialPreference === 'auto');
  const aerialStatus = useAppStore(s => s.aerialStatus);
  const setSatelliteOverlay = useAppStore((s) => s.setSatelliteOverlay);
  const layers = useAppStore((s) => s.layers);
  const toggleLayer = useAppStore((s) => s.toggleLayer);
  const nearby = useAppStore(s => s.nearbyEnabled);
  const allowed = useAppStore(nearbyViewAllowed);
  const openNearby = useAppStore(s => s.openNearby);
  const setNearby = useAppStore(s => s.setNearbyEnabled);

  return (
    <div className="space-y-4">
      {/* Dual-Project Unit Scenario: 2019 Base (90 / 160) vs. Sheves + Certified SI 5281 (~107 / 190) */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Building2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>{t(lang, 'planScenarioHeading')}</span>
        </div>
        <div role="group" aria-label={t(lang,'planScenarioHeading')} className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/80 border border-slate-700/80">
          <button
            type="button"
            onClick={() => setPlanMode('base_2019')}
            aria-pressed={planMode === 'base_2019'}
            className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
              planMode === 'base_2019'
                ? 'bg-blue-600 text-white shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'planBothBase')}
          </button>
          <button
            type="button"
            onClick={() => setPlanMode('sheves_2026')}
            aria-pressed={planMode === 'sheves_2026'}
            className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
              planMode === 'sheves_2026'
                ? 'bg-emerald-500 text-slate-950 font-bold shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'planBothExpanded')}
          </button>
        </div>
        {planMode === 'sheves_2026' && (
          <p className="text-[10px] leading-snug text-emerald-200/90 bg-emerald-950/45 border border-emerald-400/30 rounded-lg px-2.5 py-1.5">
            {t(lang, 'plan1960FilingNote')} {t(lang, 'planShevesNote')}
          </p>
        )}
      </div>

      {/* Terrain surface mode */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Mountain className="w-3.5 h-3.5 text-emerald-400" />
          <span>{t(lang, 'terrainSurfaceHeading')}</span>
        </div>
        <div role="group" aria-label={t(lang,'terrainSurfaceHeading')} className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/80 border border-slate-700/80">
          <button
            type="button"
            onClick={() => setTerrainMode('proposed')}
            aria-pressed={terrainMode === 'proposed'}
            className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              terrainMode === 'proposed'
                ? 'bg-blue-600 text-white shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'terrainProposed')}
          </button>
          <button
            type="button"
            onClick={() => setTerrainMode('existing')}
            aria-pressed={terrainMode === 'existing'}
            className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              terrainMode === 'existing'
                ? 'bg-blue-600 text-white shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'terrainExisting')}
          </button>
        </div>
        <p className="text-[11px] text-slate-400">{t(lang, 'terrainCompareNote')}</p>
      </div>

      {/* Architectural vs Zoning visual mode */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span>{t(lang, 'buildingStyleHeading')}</span>
        </div>
        <div role="group" aria-label={t(lang,'buildingStyleHeading')} className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/80 border border-slate-700/80">
          <button
            type="button"
            onClick={() => setVisualStyle('concept')}
            aria-pressed={visualStyle === 'concept'}
            className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              visualStyle === 'concept'
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'styleConcept')}
          </button>
          <button
            type="button"
            onClick={() => setVisualStyle('zoning')}
            aria-pressed={visualStyle === 'zoning'}
            className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              visualStyle === 'zoning'
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t(lang, 'styleZoning')}
          </button>
        </div>
      </div>

      {/* Satellite overlay toggle */}
      <div className="rounded-xl bg-slate-900/70 border border-slate-700/80 p-3">
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Satellite className="w-4 h-4 text-sky-400" />
            <span>{t(lang, 'satelliteToggle')}</span>
          </span>
          <input
            type="checkbox"
            checked={visualStyle !== 'zoning' && satelliteOverlay}
            disabled={visualStyle === 'zoning'}
            onChange={(e) => setSatelliteOverlay(e.target.checked)}
            className="w-4 h-4 accent-sky-500 cursor-pointer"
          />
        </label>
        <p className="text-[10px] text-slate-400 mt-1">{t(lang, 'satelliteNote')}</p>
        {dataSaver && <p className="text-[11px] text-slate-300 mt-1">{t(lang,'aerialDataSaver')}</p>}
        {(visualStyle === 'zoning' || satelliteOverlay) && <p role="status" className="text-[10px] mt-1 text-slate-300">
          {t(lang, visualStyle === 'zoning' ? 'aerialZoning' : aerialStatus === 'fallback' ? 'aerialFallback' : aerialStatus === 'preview' ? 'aerialPreview' : aerialStatus === 'loading' ? 'aerialLoading'
            : terrainMode === 'proposed' ? 'aerialProposed' : 'aerialExisting')}
        </p>}
      </div>

      <div className="rounded-xl bg-slate-900/70 border border-slate-700/80 px-3 text-xs">
        <label className="flex items-center justify-between min-h-11 cursor-pointer">
          {lang === 'he' ? 'מקומות ורחובות בסביבה' : 'Nearby places & streets'}
          <input type="checkbox" checked={nearby} onChange={event => setNearby(event.target.checked)} />
        </label>
        {nearby && allowed && <button type="button" className="min-h-11 underline" onClick={() => openNearby('tools')}>
          {lang === 'he' ? 'פתיחת מדריך הסביבה' : 'Open Nearby guide'}</button>}
        {!allowed && <p className="pb-2">{lang === 'he' ? 'התוויות מוסתרות במצב צפייה זה.' : 'Labels are hidden in this view.'}</p>}
      </div>
      {/* Visibility checkboxes */}
      <div className="space-y-1.5">
        <h3 className="text-xs font-semibold text-slate-200">{t(lang, 'visibilityHeading')}</h3>
        {GROUPS.map(group => <fieldset key={group.title} className="rounded-xl border border-slate-700 p-2 space-y-1">
          <legend className="px-1 font-semibold text-xs">{group.title === 'statusStatutory'
            ? (lang === 'he' ? 'תכניות מאושרות ורשומות שלב א׳' : 'Approved plans and Stage A records') : t(lang,group.title)}</legend>
          <p className="text-[11px] text-slate-400">{group.title === 'statusStatutory' && `${t(lang,group.title)}. `}{t(lang,group.note)}</p>
          {LAYER_ITEMS.filter(item => group.keys.includes(item.key)).map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-900/60 hover:bg-slate-800/80 border border-slate-800 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs text-slate-200">
                <span className={`w-3 h-3 rounded-sm border shrink-0 ${item.swatch}`} />
                <span>{t(lang, item.labelKey)}</span>
              </span>
              <input
                type="checkbox"
                disabled={!availableLayer(item.key, terrainMode, visualStyle)}
                checked={layers[item.key] && availableLayer(item.key, terrainMode, visualStyle)}
                onChange={() => toggleLayer(item.key)}
                className="w-4 h-4 accent-blue-500 cursor-pointer"
              />
            </label>
          ))}
          {group.title === 'statusStatutory' && <ApprovedNearbyControl />}
        </fieldset>)}
      </div>
    </div>
  );
}
