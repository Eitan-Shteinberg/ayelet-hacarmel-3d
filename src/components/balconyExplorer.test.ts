import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement as h, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balconyEntrySlot } from '../lib/balcony';
import { DeckStudy } from '../lib/apartmentViews';
import { decodeDeckIndex } from '../lib/decodeDeckIndex';
import { getSeasonSolarPresets } from '../lib/solar';
import { useAppStore } from '../store/useAppStore';
import type { Project1961Data, SceneMetadata } from '../types';
import { BalconyHud } from './BalconyHud';
import { PlotInspectorCard } from './PlotInspectorCard';
import { ProvenanceModal } from './ProvenanceModal';

const load = (id: string): Project1961Data => JSON.parse(readFileSync(resolve('public', 'data', `project${id}-architecture.json`), 'utf8'));
const p1961 = load('1961'), p1960 = load('1960');
const twin = p1961.plots.find((p) => p.plot === '1')!;
const first = twin.apartments[0];
const secondBuilding = twin.buildings[1];
const top = twin.apartments.find((a) => a.building === secondBuilding.code && a.floor === secondBuilding.floors)!;

it('resolves a real west-facing slot in the active building, preserving an explicit choice', () => {
  const slots = [{ ...top, id: 'east', primary_aspect: 'E', floor: top.floor + 1 }, ...twin.apartments];
  expect(balconyEntrySlot(slots, secondBuilding.code, first.id)).toBe(top);
  expect(balconyEntrySlot(slots, first.building, first.id)).toBe(first);
  expect(balconyEntrySlot([slots[0]], secondBuilding.code, null)).toBeUndefined();
});

