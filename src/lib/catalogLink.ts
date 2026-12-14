import type { ApartmentSlot, PlanMode, Plot1961, Project1961Data, ProjectScope } from '../types';
import { validatedComparisonSlots, type ComparisonSlots } from './balconyComparison';
import { decodeUrlState } from './geo';

const identifiers = ['plan','project','plot','building','wing','apt'] as const;
export function needsCatalogLink(search: string) {
  const q = new URLSearchParams(search);
  return identifiers.some(k => q.has(k)) || q.has('slotA') || q.has('slotB') || q.get('view')?.startsWith('balcony') === true;
}

function cohort(projects: readonly Project1961Data[], plan: PlanMode) {
  return projects.flatMap(p => (plan === 'base_2019' ? p.plots : p.sheves_scenario?.plots ?? [])
    .map(plot => ({project:p.lottery_id, plot, plan})));
}

interface Resolved {
  project: ProjectScope;
  plan: PlanMode;
  plot: string | null;
  building: string | null;
  apt: ApartmentSlot | null;
  comparisonSlots: ComparisonSlots;
}

/** Match literal catalog IDs (including legacy IDs), never derive one from a prefix or floor. */
export function resolveCatalogLink(search: string, projects: readonly Project1961Data[], defaultScope: ProjectScope): Resolved | null {
  const q = new URLSearchParams(search), link = decodeUrlState(search);
  // decodeUrlState sanitizes ordinary preferences. An explicit but invalid identity constraint
  // must not disappear during matching (in particular, a bad project must not become an inferred one).
  if (identifiers.some(k => q.has(k) && (q.getAll(k).length !== 1 || !link[k])) ||
      (q.has('project') && q.get('project') !== link.project)) return null;
  const scope = q.has('project') ? link.project : undefined;
  let plan: PlanMode = link.plan ?? 'sheves_2026';
  const rows = (!link.plan && link.apt ? (['base_2019','sheves_2026'] as const) : [plan])
    .flatMap(p => cohort(projects,p))
    .filter(r => (!scope || scope === 'both' || scope === r.project) && (!link.plot || r.plot.plot === link.plot));
  let owner: {project:string; plot:Plot1961; plan:PlanMode} | undefined;
  let apt: ApartmentSlot | null = null;
  if (link.apt) {
    const matches = rows.flatMap(r => r.plot.apartments.filter(a => a.id === link.apt && a.plot === r.plot.plot &&
      r.plot.buildings.some(b => b.code === a.building) &&
      (!link.building || link.building === a.building) && (!link.wing || link.wing === a.wing)).map(a => ({r,a})));
    if (matches.length !== 1) return null;
    ({r:owner, a:apt} = matches[0]);
    plan = owner.plan;
  } else {
    if (link.view?.startsWith('balcony') || link.wing) return null;
    if (link.plot || link.building) {
      const matches = rows.filter(r => !link.building || r.plot.buildings.some(b => b.code === link.building));
      if (matches.length !== 1) return null;
      owner = matches[0];
    }
  }
  // A and B may intentionally span projects, independently of camera scope.
  const comparisonSlots = validatedComparisonSlots(link.comparisonSlots,plan,cohort(projects,plan).map(r => r.plot));
  const project = owner?.project;
  return {project:scope ?? (project === '1960' || project === '1961' ? project : defaultScope),
    plan, plot:owner?.plot.plot ?? null, building:apt?.building ?? link.building ?? null, apt, comparisonSlots};
}
