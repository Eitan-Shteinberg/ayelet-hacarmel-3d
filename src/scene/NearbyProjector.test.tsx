import sceneMetadata from '../../public/data/scene-metadata.json?raw';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Vector3, type Object3D } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { NearbyLabelsOverlay } from '../components/NearbyLabelsOverlay';
import type { ExistingPlace, NearbyDirectory } from '../lib/nearby';
import { useAppStore } from '../store/useAppStore';
import type { SceneMetadata } from '../types';
import { NearbyProjector } from './NearbyProjector';
import { NearbyLabelDepth } from './nearbyOcclusion';
import { SEA_SURFACE_Y } from '../lib/coast';

type Frame = {camera: PerspectiveCamera; clock:{elapsedTime:number}; controls:{target:Vector3};
  size:{width:number;height:number;left:number;top:number}};
let nextFrame: (state: Frame) => void;
let roots = new Map<string,Object3D>();
vi.mock('@react-three/fiber', () => ({useFrame: (fn: typeof nextFrame) => {nextFrame=fn;}}));
vi.mock('./Occluders', () => ({useOccluderRoots: () => roots}));
const meta: SceneMetadata = JSON.parse(sceneMetadata);
const park: ExistingPlace = {id:'park',name_en:'City park',name_he:'פארק עירוני',kind:'landmark',in_model:true,status:'existing',
  pos_local:[0,80],y_asl_m:0,lat:0,lon:0,source:'fixture',source_url:'https://example.org/',verified_date:'2026-01-01'};
const directory: NearbyDirectory = {verified_date:park.verified_date,places:[park,{...park,id:'away',kind:'destination',in_model:false}],planned_streets:[],
  neighborhood_center:park,departure:park,route4:[],coastline:[],regional_bounds_local:[-200,-200,200,200],attribution:'test'};
afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState()); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('projects into ordinary DOM, honors HUD and plot rectangles, and activates only the directory', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  useAppStore.setState({nearbyEnabled:true,lang:'en',cameraPreset:'overview',sunHour:12,season:'equinox',
    sectionEnabled:false,chooserOpen:false,selectedPlot:'16'});
  const ground = new PlaneGeometry(400,400).rotateX(-Math.PI/2);
  roots = new Map([['site-proposed',new Mesh(ground)],['terrain-regional',new Mesh(ground)]]);
  const camera = new PerspectiveCamera(65,1.5,.1,1200);
  const target = new Vector3(0,SEA_SURFACE_Y+4,-80);
  camera.position.set(0,35,0); camera.lookAt(target);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const labelRefs = {current:new Map<string,HTMLButtonElement>()}, plotBadgeRefs = {current:new Map<string,HTMLDivElement>()};
  const state = {camera,controls:{target},size:{width:600,height:400,left:0,top:0},clock:{elapsedTime:0}};
  const tick = () => { state.clock.elapsedTime+=.2; act(()=>nextFrame(state)); };
  const render = () => act(() => root.render(<>
    <NearbyLabelsOverlay directory={directory} labelRefs={labelRefs}/>
    <NearbyProjector directory={directory} labelRefs={labelRefs} plotBadgeRefs={plotBadgeRefs}
      terrain={meta.terrain} isMobile/>
  </>));
  const rect = () => DOMRect.fromRect ? DOMRect.fromRect({x:280,y:165,width:40,height:30}) :
    new DOMRect(280,165,40,30);
  try {
    const depth = vi.spyOn(NearbyLabelDepth.prototype,'hidesLabel');
    render();
    const el = labelRefs.current.get('park')!;
    expect(el.parentElement?.parentElement).toBe(host); expect(labelRefs.current.has('away')).toBe(false);
    Object.defineProperties(el,{offsetWidth:{get:()=>90},offsetHeight:{get:()=>32}});
    expect(el.tabIndex).toBe(-1); tick();
    expect(el.getAttribute('aria-hidden')).toBe('false'); expect(el.tabIndex).toBe(0);
    expect(el.style.transform).toBe('translate3d(255.0px,184.0px,0)');
    const checked = depth.mock.calls.length;
    camera.lookAt(0,35,20); state.clock.elapsedTime+=.02; act(() => nextFrame(state));
    expect(el.tabIndex).toBe(-1);
    camera.lookAt(target); state.clock.elapsedTime+=.02; act(() => nextFrame(state));
    expect(el.tabIndex).toBe(0);
    expect(depth.mock.calls.length).toBe(checked); // Clip/reenter on paint-only frames.
    const initialPose = camera.position.clone();
    act(() => el.focus()); expect(useAppStore.getState().hoveredPlaceId).toBe('park');
    act(() => el.click());
    expect(useAppStore.getState()).toMatchObject({selectedPlaceId:'park',nearbyPanelOpen:true,nearbyOpener:'label',
      selectedPlot:'16',focusPoint:null});
    expect(camera.position.equals(initialPose)).toBe(true);
    act(() => useAppStore.getState().setLang('he')); expect(el.textContent).toBe('פארק עירוני');
    const sheet = host.appendChild(document.createElement('aside'));
    sheet.setAttribute('role','dialog'); sheet.getBoundingClientRect=rect;
    tick(); expect(el.tabIndex).toBe(-1); sheet.remove();
    const badge = document.createElement('div'); badge.getBoundingClientRect=rect;
    plotBadgeRefs.current.set('16',badge); tick(); expect(el.tabIndex).toBe(-1);
    badge.style.visibility='hidden'; tick(); expect(el.tabIndex).toBe(0);
    const wall = new Mesh(new BoxGeometry(50,60,2),new MeshBasicMaterial());
    wall.position.set(0,20,-40); roots=new Map([...roots,['city',wall]]); render(); tick();
    expect(el.tabIndex).toBe(-1); roots=new Map(roots); roots.delete('city'); render(); tick();
    expect(el.tabIndex).toBe(0);
    camera.lookAt(0,35,20); tick(); expect(el.getAttribute('aria-hidden')).toBe('true');
    camera.lookAt(target);
    act(() => { useAppStore.getState().setNearbyFilter('destination'); useAppStore.getState().setSelectedPlace('away'); });
    tick(); expect(labelRefs.current.size).toBe(1); expect(el.tabIndex).toBe(0);
    act(() => useAppStore.getState().closeNearby());
    tick(); expect(el.tabIndex).toBe(0);
    for (const patch of [{cameraPreset:'balcony_east' as const},{cameraPreset:'balcony_west' as const},
      {sectionEnabled:true},{cameraPreset:'section' as const},{sunsetPlayback:'playing' as const},
      {sunHour:22},{chooserOpen:true},{provenanceOpen:true},{nearbyEnabled:false}]) {
      act(() => useAppStore.setState({nearbyEnabled:true,cameraPreset:'overview',chooserOpen:false,provenanceOpen:false,sectionEnabled:false,
        sunsetPlayback:'idle',sunHour:12,...patch}));
      expect(labelRefs.current.size).toBe(0);
    }
  } finally { act(()=>root.unmount()); host.remove(); }
});
