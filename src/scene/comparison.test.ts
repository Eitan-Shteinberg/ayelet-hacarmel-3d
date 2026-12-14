import { act, createElement as h, Fragment, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { Blob as FetchBlob } from 'node:buffer';
import { resolve } from 'node:path';
import { Group, Mesh, MeshStandardMaterial, PlaneGeometry, Texture } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextLayers } from './ContextLayers';
import { TerrainLayer } from './TerrainLayer';
import { computeSolarPosition } from '../lib/solar';
import type { ApartmentSlot, Project1961Data, SceneMetadata, TerrainMode } from '../types';
import { usePlanningRecords } from '../lib/approvedNearby';
import { useAppStore } from '../store/useAppStore';
import { SeaViewReadout } from '../components/SeaViewReadout';
import { analyzeSightline } from '../lib/sightline';
import { imageryExport, regionalPixelsPerMetre, REGIONAL_PREVIEW_PIXELS_PER_METRE } from '../lib/geo';

// Exercise the real layer composition; only the mesh loaders/rendering leaves are stubs.
const setTerrain = (terrainMode:TerrainMode) => useAppStore.setState({terrainMode});
const requests: string[] = [];
const drawn = new Map<string, Group>();
let maxTextureSize=4096;
vi.mock('../store/useAppStore', async load => {
  const original = await load<typeof import('../store/useAppStore')>(), store = original.useAppStore;
  // Static-render probes should also observe the test's current site mode rather than the boot snapshot.
  const api = {...store,getInitialState:store.getState}, {useStore} = await import('zustand');
  const select = <T>(read:(s:ReturnType<typeof store.getState>)=>T) => useStore(api,read);
  return {...original,useAppStore:Object.assign(select,store)};
});
vi.mock('@react-three/fiber', () => ({ useFrame: () => {}, useThree: (read: (s: unknown) => unknown) => read({gl:{capabilities:{maxTextureSize}}}) }));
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
    draw(true); await act(async()=>{});
    expect(urls().filter(url=>url.startsWith('https:') && url.includes('World_Imagery'))).toHaveLength(4);
    await act(async()=>{await vi.advanceTimersByTimeAsync(3100);});
    expect(urls().filter(url=>url.endsWith('ground-proposed.webp'))).toHaveLength(4);
    expect(urls().filter(url=>url.startsWith('https:'))).toHaveLength(4);
    expect(useAppStore.getState().aerialStatus).toBe('fallback');
  } finally {act(()=>root.unmount()); warn.mockRestore(); vi.useRealTimers(); vi.unstubAllGlobals();}
});

