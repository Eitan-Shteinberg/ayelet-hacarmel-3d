import {afterEach,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {exploreEntry,panoramaPose} from './exploreEntry';
import {postcardLink,readPostcard,type StillScene} from './postcard';
import {registerCameraPose} from './cameraPose';
import {compositionKey,enableNotes,noteObservation,noteStill,resetNotes,useFieldNotes} from './fieldNotes';
import {initializeExploration,inspectFromFlight,observeFlightExit,openSurface,startExploration,startRidgeTour,useExploration} from '../store/exploration';
import {useFlightGuide,type FlightFix} from '../store/flightGuide';
import {useDrone} from '../store/drone';
import {useAppStore} from '../store/useAppStore';
import type {Project1961Data} from '../types';

const fix:FlightFix={position:[-2855,95,-40],home:[60,150,-30],heading:1.55,elevation:.34,
  eye:[-2860,97,-40],target:[-2760,80,-40],fov:48};
const scene:StillScene={lang:'he',planMode:'sheves_2026',terrainMode:'existing',season:'winter',sunHour:16.5,
  visibilityMode:'hazy',satelliteOverlay:false,stop:'sea',clean:false};
afterEach(()=>{useDrone.getState().exit();useFlightGuide.getState().close();enableNotes(false);
  useAppStore.setState(useAppStore.getInitialState());useExploration.setState(useExploration.getInitialState());vi.unstubAllGlobals();});
it('keeps rollout reversible and never replaces an explicit project, floor, pin, camera or layer link with the panorama',()=>{
  initializeExploration('');expect(useExploration.getState()).toMatchObject({enabled:true,panorama:true});
  initializeExploration('?explore=0');expect(useExploration.getState()).toMatchObject({enabled:false,panorama:false});
  expect(exploreEntry('',false).enabled).toBe(false);expect(exploreEntry('?explore=0',true).panorama).toBe(false);
  expect(exploreEntry('?explore=1&sat=0&lang=en',false).panorama).toBe(true);
  for(const key of ['project','plot','apt','building','wing','view','pose','pin','slotA','slotB','cut','layers','plan'])
    expect(exploreEntry(`?${key}=something`,true).panorama,key).toBe(false);
  expect(exploreEntry('?card=1&explore=1&plot=16',false).postcard).toBe(false);
  expect(panoramaPose(390,844).fov).toBeCloseTo(64,0);expect(panoramaPose(1366,768).fov).toBeCloseTo(46,0);
  expect(panoramaPose(844,390).fov).toBeGreaterThan(panoramaPose(1366,768).fov);
});
it.each([true,false])('starts guided travel only after the chosen ridge stop clears; reduced motion stays still (%s)',reduced=>{
  vi.stubGlobal('matchMedia',()=>({matches:reduced}));initializeExploration('');
  const off=observeFlightExit();
  try{
    startRidgeTour(document.createElement('button'));const g=useFlightGuide.getState();
    expect(g.action).toEqual({kind:'stop',stop:'ridge'});
    g.publish({fix:null,stop:null,next:null,mode:'still',reason:'layers',remaining:0});
    g.publish({fix,stop:'ridge',next:'terraces',mode:'still',reason:null,remaining:0});
    expect(useFlightGuide.getState().action).toEqual(reduced?{kind:'stop',stop:'ridge'}:{kind:'resume',stop:'terraces'});
    useDrone.getState().exit();startExploration();expect(useFlightGuide.getState().action).toBeNull();
  }finally{useDrone.getState().exit();off();}
});
it('shares a stationary composition and scene, never the launch point or route, and rejects malformed/unsafe tickets',()=>{
  const u=new URL(postcardLink('https://example.test/atlas/?apt=old#private',fix,scene)!);
  expect(u.searchParams.has('apt')).toBe(false);expect(u.hash).toBe('');
  expect(readPostcard(u.search)).toEqual({...scene,fix:{...fix,home:fix.position}});
  const clean=new URL(u);clean.searchParams.delete('craft');expect(readPostcard(clean.search)?.clean).toBe(true);
  expect(readPostcard(`${u.search}&lang=en`)).toBeNull();
  for(const [key,value] of [['card','2:0'],['card','1:NaN'],['card',u.searchParams.get('card')!.replace('-2855','-4000')],['hour','27'],['stop','unknown'],['plan','typo']]){
    const bad=new URL(u);bad.searchParams.set(key,value);expect(readPostcard(bad.search),key).toBeNull();
  }
  expect(postcardLink(u.href,{...fix,eye:[0,0,0]},scene)).toBeNull();
});
it('preserves the explorer, chosen floor, flight pose/stop and pins through inspection, return and final exit',()=>{
  const data:Project1961Data=JSON.parse(readFileSync(resolve('public','data','project1961-architecture.json'),'utf8'));
  const plot=data.sheves_scenario!.plots.find(p=>p.plot==='16')!;
  const s=useAppStore.getState(),pose=panoramaPose(390,844),unregister=registerCameraPose({read:()=>pose,apply:()=>true});
  const stop=observeFlightExit();useExploration.setState({enabled:true,panorama:false,noRenderer:false});
  s.selectPlot('8',null,'peek');s.setSunHour(10);
  try{
    startExploration({kind:'stop',stop:'sea'});useFlightGuide.setState({fix,stop:'sea',mode:'still',next:'ridge'});
    useDrone.getState().adjustSpeed(1);useDrone.getState().adjustSpeed(1);
    openSurface('places');expect(useDrone.getState().paused).toBe(true);
    inspectFromFlight(plot,'16');expect(useAppStore.getState().selectedPlot).toBe('16');expect(useDrone.getState().active).toBe(false);
    const apt=plot.apartments.find(a=>a.id===useAppStore.getState().selectedAptId)!;
    expect(apt.eye_height_asl_m).toBe(plot.apartments.reduce((a,b)=>Math.abs(a.eye_height_asl_m-95)<=Math.abs(b.eye_height_asl_m-95)?a:b).eye_height_asl_m);
    s.saveComparisonSlot('A',apt);s.selectApt(apt.id,true);s.setSunHour(17);startExploration();
    expect(useAppStore.getState()).toMatchObject({selectedPlot:'8',sheetSnap:'peek',sunHour:10});
    expect(useFlightGuide.getState()).toMatchObject({action:{kind:'restore',fix,stop:'sea',next:'ridge'}});
    expect(useDrone.getState().speedMultiplier).toBe(4);
    expect(useDrone.getState().axes.forward).toBe(0);
    useDrone.getState().exit();expect(useAppStore.getState()).toMatchObject({pendingSharedPose:pose,comparisonSlots:{A:{aptId:apt.id}}});
    expect(useFlightGuide.getState().enabled).toBe(false);
  }finally{stop();unregister();}
});
it('keeps challenges optional and local, checks place and direction and requires the same saved composition in both lights',()=>{
  const data=new Map<string,string>();vi.stubGlobal('localStorage',{setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)});
  noteStill('static:ridge','day');expect(data.size).toBe(0);
  enableNotes(true);noteObservation('sea',{...fix,target:fix.home},[0,0,0]);expect(useFieldNotes.getState().progress.water).toBe(false);
  noteObservation('sea',fix,fix.position);noteObservation('ridge',null,[],true);
  noteObservation('bend',null,[],true,false);expect(useFieldNotes.getState().progress.bend).toBe(false);
  noteObservation('bend',null,[],true,true);const stamp=compositionKey(fix);noteStill(stamp,'day');
  noteStill('other','sunset');expect(useFieldNotes.getState().progress.light).toBe(false);
  noteStill(stamp,'day');noteStill(stamp,'sunset');expect(useFieldNotes.getState().progress).toMatchObject({hill:true,water:true,bend:true,light:true});
  expect([...data.values()].join('')).not.toContain('2855');
  vi.stubGlobal('localStorage',{setItem:()=>{throw Error('disabled');},removeItem:()=>{throw Error('disabled');}});
  resetNotes();expect(useFieldNotes.getState()).toMatchObject({enabled:true,durable:false,progress:{light:false,hill:false}});
});
