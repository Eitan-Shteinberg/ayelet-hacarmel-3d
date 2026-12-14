import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Group, Mesh, PlaneGeometry } from 'three';
import { expect, it, vi } from 'vitest';
import { ContextLayers } from './ContextLayers';
import { TerrainLayer } from './TerrainLayer';
import { computeSolarPosition } from '../lib/solar';
import type { ApartmentSlot, Project1961Data, SceneMetadata, TerrainMode } from '../types';
import { usePlanningRecords } from '../lib/approvedNearby';
import { useAppStore } from '../store/useAppStore';
import { SeaViewReadout } from '../components/SeaViewReadout';
import { analyzeSightline } from '../lib/sightline';

// Exercise the real layer composition; only the mesh loaders/rendering leaves are stubs.
const setTerrain = (terrainMode:TerrainMode) => useAppStore.setState({terrainMode});
const requests: string[] = [];
const drawn = new Map<string, Group>();
vi.mock('../store/useAppStore', async load => {
  const original = await load<typeof import('../store/useAppStore')>(), store = original.useAppStore;
  // Static-render probes should also observe the test's current site mode rather than the boot snapshot.
  const api = {...store,getInitialState:store.getState}, {useStore} = await import('zustand');
  const select = <T>(read:(s:ReturnType<typeof store.getState>)=>T) => useStore(api,read);
  return {...original,useAppStore:Object.assign(select,store)};
});
vi.mock('@react-three/fiber', () => ({ useFrame: () => {}, useThree: (read: (s: unknown) => unknown) => read({gl:{capabilities:{maxTextureSize:4096}}}) }));
vi.mock('@react-three/drei', () => ({ useGLTF: (path: string) => {
  const file = path.split('/').pop()!;
  requests.push(file);
  return {scene:{clone:() => {
    const root = new Group().add(new Mesh(new PlaneGeometry(6,6).rotateX(-Math.PI/2)));
    drawn.set(file,root); return root;
  }}};
} }));
vi.mock('./Occluders', () => ({ useOccluder: () => () => {} }));
vi.mock('./useArchTextures', () => ({ useArchTextures: () => ({}) }));
vi.mock('./Project1961Buildings', () => ({ Project1961Buildings: ({variant}: {variant:string}) => h('i',null,`project-${variant}`) }));
vi.mock('./ProposedInfrastructure', () => ({ ProposedInfrastructure: () => h('i',null,'planned-street-furniture') }));
vi.mock('./CityContext', () => ({ CityContext: ({visible}: {visible:boolean}) => visible ? h('i',null,'existing-city') : null }));
vi.mock('./MediterraneanSea', () => ({ MediterraneanSea: () => null }));

it('unmounts both projects, civic/neighbor masses, walls and infrastructure together; the existing city stays mounted', () => {
  const project = (id: string): Project1961Data => JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
  const props = {p1961:project('1961'),p1960:project('1960'),duskFactor:0,solarAltitude:30,
    trees:[],osmBuildings:[],badges:[],badgeElMapRef:{current:new Map()},clippingPlanes:[]};
  for (const mode of ['proposed','existing','proposed'] as const) {
    setTerrain(mode); requests.length = 0;
    const markup = renderToStaticMarkup(h(ContextLayers,props));
    expect(markup).toContain('existing-city');
    for (const leaf of ['project-1961','project-1960','planned-street-furniture']) expect(markup.includes(leaf)).toBe(mode === 'proposed');
    expect(requests).toEqual(mode === 'proposed' ? ['buildings-planned-other.glb','buildings-public.glb','retaining-walls.glb'] : []);
  }
});

it('draws the selected site and regional terrain as shadow casters, with roundabouts only on the proposed surface', () => {
  const meta: SceneMetadata = JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
  for (const mode of ['existing','proposed'] as const) {
    setTerrain(mode); requests.length = 0; drawn.clear();
    renderToStaticMarkup(h(TerrainLayer,{terrain:meta.terrain, solar:computeSolarPosition('equinox',7.5), isMobile:true, clippingPlanes:[]}));
    expect(requests.includes('roundabouts.glb')).toBe(mode === 'proposed');
    for (const file of [`terrain-site-${mode}.glb`,'terrain-regional.glb']) {
      expect(drawn.get(file)?.children[0].castShadow).toBe(true);
      expect(drawn.get(file)?.children[0].receiveShadow).toBe(true);
    }
  }
});

it('requests only the site terrain and project models before the context gate releases', () => {
  setTerrain('proposed'); requests.length=0;
  const meta:SceneMetadata=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
  renderToStaticMarkup(h(TerrainLayer,{terrain:meta.terrain,solar:computeSolarPosition('equinox',7.5),isMobile:true,clippingPlanes:[],loadContext:false}));
  const project=(id:string) => JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8')) as Project1961Data;
  const markup=renderToStaticMarkup(h(ContextLayers,{p1961:project('1961'),p1960:project('1960'),duskFactor:0,solarAltitude:30,
    trees:[],osmBuildings:[],badges:[],badgeElMapRef:{current:new Map()},clippingPlanes:[],loadContext:false}));
  expect(requests).toEqual(['terrain-site-proposed.glb']);
  expect(markup).toContain('project-1961'); expect(markup).not.toContain('planned-street-furniture'); expect(markup).not.toContain('existing-city');
});