describe('progressive regional satellite imagery',()=>{
  const {terrain}:SceneMetadata=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8'));
  let root:Root, holdRoads:boolean, pauseDecode:string|null, resumeDecode:(()=>void)|null;
  type Request = {signal:AbortSignal; reply:(status?:number)=>void};
  let pending:Map<string,Request[]>, blobs:Map<string,Blob>, revoked:string[];
  const state=useAppStore.getState;
  beforeEach(()=>{
    vi.useFakeTimers();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    pending=new Map();blobs=new Map();revoked=[];holdRoads=false;pauseDecode=null;resumeDecode=null;drawn.clear();
    useAppStore.setState({terrainMode:'proposed',visualStyle:'concept',satelliteOverlay:true});
    vi.stubGlobal('Blob',FetchBlob);
    vi.spyOn(console,'warn').mockImplementation(()=>{});
    let serial=0;
    vi.stubGlobal('URL',class extends URL {
      static createObjectURL(blob:Blob){const key=`blob:test-${++serial}`;blobs.set(key,blob);return key;}
      static revokeObjectURL(key:string){blobs.delete(key);revoked.push(key);}
    });
    vi.stubGlobal('Image',class {
      src='';asset='';
      async decode(){
        this.asset=await blobs.get(this.src)!.text();
        if(this.asset===pauseDecode)await new Promise<void>(resolve=>{resumeDecode=resolve;});
      }
      removeAttribute(){this.src='';}
    });
    vi.stubGlobal('fetch',vi.fn((url:string,init:RequestInit)=>{
      if(!url.startsWith('https:')&&!(holdRoads&&url.endsWith('roads-overlay.webp')))return Promise.resolve(new Response(url));
      return new Promise<Response>((res,rej)=>{
        const signal=init.signal!;
        signal.addEventListener('abort',()=>rej(signal.reason),{once:true});
        const calls=pending.get(url)??[];calls.push({signal,reply:(status=200)=>res(new Response(url,{status}))});pending.set(url,calls);
      });
    }));
    root=createRoot(document.createElement('div'));
  });
  afterEach(()=>{
    act(()=>root.unmount());useAppStore.setState(useAppStore.getInitialState());maxTextureSize=4096;
    vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  });
  const draw=(mobile:boolean,props:Partial<Parameters<typeof TerrainLayer>[0]>={},strict=false)=>act(async()=>{
    const layer=h(TerrainLayer,{terrain,clippingPlanes:[],solar:computeSolarPosition('equinox',12),isMobile:mobile,...props});
    root.render(strict?h(StrictMode,null,layer):layer);
  });
  const regionUrl=(ppm:number)=>imageryExport(terrain.regional_bounds_local,ppm,maxTextureSize);
  const preview=()=>regionUrl(REGIONAL_PREVIEW_PIXELS_PER_METRE);
  const request=(url:string)=>pending.get(url)!.at(-1)!;
  const finish=(url:string,status=200)=>act(async()=>request(url).reply(status));
  const finishOther=()=>act(async()=>{for(const [url,calls] of pending)if(url.startsWith('https:')&&!url.includes(new URL(preview()).searchParams.get('bbox')!))calls.at(-1)!.reply();});
  const material=(file:string)=>(drawn.get(file)!.children[0] as Mesh<PlaneGeometry,MeshStandardMaterial>).material;
  const regionMap=()=>material('terrain-regional.glb').map!;
  const asset=(tex:Texture)=>tex.image.asset as string;
  const uniforms=(file:string)=>{
    const shader={uniforms:{},vertexShader:'',fragmentShader:''} as Parameters<MeshStandardMaterial['onBeforeCompile']>[0];
    material(file).onBeforeCompile(shader,{} as Parameters<MeshStandardMaterial['onBeforeCompile']>[1]);
    return shader.uniforms;
  };

  it.each([false,true])('shows the aligned preview immediately and upgrades the region and crest join after 25 seconds (mobile=%s)',async mobile=>{
    await draw(mobile);
    const full=regionUrl(regionalPixelsPerMetre(mobile));
    expect(new URL(full).searchParams.get('bbox')).toBe(new URL(preview()).searchParams.get('bbox'));
    await finish(preview());
    const first=regionMap(), dispose=vi.spyOn(first,'dispose');
    expect(asset(first)).toBe(preview());
    expect(uniforms(terrain.carmel_crest.glb).joinImage.value).toBe(first);
    expect(uniforms('terrain-regional.glb').showRoad.value).toBe(true);
    expect(state()).toMatchObject({aerialStatus:'preview',aerialVisible:true});
    await act(async()=>{await vi.advanceTimersByTimeAsync(25_450);});
    expect(regionMap()).toBe(first);expect(request(full).signal.aborted).toBe(false);
    await finishOther();await finish(full);
    expect(asset(regionMap())).toBe(full);
    expect(uniforms(terrain.carmel_crest.glb).joinImage.value).toBe(regionMap());
    expect(state()).toMatchObject({aerialStatus:'ready',aerialVisible:true});
    expect(dispose).toHaveBeenCalledTimes(1);expect(pending.get(preview())).toHaveLength(1);
    expect(blobs.size).toBe(0);expect(new Set(revoked).size).toBe(revoked.length);
  });

  it('keeps preview-only coverage on a full-request timeout and waits for proposed roads before using either image',async()=>{
    holdRoads=true;await draw(false);
    const roads=[...pending.keys()].find(url=>url.endsWith('roads-overlay.webp'))!,full=regionUrl(regionalPixelsPerMetre(false));
    await finish(preview());
    expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
    expect(state().aerialVisible).toBe(false);
    await finish(roads);expect(asset(regionMap())).toBe(preview());
    expect(state().aerialVisible).toBe(true);
    await finishOther();
    await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
    expect(request(full).signal.aborted).toBe(true);
    expect(asset(regionMap())).toBe(preview());expect(state().aerialStatus).toBe('preview');
    const dispose=vi.spyOn(regionMap(),'dispose');
    await act(async()=>state().setSatelliteOverlay(false));
    expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
    expect(state().aerialVisible).toBe(false);expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('can recover directly to full quality even if the preview fails',async()=>{
    await draw(true);await finish(preview(),503);await finishOther();
    expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
    await finish(regionUrl(regionalPixelsPerMetre(true)));
    expect(state().aerialStatus).toBe('ready');expect(asset(regionMap())).toBe(regionUrl(regionalPixelsPerMetre(true)));
  });

  it('aborts an unfinished preview when full wins, and never reissues or installs it later',async()=>{
    await draw(false,{},true);const full=regionUrl(regionalPixelsPerMetre(false));
    expect(pending.get(full)).toHaveLength(1);expect(pending.get(preview())).toHaveLength(1);
    await finish(full);expect(request(preview()).signal.aborted).toBe(true);
    await finish(preview());await draw(false,{},true);expect(pending.get(preview())).toHaveLength(1);
  });

  it('releases a decoding preview when full arrives; a late decode cannot downgrade the material',async()=>{
    pauseDecode=preview();await draw(false);
    await finish(preview());expect(resumeDecode).toBeTypeOf('function');expect(blobs.size).toBe(1);
    const full=regionUrl(regionalPixelsPerMetre(false));await finish(full);
    expect(asset(regionMap())).toBe(full);expect(blobs.size).toBe(0);
    await act(async()=>resumeDecode!());expect(asset(regionMap())).toBe(full);
    expect(new Set(revoked).size).toBe(revoked.length);
  });

  it('uses the bundled region and does not claim satellite coverage when neither city image loads',async()=>{
    await draw(false);await finish(preview(),503);await finish(regionUrl(regionalPixelsPerMetre(false)),503);
    expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
    expect(uniforms(terrain.carmel_crest.glb).joinImage.value).toBe(regionMap());
    expect(state()).toMatchObject({aerialStatus:'fallback',aerialVisible:false});
  });

  it('does not contact Esri outside concept satellite mode and cancels all in-flight requests on opt-out',async()=>{
    await draw(true,{loadContext:false});await draw(true,{reference:true});
    await act(async()=>state().setVisualStyle('zoning'));await draw(true);
    await act(async()=>{state().setSatelliteOverlay(false);state().setVisualStyle('concept');});
    expect(pending.size).toBe(0);
    await act(async()=>state().setSatelliteOverlay(true));expect(pending.size).toBe(4);
    await act(async()=>state().setSatelliteOverlay(false));
    expect([...pending.values()].every(calls=>calls.length===1&&calls[0].signal.aborted)).toBe(true);
    expect(state().aerialVisible).toBe(false);expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
  });

  it('sends one regional request if the GPU cap makes the preview and full export identical',async()=>{
    maxTextureSize=1024;await draw(true);
    const full=regionUrl(regionalPixelsPerMetre(true));expect(full).toBe(preview());
    expect(pending.get(full)).toHaveLength(1);expect(pending.size).toBe(3);
    await finishOther();await finish(full);expect(state().aerialStatus).toBe('ready');
  });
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
