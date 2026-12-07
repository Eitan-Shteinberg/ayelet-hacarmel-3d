import { useAppStore } from '../store/useAppStore';
import type { Language } from '../types';

export function FutureSightlineToggle({lang, describedBy}: {lang: Language; describedBy?: string}) {
  const enabled = useAppStore(s => s.futureSightlineRisk), available = useAppStore(s => s.terrainMode === 'proposed');
  const toggle = useAppStore(s => s.setFutureSightlineRisk);
  return <label className="pointer-events-auto inline-flex min-h-6 cursor-pointer items-center gap-1.5"
    title={lang === 'he' ? 'מציג גם רשומות תכנון. אינו משנה את מדידת המבט הנוכחי.' : 'Also shows planning records. Does not change the current sea-view measurement.'}>
    <input type="checkbox" checked={available && enabled} disabled={!available} aria-describedby={describedBy}
      onChange={e => toggle(e.target.checked)} className="accent-cyan-400" />
    {lang === 'he' ? 'בדיקת סיכון מתכניות עתידיות' : 'Check future plan risk'}
  </label>;
}