it('gates regional maps, retries bundled albedos and leaves failed Esri tiles on the local fallback', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.useFakeTimers();
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const fetcher=vi.fn((url:string)=>url.endsWith('ground-proposed.webp')||url.startsWith('https:')
    ? Promise.resolve(new Response(null,{status:503})) : new Promise<Response>(()=>{}));
  vi.stubGlobal('fetch',fetcher);
  const root=createRoot(document.createElement('div'));
  const meta:SceneMetadata=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
  const draw=(loadContext:boolean)=>act(()=>root.render(h(TerrainLayer,{terrain:meta.terrain,solar:computeSolarPosition('equinox',7.5),
    isMobile:true,clippingPlanes:[],loadContext})));
  const urls=()=>fetcher.mock.calls.map(([url])=>url);
  try {
    setTerrain('proposed'); draw(false);
    expect(urls().some(url=>url.endsWith('ground-proposed.webp'))).toBe(true);
    expect(urls().some(url=>url.includes('regional') || url.startsWith('https:'))).toBe(false);
    draw(true);
    expect(urls().filter(url=>url.startsWith('https:') && url.includes('World_Imagery'))).toHaveLength(3);
    await act(async()=>{await vi.advanceTimersByTimeAsync(3100);});
    expect(urls().filter(url=>url.endsWith('ground-proposed.webp'))).toHaveLength(4);
    expect(urls().filter(url=>url.startsWith('https:'))).toHaveLength(3);
    expect(useAppStore.getState().aerialStatus).toBe('fallback');
  } finally {act(()=>root.unmount()); warn.mockRestore(); vi.useRealTimers(); vi.unstubAllGlobals();}
});

it.each(['records','future risk'])('requests and draws the separate annotation geometry only after %s opt-in, outside photo and existing views', async permission => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const raw=JSON.parse(readFileSync(resolve('public','data','approved-nearby.json'),'utf8'));
  const fetcher=vi.fn(async () => ({ok:true,json:async () => raw}));
  vi.stubGlobal('fetch',fetcher);
  const host=document.createElement('div'), root=createRoot(host);
  const project=(id:string):Project1961Data=>JSON.parse(readFileSync(resolve('public','data',`project${id}-architecture.json`),'utf8'));
  const props={p1961:project('1961'),p1960:project('1960'),duskFactor:0,solarAltitude:30,
    trees:[],osmBuildings:[],badges:[],badgeElMapRef:{current:new Map()},clippingPlanes:[]};
  const baseline = analyzeSightline({id:'apt',balcony_world_3js:[0,70,0]} as ApartmentSlot,[[-100,-100],[-100,100]],new Map(),[])!.result;
  const draw=async (loadContext=true, reference=false, photoStudyOpen=false) => {
    await act(async () => {root.render(h(Fragment,null,h(ContextLayers,{...props,loadContext,reference,photoStudyOpen}),
      !photoStudyOpen && !reference && h(SeaViewReadout,{result:baseline,lang:'en'})));});
    await act(async () => {await vi.dynamicImportSettled();});
  };
  try {
    useAppStore.setState({terrainMode:'proposed',cameraPreset:'balcony_west',toolsOpen:false});
    await draw(); await draw(false);
    act(() => {
      if (permission === 'records') useAppStore.getState().setApprovedNearby(true);
      else host.querySelector<HTMLInputElement>('.sea-readout input')!.click();
    });
    await draw(true,true); await draw(true,false,true);
    act(() => setTerrain('existing')); await draw();
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { setTerrain('proposed'); await vi.dynamicImportSettled(); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toMatch(/\/data\/approved-nearby\.json$/);
    const parcel=host.querySelector('[name="xplan-355-0898726-cell-760"]')!;
    expect(parcel.querySelectorAll('lineLoop')).toHaveLength(2);
    expect(parcel.querySelector('meshBasicMaterial')?.getAttribute('opacity')).toBe('0.075');
    expect(host.querySelector('lineSegments')?.getAttribute('name')).toContain('stage-a-9144-241291');
    const ringCount=raw.statutory.reduce((sum:number,c:{other_rings_xyz?:unknown[]})=>sum+1+(c.other_rings_xyz?.length??0),0);
    expect(host.querySelectorAll('[name="nearby-planning-annotations"] mesh')).toHaveLength(ringCount);
    await draw(true,true); expect(host.querySelector('[name="nearby-planning-annotations"]')).toBeNull();
    await draw(); act(() => useAppStore.getState().setApprovedNearby(false));
    expect(host.querySelector('[name="nearby-planning-annotations"]')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount()); useAppStore.setState(useAppStore.getInitialState());
    usePlanningRecords.setState({data:null,error:false}); vi.unstubAllGlobals();
  }
});
