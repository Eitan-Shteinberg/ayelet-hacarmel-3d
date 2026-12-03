import type { ConfidenceTier, Language } from '../types';
import { t } from '../i18n/translations';

const STYLES: Record<ConfidenceTier, string> = {
  statutory_verified: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
  registry_record: 'bg-slate-500/25 text-slate-300 border-slate-400/35',
  planning_appendix_2019: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
  scenario_estimate: 'bg-violet-500/20 text-violet-200 border-violet-400/40',
  context_dem: 'bg-slate-500/25 text-slate-300 border-slate-400/35',
};

const LABEL_KEYS = {
  statutory_verified: 'confStatutory',
  registry_record: 'confRegistry',
  planning_appendix_2019: 'confAppendix',
  scenario_estimate: 'confEstimate',
  context_dem: 'confContext',
} as const;

export function ConfidenceBadge({ tier, lang }: { tier: ConfidenceTier; lang: Language }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${STYLES[tier]}`}
    >
      {t(lang, LABEL_KEYS[tier])}
    </span>
  );
}
