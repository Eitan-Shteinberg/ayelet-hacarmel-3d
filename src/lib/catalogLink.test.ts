import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect, it} from 'vitest';
import type {Project1961Data} from '../types';
import {adjacentBalconySlot, balconyLocation} from './balcony';
import {resolveCatalogLink} from './catalogLink';

const load = (id:string):Project1961Data => JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
const projects = [load('1961'),load('1960')];
const find = (search:string) => resolveCatalogLink(search,projects,'both');
const plot = projects[1].plots.find(p => p.plot === '33')!;
const apt = plot.apartments.find(a => a.building === '33B' && a.wing === 'N')!;

it('resolves every legacy slot by literal identity and never guesses a plan from the id spelling', () => {
  for (const project of projects) for (const [plan, plots] of [
    ['base_2019',project.plots], ['sheves_2026',project.sheves_scenario!.plots],
  ] as const) for (const p of plots) for (const a of p.apartments) {
    const found = find(`?apt=${a.id}`);
    expect(found).toMatchObject({project:project.lottery_id,plan,plot:p.plot,building:a.building});
    expect(found?.apt).toBe(a);
  }
  const ambiguous = {...projects[1],sheves_scenario:{...projects[1].sheves_scenario!,plots:[plot]}};
  expect(resolveCatalogLink(`?apt=${apt.id}`,[projects[0],ambiguous],'both')).toBeNull();
  expect(resolveCatalogLink(`?plan=sheves&apt=${apt.id}`,[projects[0],ambiguous],'both')?.plan).toBe('sheves_2026');
});

it('honors every explicit identity constraint, including malformed, duplicate and conflicting fields', () => {
  const valid = `?apt=${apt.id}&view=balcony_west`;
  expect(find(`${valid}&plan=base&project=both&plot=33&building=33B&wing=N`)).toMatchObject({project:'both',apt});
  for (const mismatch of ['plan=sheves','plan=oops','plan=','project=1961','project=nope&plot=33','plot=32','plot=999',
    'building=33A','building=','building=x%2Fy','wing=S','wing=garbled','plot=33&plot=32','apt=nonexistent']) {
    expect(find(`${valid}&${mismatch}`),mismatch).toBeNull();
  }
  for (const incomplete of ['?apt=nope','?apt=%20','?view=balcony_east','?plot=33&view=balcony_west','?wing=N']) {
    expect(find(incomplete)).toBeNull();
  }
  expect(find('?project=1960&building=33B')).toMatchObject({plan:'sheves_2026',plot:'33',building:'33B',apt:null});
  expect(find('?plot=33&project=1961')).toBeNull();
});

it('never steps into a different wing, twin, plot, or nonadjacent floor, or chooses a replacement deck', () => {
  const next = plot.apartments.find(a => a.floor === apt.floor+1 && a.building === apt.building && a.wing === apt.wing)!;
  const other = plot.apartments.filter(a => a.id !== next.id);
  expect(adjacentBalconySlot(plot.apartments,apt,1)).toBe(next);
  expect(adjacentBalconySlot([...other,{...next,plot:'different'}],apt,1)).toBeUndefined();
  expect(adjacentBalconySlot([...other,next,{...next,id:'ambiguous'}],apt,1)).toBeUndefined();
  expect(balconyLocation(projects[1],'32',apt.id).apt).toBeUndefined();
  expect(balconyLocation(projects[1],'33',null).apt).toBeUndefined();
  expect(balconyLocation(projects[1],null,'unknown').apt).toBeUndefined();
  expect(balconyLocation(projects[1],null,apt.id).apt).toBe(apt);
});

it('hydrates only exact pins in the active cohort, independent of camera project, without duplicating a deck', () => {
  const a = projects[0].plots[0].apartments[0];
  const q = `?project=1961&plan=base&slotA=base,${a.plot},${a.id}`;
  expect(find(`${q}&slotB=base,33,${apt.id}`)?.comparisonSlots.B).toEqual({plan:'base_2019',plot:'33',aptId:apt.id});
  for (const bad of [`base,${a.plot},${a.id}`, `sheves,33,${apt.id}`,`base,32,${apt.id}`,'base,33,unknown',
    `base,33,${apt.id}&slotB=base,33,${apt.id}`, `base,33,${apt.id},extra`]) {
    expect(find(`${q}&slotB=${bad}`)?.comparisonSlots).toEqual({A:{plan:'base_2019',plot:a.plot,aptId:a.id},B:null});
  }
});