describe('balcony & inspector without a scene renderer', () => {
  let host: HTMLDivElement, root: Root;
  const mount = (mobile = true) => act(() => root.render(h(StrictMode, null,
    h(BalconyHud, { p1961: { ...p1961, plots: [...p1961.plots, ...p1960.plots] } }),
    h(PlotInspectorCard, { p1961, p1960, isMobile: mobile }),
  )));
  const button = (name: string) => {
    const b = [...host.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
    if (!b) throw new Error(`Missing button: ${name}`);
    return b;
  };
  const click = (b: HTMLElement) => act(() => b.click());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useAppStore.setState({ ...useAppStore.getInitialState(), selectedPlot: twin.plot, lang: 'en', chooserOpen: false, season: 'winter' });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useAppStore.setState(useAppStore.getInitialState());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('enters sunset from the inspector on the chosen twin, turns in place, and steps floors without turning back', () => {
    mount();
    click(button(secondBuilding.name_en));
    click(button('Sunset View'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: top.id, cameraPreset: 'balcony_west', sunHour: getSeasonSolarPresets('winter').sunset });
    expect(host.querySelector('.balcony-eye')?.textContent).toContain(top.balcony_world_3js[1].toFixed(1));
    click(button('Turn around · toward the apartment'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: top.id, cameraPreset: 'balcony_east' });
    click(button('Floor Down'));
    const lower = twin.apartments.find((a) => a.id === useAppStore.getState().selectedAptId);
    expect(lower).toMatchObject({ building: top.building, floor: top.floor - 1 });
    expect(useAppStore.getState().cameraPreset).toBe('balcony_east');
    click(button('Exit Balcony View'));
    expect(document.activeElement).toBe(button('Sunset View'));
  });

  it('identifies the center wing and disables floor stepping at its boundary; the 60 m chip keeps the full-scene measurement', () => {
    const expanded = {...p1960,plots:p1960.sheves_scenario!.plots};
    const central = expanded.plots.find(p => p.plot === '29')!.apartments.find(a => a.wing === 'C')!;
    const index = decodeDeckIndex(JSON.parse(readFileSync(resolve('public','data','apartment-views.json'),'utf8')),[p1961,p1960]);
    useAppStore.setState({selectedAptId:central.id,selectedPlot:central.plot,selectedBuildingCode:central.building,
      planMode:'sheves_2026',cameraPreset:'balcony_west',balconyFov:31});
    act(() => root.render(h(DeckStudy.Provider,{value:{index,error:false,retry:vi.fn()}},h(BalconyHud,{p1961:expanded}))));
    const chip = host.querySelector('summary')!;
    expect(chip.getAttribute('aria-label')).toContain('1960 · Plot 29 · Building 29 · Floor 1 · Wing: Center · 2026 preliminary filing');
    expect(button('Floor Up').disabled).toBe(true);
    click(button('Floor Up'));
    expect(useAppStore.getState()).toMatchObject({selectedAptId:central.id,balconyFov:31,cameraPreset:'balcony_west'});
    const clear = index['1960_alternate'].get(central.id)!.clear;
    expect(chip.textContent).toContain(`${clear}/7`);
    click(chip);
    act(() => {
      useAppStore.getState().toggleLayer('osmExisting');
      useAppStore.getState().setSightline({aptId:central.id,clearRays:7,totalRays:7,verdict:'clear',rays:[],treesChecked:false,
        treesInClearRays:0,nearestBlockerDistM:null,blockerSummary:null,coastDistanceKm:2});
    });

    expect(chip.textContent).toContain(`${clear}/7`);
    expect(clear).not.toBe(7);
    expect(host.querySelector('.sea-readout')?.closest('details')?.textContent).toContain('What if? · visible layers7/7');
    act(()=>useAppStore.getState().selectApt('sh-p29-f05-n'));
    expect(chip.querySelector('i')?.dataset.verdict).toBe('glimpse');
    click(button('Carmel outlook · leave balcony for aerial view'));
    expect(useAppStore.getState()).toMatchObject({selectedAptId:'sh-p29-f05-n',cameraPreset:'carmel_outlook'});
    expect(host.querySelector('.balcony-hud')).toBeNull();
  });

  it.each(['he','en'] as const)('shows both Plot 16 F6 north water scores before opening the mobile evidence and restores focus on Escape (%s)', lang => {
    const expanded={...p1961,plots:p1961.sheves_scenario!.plots};
    const index=decodeDeckIndex(JSON.parse(readFileSync(resolve('public','data','apartment-views.json'),'utf8')),[p1961,p1960]);
    useAppStore.setState({lang,selectedAptId:'sh-p16-f06-n',selectedPlot:'16',selectedBuildingCode:'16',planMode:'sheves_2026',cameraPreset:'balcony_west'});
    act(()=>root.render(h(DeckStudy.Provider,{value:{index,error:false,retry:vi.fn()}},h(BalconyHud,{p1961:expanded,isMobile:true}))));
    const status=host.querySelector<HTMLDetailsElement>('.balcony-mobile-status')!,chip=status.querySelector('summary')!;
    const unit=lang==='he'?'מ׳':'m';
    const bands=Array.from(chip.querySelectorAll('.balcony-sea-band'));
    expect(bands.map(b=>b.textContent)).toEqual([`60 ${unit}: 0/7`,`500 ${unit}: 6/7`]);
    expect(bands.map(b=>b.querySelector('i')?.dataset.verdict)).toEqual(['blocked','clear']);
    expect(chip.getAttribute('aria-label')).toContain(lang==='he'?'קומה 6 · אגף: צפון':'Floor 6 · Wing: North');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    click(chip);expect(status.open).toBe(true);
    const carmel=status.querySelector<HTMLButtonElement>('.balcony-mobile-evidence > button')!;
    carmel.focus();
    act(()=>carmel.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
    expect(status.open).toBe(false);expect(document.activeElement).toBe(chip);
    click(host.querySelector<HTMLButtonElement>('.balcony-elevator [aria-keyshortcuts=PageUp]')!);
    expect(useAppStore.getState().selectedAptId).toBe('sh-p16-f07-n');
    click(host.querySelector<HTMLButtonElement>('.balcony-optics button')!);
    expect(useAppStore.getState().balconyFov).toBeLessThan(46);
  });

  it('keeps current lighting and explicit floor when entering on desktop, and expires the first-entry hint at 3s', () => {
    mount(false);
    click(button(first.label_en));
    const hour = useAppStore.getState().sunHour;
    click(button('Balcony View'));
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: first.id, cameraPreset: 'balcony_west', sunHour: hour });
    act(() => vi.advanceTimersByTime(2999));
    expect(host.textContent).toContain('Drag to look around');
    act(() => vi.advanceTimersByTime(1));
    expect(host.textContent).not.toContain('Drag to look around');
  });

  it('dismisses the hint on a pointer drag, not a hover, and does not repeat it on re-entry', () => {
    mount();
    click(button('Balcony View'));
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { buttons: 0 })); });
    expect(host.textContent).toContain('Drag to look around');
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 })); });
    expect(host.textContent).not.toContain('Drag to look around');
    click(button('Exit Balcony View'));
    click(button('Balcony View'));
    expect(host.textContent).not.toContain('Drag to look around');
  });

  it('distinguishes the default balcony sector from in-frame samples and warns about uncertain obstructions', () => {
    mount(); click(button('Balcony View'));
    const aptId = useAppStore.getState().selectedAptId!;
    const rays = Array.from({length:7},(_,i) => ({
      clear: i%2 === 0, bearingDeg:294-8*i, blockerKind: i%2 === 0 ? null : 'city' as const,
      heightSource: i%2 === 0 ? null : i===1 ? 'gba_lod1_ml' : i===3 ? 'xplan_statutory_max' : 'class_prior', estimatedHeight:i%2 === 1, treeOnClearRay:i === 0,
    }));
    act(() => useAppStore.setState({sightline:{ aptId, rays, clearRays:4,totalRays:7,verdict:'partial',coastDistanceKm:2.6,
      treesChecked:true,treesInClearRays:1,nearestBlockerDistM:100,blockerSummary:'city' }, sightlineFrame:0b0011100}));
    const result = host.querySelector('.sea-readout')!;
    expect(result.textContent).toContain('4/7 open to sea');
    expect(result.textContent).toContain('2/3 clear in frame');
    expect(result.textContent).toContain('Estimated roof height');
    expect(result.textContent).toContain('GlobalBuildingAtlas ML height estimate');
    expect(result.textContent).toContain('Approved statutory plot ceiling (not an as-built roof survey)');
    act(()=>useAppStore.getState().setLang('he'));
    expect(result.textContent).toContain('אומדן גובה מ־GlobalBuildingAtlas (ML)');
    expect(result.textContent).toContain('תקרת גובה מאושרת בתב״ע (לא מדידת גג בנוי)');
    act(()=>useAppStore.getState().setLang('en'));
    expect(result.textContent).toContain('Crowns on clear path');
    expect(result.querySelectorAll('i[data-in-frame=true]')).toHaveLength(3);
    click(button('Turn around · toward the apartment'));
    act(() => useAppStore.getState().setSightlineFrame(0));
    expect(result.textContent).toContain('4/7 open to sea');
    expect(result.textContent).toContain('No samples in frame');
  });

  it('links to official permit files separately from statutory rights and explains aggregate city evidence', () => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal:{configurable:true,value(this:HTMLDialogElement){this.open=true;}},
      close:{configurable:true,value(this:HTMLDialogElement){this.open=false;}},
    });
    const opener = document.body.appendChild(document.createElement('button')); opener.focus();
    const meta: SceneMetadata = JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
    act(() => { useAppStore.getState().setProvenanceOpen(true); root.render(h(ProvenanceModal,{meta})); });
    const permit = host.querySelector<HTMLAnchorElement>('a[href="https://www.mordotcarmel.org/iturbakashot/"]');
    expect(permit?.textContent).toBe('Search permit applications');
    expect(host.querySelector('a[href="https://www.mordotcarmel.org/"]')).not.toBeNull();
    expect(host.textContent).toContain('The model is not a permit');
    expect(host.textContent).toContain('Stage A filings with recorded addresses');
    expect(host.textContent).toContain('Project updated: 16/02/2025');
    expect(host.textContent).toContain('Designation record: 16/02/2026');
    expect(host.textContent).toContain('100 m spaceborne segments');
    const skyline=[...host.querySelectorAll('details')].find(el=>el.querySelector('summary')?.textContent?.startsWith('City skyline:'));
    expect(skyline?.textContent).toContain('ML trial only');
    expect(skyline?.textContent).toContain('Approved statutory plot ceiling (not an as-built roof survey)');
    expect(skyline?.querySelector('a[href*="3050181.pdf#page="]')).not.toBeNull();
    expect(skyline?.textContent).toContain(`${meta.osm_city.statutory_towers!.applied} mapped standing buildings`);
    expect(skyline?.textContent).toContain('public city uses 0 Atlas heights');
    expect(skyline?.textContent).toContain(String(meta.osm_city.atlas_study!.experiment.reference_errors.mapped_levels_x_3_1m.rmse_m));
    expect(skyline?.textContent).toContain('Independently confirmed additions: 0');
    expect(host.querySelector('tbody tr')?.textContent).toContain(String(meta.terrain.elevation_audit.survey_cv.all.rmse_m));
    const audit = [...host.querySelectorAll('details')].find(el => el.textContent.includes('City buildings most often obscuring'));
    expect(audit?.querySelectorAll('li')).toHaveLength(meta.osm_city.top_sightline_blockers.length);
    expect(audit?.textContent).toContain('not as distinct real homes');
    const dialog=host.querySelector<HTMLDialogElement>('dialog[open]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    act(() => dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
    expect(useAppStore.getState().provenanceOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
    opener.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype,'close');
  });

  it('keeps direct sunset/day switching and the full lighting menu accessible from the same deck', () => {
    useAppStore.getState().setLightingMood('day');
    mount();
    click(button('Balcony View'));
    const apt = useAppStore.getState().selectedAptId;
    click(button('Switch to sunset light'));
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('winter').sunset);
    click(button('Switch to daylight'));
    expect(useAppStore.getState().sunHour).toBe(getSeasonSolarPresets('winter').day);
    click(host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Dusk');
    expect(useAppStore.getState()).toMatchObject({ selectedAptId: apt, cameraPreset: 'balcony_west' });
  });
});
