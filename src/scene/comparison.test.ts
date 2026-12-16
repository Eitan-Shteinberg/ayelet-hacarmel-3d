import { act, createElement as h, Fragment, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { Blob as FetchBlob } from 'node:buffer';
import { resolve } from 'node:path';
import { Group, Mesh, MeshStandardMaterial, PlaneGeometry, Texture,Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextLayers } from './ContextLayers';
import { TerrainLayer } from './TerrainLayer';
import { computeSolarPosition } from '../lib/solar';
import type { ApartmentSlot, Project1961Data, SceneMetadata, TerrainMode } from '../types';
import { usePlanningRecords } from '../lib/approvedNearby';
import { useAppStore } from '../store/useAppStore';
import { SeaViewReadout } from '../components/SeaViewReadout';
import { analyzeSightline } from '../lib/sightline';
import { AERIAL_PIXELS_PER_METRE,aerialSources,detailWindow,imageryExport, regionalPixelsPerMetre, REGIONAL_PREVIEW_PIXELS_PER_METRE } from '../lib/geo';
import {useDrone} from '../store/drone';
import {useFlightGuide,type FlightFix} from '../store/flightGuide';

// Exercise the real layer composition; only the mesh loaders/rendering leaves are stubs.
const setTerrain = (terrainMode:TerrainMode) => useAppStore.setState({terrainMode});
const requests: string[] = [];
const drawn = new Map<string, Group>();
let maxTextureSize=4096;
const groundRoots=new Map<string,Group>();
type Frame = {clock:{elapsedTime:number};camera:{position:Vector3};controls:{target:Vector3}};
let frame:(s:Frame)=>void;
vi.mock('../store/useAppStore', async load => {
  const original = await load<typeof import('../store/useAppStore')>(), store = original.useAppStore;
  // Static-render probes should also observe the test's current site mode rather than the boot snapshot.
  const api = {...store,getInitialState:store.getState}, {useStore} = await import('zustand');
  const select = <T>(read:(s:ReturnType<typeof store.getState>)=>T) => useStore(api,read);
  return {...original,useAppStore:Object.assign(select,store)};
});
vi.mock('@react-three/fiber', () => ({ useFrame: (cb:typeof frame) => {frame=cb;}, useThree: (read: (s: unknown) => unknown) => read({gl:{capabilities:{maxTextureSize}}}) }));
vi.mock('@react-three/drei', () => ({ useGLTF: (path: string) => {
  const file = path.split('/').pop()!;
  requests.push(file);
  return {scene:{clone:() => {
    const root = new Group().add(new Mesh(new PlaneGeometry(6,6).rotateX(-Math.PI/2)));
    drawn.set(file,root); return root;
  }}};
} }));
vi.mock('./Occluders', () => ({ useOccluder: () => () => {},useOccluderRoots:()=>groundRoots }));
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
  let root:Root, holdRoads:boolean, wrongSize:string|null, pauseDecode:string|null, resumeDecode:(()=>void)|null;
  type Request = {signal:AbortSignal; reply:(status?:number)=>void};
  let pending:Map<string,Request[]>, blobs:Map<string,Blob>, revoked:string[];
  const state=useAppStore.getState;
  beforeEach(()=>{
    vi.useFakeTimers();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    pending=new Map();blobs=new Map();revoked=[];holdRoads=false;wrongSize=null;pauseDecode=null;resumeDecode=null;drawn.clear();
    useAppStore.setState({terrainMode:'proposed',visualStyle:'concept',satelliteOverlay:true});
    vi.stubGlobal('Blob',FetchBlob);
    vi.spyOn(console,'warn').mockImplementation(()=>{});
    let serial=0;
    vi.stubGlobal('URL',class extends URL {
      static createObjectURL(blob:Blob){const key=`blob:test-${++serial}`;blobs.set(key,blob);return key;}
      static revokeObjectURL(key:string){blobs.delete(key);revoked.push(key);}
    });
    vi.stubGlobal('Image',class {
      src='';asset='';naturalWidth=0;naturalHeight=0;
      async decode(){
        this.asset=await blobs.get(this.src)!.text();
        if(this.asset.startsWith('https:'))[this.naturalWidth,this.naturalHeight]=new URL(this.asset).searchParams.get('size')!.split(',').map(Number);
        if(this.asset===wrongSize)this.naturalWidth=1;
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
    useDrone.setState(useDrone.getInitialState());useFlightGuide.getState().close();groundRoots.clear();
    vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  });
  const draw=(mobile:boolean,props:Partial<Parameters<typeof TerrainLayer>[0]>={},strict=false)=>act(async()=>{
    const layer=h(TerrainLayer,{terrain,clippingPlanes:[],solar:computeSolarPosition('equinox',12),isMobile:mobile,...props});
    root.render(strict?h(StrictMode,null,layer):layer);
  });
  const regionUrl=(ppm:number)=>imageryExport(terrain.regional_bounds_local,ppm,maxTextureSize);
  const preview=()=>regionUrl(REGIONAL_PREVIEW_PIXELS_PER_METRE);
  const request=(url:string)=>pending.get(url)!.at(-1)!;
  const mountFlightGround=()=>{
    const regionGround=new Group().add(new Mesh(new PlaneGeometry(4000,3000).rotateX(-Math.PI/2)));
    regionGround.position.set(-1400,65,0);
    for (const [k,v] of [['site-proposed',new Group()],['terrain-regional',regionGround],['terrain-carmel-crest',new Group()]] as const) groundRoots.set(k,v);
  };
  const finish=(url:string,status=200)=>act(async()=>request(url).reply(status));
  const advance=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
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
    expect([...pending.keys()]).toEqual([preview()]);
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
    expect(state().aerialRetryable).toBe(true);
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
    await advance(1500);
    expect(pending.get(full)).toHaveLength(1);expect(pending.get(preview())).toHaveLength(1);
    await finish(full);expect(request(preview()).signal.aborted).toBe(true);
    await finish(preview());await draw(false,{},true);expect(pending.get(preview())).toHaveLength(1);
  });

  it('releases a decoding preview when full arrives; a late decode cannot downgrade the material',async()=>{
    pauseDecode=preview();await draw(false);
    await finish(preview());expect(resumeDecode).toBeTypeOf('function');expect(blobs.size).toBe(1);
    const full=regionUrl(regionalPixelsPerMetre(false));await advance(1500);await finish(full);
    expect(asset(regionMap())).toBe(full);expect(blobs.size).toBe(0);
    await act(async()=>resumeDecode!());expect(asset(regionMap())).toBe(full);
    expect(new Set(revoked).size).toBe(revoked.length);
  });

  it('keeps aligned maps after an invalid upgrade and coalesces manual retries to only the failed source',async()=>{
    const full=regionUrl(regionalPixelsPerMetre(false));
    await draw(false,{},true);await finish(preview());await finishOther();
    const first=regionMap(),site=material('terrain-site-proposed.glb').map,crest=material(terrain.carmel_crest.glb).map;
    wrongSize=full;await finish(full);
    expect(regionMap()).toBe(first);expect(state()).toMatchObject({aerialStatus:'preview',aerialRetryable:true,aerialVisible:true});
    const twice=()=>act(async()=>{state().retryAerial();state().retryAerial();});
    await twice();expect(pending.get(full)).toHaveLength(2);expect(regionMap()).toBe(first);
    await finish(full,503);await twice();expect(pending.get(full)).toHaveLength(2);
    await advance(5_000);await twice();expect(pending.get(full)).toHaveLength(3);
    wrongSize=null;await finish(full);
    expect(state()).toMatchObject({aerialStatus:'ready',aerialRetryable:false,aerialPreference:'auto'});
    expect(material('terrain-site-proposed.glb').map).toBe(site);expect(material(terrain.carmel_crest.glb).map).toBe(crest);
    expect([...pending].filter(([url])=>url!==full).every(([,calls])=>calls.length===1)).toBe(true);
    expect(blobs.size).toBe(0);
  });

  it('aborts only stalled work and ignores its stale completion without reloading bundled maps',async()=>{
    await draw(true);await finish(preview());await finishOther();
    const full=regionUrl(regionalPixelsPerMetre(true)),old=request(full);
    await advance(12_000);expect(state().aerialRetryable).toBe(true);
    expect(old.signal.aborted).toBe(false);await act(async()=>state().retryAerial());expect(old.signal.aborted).toBe(true);
    await act(async()=>old.reply());expect(asset(regionMap())).toBe(preview());
    await finish(full);expect(asset(regionMap())).toBe(full);expect(state().aerialRetryable).toBe(false);
    expect(vi.mocked(fetch).mock.calls.filter(([url])=>String(url).endsWith('roads-overlay.webp'))).toHaveLength(1);
  });

  it('can retry the required proposed-road layer without re-requesting any valid photograph',async()=>{
    holdRoads=true;await draw(true);await finish(preview());await finishOther();await finish(regionUrl(regionalPixelsPerMetre(true)));
    const roads=[...pending.keys()].find(url=>url.endsWith('roads-overlay.webp'))!;
    await finish(roads,404);
    expect(state()).toMatchObject({aerialStatus:'fallback',aerialRetryable:true,aerialVisible:true});
    expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
    await act(async()=>state().retryAerial());await finish(roads);
    expect(state()).toMatchObject({aerialStatus:'ready',aerialRetryable:false});
    expect(uniforms('terrain-regional.glb').showRoad.value).toBe(true);
    expect([...pending].filter(([url])=>url.startsWith('https:')).every(([,calls])=>calls.length===1)).toBe(true);
  });

  it('uses only three bounded overviews on a slow project connection and cancels auto imagery if Save-Data starts',async()=>{
    const prior=Object.getOwnPropertyDescriptor(navigator,'connection');
    const net=Object.assign(new EventTarget(),{effectiveType:'slow-2g',saveData:false});
    Object.defineProperty(navigator,'connection',{configurable:true,value:net});
    try {
      await draw(false);const {site,crest}=aerialSources(terrain,false,maxTextureSize,true);
      expect([...pending.keys()]).toEqual([preview()]);
      await finish(preview());await finish(site);await finish(crest);
      for(const t of [0,1,2])await act(async()=>frame({clock:{elapsedTime:t},controls:{target:new Vector3(-1200,95,0)},camera:{position:new Vector3(-1200,120,0)}}));
      expect([...pending.keys()]).toEqual([preview(),site,crest]);
      expect([...pending.keys()].map(url=>new URL(url).searchParams.get('size'))).toEqual(['1098,888','579,960','774,990']);
      expect(state()).toMatchObject({satelliteOverlay:true,aerialVisible:true,aerialStatus:'preview',aerialRetryable:false});
      await act(async()=>{net.saveData=true;net.dispatchEvent(new Event('change'));});
      expect(state()).toMatchObject({satelliteOverlay:false,aerialVisible:false,aerialStatus:'off',aerialPreference:'auto'});
      expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
      await act(async()=>{net.saveData=false;net.dispatchEvent(new Event('change'));});
      expect(state()).toMatchObject({satelliteOverlay:true,aerialStatus:'loading'});
      expect(pending.get(preview())).toHaveLength(2);
    } finally {if(prior)Object.defineProperty(navigator,'connection',prior);else Reflect.deleteProperty(navigator,'connection');}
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
    await act(async()=>state().setSatelliteOverlay(true));await advance(1500);expect(pending.size).toBe(4);
    await act(async()=>state().setSatelliteOverlay(false));
    expect([...pending.values()].every(calls=>calls.length===1&&calls[0].signal.aborted)).toBe(true);
    expect(state().aerialVisible).toBe(false);expect(asset(regionMap())).toMatch(/terrain-regional-proposed\.webp$/);
  });

  it('sends one regional request if the GPU cap makes the preview and full export identical',async()=>{
    maxTextureSize=1024;await draw(true);
    const full=regionUrl(regionalPixelsPerMetre(true));expect(full).toBe(preview());
    expect(pending.get(full)).toHaveLength(1);expect(pending.size).toBe(1);
    await finish(full);await finishOther();expect(pending.size).toBe(3);expect(state().aerialStatus).toBe('ready');
  });

  it('swaps hover windows atomically, retaining bounds on failed, superseded and stalled decodes; revokes on opt-out',async()=>{
    mountFlightGround();
    const layer='terrain-regional.glb', tile=(x:number)=>detailWindow(x,0,40,terrain.site_bounds_local,terrain.regional_bounds_local)!;
    const url=(x:number)=>imageryExport(tile(x),AERIAL_PIXELS_PER_METRE);
    const u=()=>uniforms(layer);
    const fix=(x:number)=>({eye:[x,105,0],target:[x,104,0],position:[x,103,0]} as FlightFix);
    let t=0;
    const tick=(dt:number)=>act(async()=>frame({clock:{elapsedTime:t+=dt},camera:{position:new Vector3(0,100,0)},controls:{target:new Vector3(0,95,0)}}));
    const look=(x:number)=>useFlightGuide.setState({fix:fix(x)});
    const hover=async(x:number)=>{look(x);await tick(.25);await tick(.81);};
    useDrone.setState({active:true});await draw(true);await finish(preview());await finishOther();await finish(regionUrl(regionalPixelsPerMetre(true)));
    const baseCount=pending.size, [A,B,C]=[-960,-1440,-1920].map(url);
    await hover(-960);expect(pending.size).toBe(baseCount); // Legacy flight has no detail window.
    await act(async()=>useFlightGuide.getState().begin());
    await hover(-960);const initial=request(A);
    for(let i=1;i<=12;i++){look(-960+i);await tick(.25);}
    expect(initial.signal.aborted).toBe(false);expect(pending.get(A)).toHaveLength(1);
    await finish(A);
    const first=u().detailImage.value!, rect=u().detailRect.value.toArray(), dispose=vi.spyOn(first,'dispose');
    expect(asset(first)).toBe(A);expect(rect).toEqual([-1200,240,480,480]);
    expect(new URL(A).searchParams.get('size')).toBe('1600,1600');
    for(let i=0;i<5;i++){look(-1440+i*30);await tick(.25);}
    expect(pending.size).toBe(baseCount+1); // No requests during continuous travel through a window.
    await hover(-1440);await finish(B,503);
    expect(state()).toMatchObject({aerialStatus:'fallback',aerialVisible:true});
    expect(u().detailImage.value).toBe(first);expect(u().detailRect.value.toArray()).toEqual(rect);
    pauseDecode=C;await hover(-1920);await finish(C);expect(blobs.size).toBe(1);
    await hover(-1440);expect(request(C).signal.aborted).toBe(true);
    expect(pending.get(B)).toHaveLength(1);expect(u().detailImage.value).toBe(first);
    await act(async()=>state().retryAerial());expect(pending.get(B)).toHaveLength(2);
    expect(dispose).not.toHaveBeenCalled();await act(async()=>resumeDecode!());
    expect(u().detailRect.value.toArray()).toEqual(rect);expect(blobs.size).toBe(0);
    await finish(B);expect(dispose).toHaveBeenCalledTimes(1);expect(asset(u().detailImage.value)).toBe(B);
    expect(u().detailRect.value.toArray()).toEqual([-1680,240,480,480]);
    expect(state()).toMatchObject({aerialStatus:'ready',aerialVisible:true});
    const release=vi.spyOn(u().detailImage.value,'dispose');
    await hover(-960);await act(async()=>state().setSatelliteOverlay(false));
    expect(request(A).signal.aborted).toBe(true);expect(release).toHaveBeenCalledTimes(1);
    expect(u().showDetail.value).toBe(false);expect(state().aerialVisible).toBe(false);
    await act(async()=>state().setSatelliteOverlay(true));await finish(preview());await finishOther();await finish(regionUrl(regionalPixelsPerMetre(true)));
    await hover(-960);await finish(A);expect(asset(u().detailImage.value)).toBe(A);
    expect(state().aerialVisible).toBe(true);
  });

  it('does not request optional flight detail on data saver even with satellite explicitly enabled',async()=>{
    const prev=Object.getOwnPropertyDescriptor(navigator,'connection');
    const network=Object.assign(new EventTarget(),{saveData:true});
    Object.defineProperty(navigator,'connection',{configurable:true,value:network});
    try {
      mountFlightGround();
      useDrone.setState({active:true});useFlightGuide.getState().begin();state().setSatelliteOverlay(true);
      await draw(true);await finish(preview());await finishOther();
      useFlightGuide.setState({fix:{eye:[-1000,120,0],target:[-1000,110,0]} as FlightFix});
      for (const t of [0,1,2]) await act(async()=>frame({clock:{elapsedTime:t},camera:{position:new Vector3(-1200,100,0)},controls:{target:new Vector3(-1200,20,0)}}));
      expect(pending.size).toBe(3);expect(uniforms('terrain-regional.glb').showDetail.value).toBe(false);
      expect(state().aerialVisible).toBe(true);
      await act(async()=>{network.saveData=false;network.dispatchEvent(new Event('change'));});
      await finishOther();await finish(regionUrl(regionalPixelsPerMetre(true)));
      for (const t of [3,4]) await act(async()=>frame({clock:{elapsedTime:t},camera:{position:new Vector3()},controls:{target:new Vector3()}}));
      expect(pending.size).toBe(7);
      const request=[...pending.values()].at(-1)!.at(-1)!;
      await act(async()=>{network.saveData=true;network.dispatchEvent(new Event('change'));});
      expect(request.signal.aborted).toBe(true);expect(state().aerialVisible).toBe(true);
    } finally {if(prev)Object.defineProperty(navigator,'connection',prev);else Reflect.deleteProperty(navigator,'connection');}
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
