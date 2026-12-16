import {act,createElement as h,Fragment} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ScenicOpening} from './ScenicOpening';
import ScenicDesk from './ScenicDesk';
import {RendererUnavailable} from './SceneRecovery';
import {decodeNearbyDirectory} from '../lib/useNearbyDirectory';
import {readPostcard} from '../lib/postcard';
import {enableNotes,useFieldNotes} from '../lib/fieldNotes';
import {useAppStore} from '../store/useAppStore';
import {useDrone} from '../store/drone';
import {useFlightGuide,type FlightFix} from '../store/flightGuide';
import {observeFlightExit,openSurface,useExploration} from '../store/exploration';
import type {Project1961Data} from '../types';

const json=(name:string)=>JSON.parse(readFileSync(resolve('public','data',name),'utf8'));
const project:Project1961Data=json('project1961-architecture.json'),directory=decodeNearbyDirectory(json('local-wayfinding.json'));
const fix:FlightFix={position:[-2855,95,-40],home:[-2855,95,-40],eye:[-2860,97,-40],heading:1.55,elevation:.34,target:[-2760,80,-40],fov:48};
function View({offline=false}:{offline?:boolean}) {
  const {surface,noRenderer}=useExploration(),flying=useDrone(s=>s.active);
  return h(Fragment,null,offline&&h(RendererUnavailable,{retry:()=>{}}),!noRenderer&&!flying&&h(ScenicOpening),
    surface&&h(ScenicDesk,{directory,project,directoryError:false,retryDirectory:()=>{}}));
}
async function setup(offline=false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  Object.defineProperties(HTMLDialogElement.prototype,{
    showModal:{configurable:true,value(this:HTMLDialogElement){this.open=true;}},
    close:{configurable:true,value(this:HTMLDialogElement){this.open=false;}}});
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host),stop=observeFlightExit();
  useAppStore.setState({lang:'en'});useExploration.setState({enabled:true,panorama:true});
  await act(async()=>root.render(h(View,{offline})));
  const click=async(selector:string)=>{const b=host.querySelector<HTMLButtonElement>(selector);
    expect(b,selector).not.toBeNull();await act(async()=>b!.click());};
  const named=async(text:string)=>{const b=[...host.querySelectorAll<HTMLButtonElement>('button')].find(x=>x.textContent===text);
    expect(b,text).toBeDefined();await act(async()=>b!.click());};
  return {host,click,named,unmount:()=>{act(()=>root.unmount());stop();host.remove();}};
}
afterEach(()=>{useDrone.getState().exit();useFlightGuide.getState().close();enableNotes(false);
  useExploration.setState(useExploration.getInitialState());useAppStore.setState(useAppStore.getInitialState());
  Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal');Reflect.deleteProperty(HTMLDialogElement.prototype,'close');vi.unstubAllGlobals();});
it('opens still, starts a chapter only on click, composes a stationary validated link and exits without losing the selection',async()=>{
  const {host,click,named,unmount}=await setup();
  try{
    expect(host.querySelector('#scenic-fly')).not.toBeNull();expect(useDrone.getState().active).toBe(false);
    await click('#scenic-tour');expect(useFlightGuide.getState().action).toEqual({kind:'stop',stop:'ridge'});
    act(()=>{useFlightGuide.setState({fix,stop:'sea',mode:'still'});openSurface('compose');});
    expect(useDrone.getState().paused).toBe(true);await named('Sunset');await click('#save-postcard');
    const url=new URL(host.querySelector<HTMLInputElement>('#postcard-link')!.value);
    expect(readPostcard(url.search)).toMatchObject({fix,lang:'en',stop:'sea',terrainMode:'proposed'});
    await click('.scenic-dialog header button');expect(useFlightGuide.getState().action).toEqual({kind:'pause'});
    act(()=>useDrone.getState().exit());expect(host.querySelector('#scenic-opening')).not.toBeNull();
  }finally{unmount();}
});
it('provides actual places and completes all three notes through stationary alternatives without a canvas',async()=>{
  const {host,click,named,unmount}=await setup(true);
  try{
    act(()=>useAppStore.getState().setTerrainMode('existing'));
    expect(host.querySelector('canvas')).toBeNull();await named('Place directory');expect(host.querySelector('input')).not.toBeNull();
    await click('.scenic-dialog header button');await named('Read the stops');expect(host.querySelectorAll('[data-static-stop]')).toHaveLength(5);
    expect(useFieldNotes.getState().enabled).toBe(false);await click('.scenic-dialog header button');await named('Field Notes');
    await click('#notes-enable');await named('Read the stationary stops');
    for(const id of ['ridge','sea','bend']){await click(`[data-static-stop=${id}]`);
      if(id==='bend'){expect(host.querySelector<HTMLButtonElement>('#static-observe')!.disabled).toBe(true);
        await click('#read-proposed-bend');expect(useAppStore.getState().terrainMode).toBe('existing');}
      await click('#static-observe');}
    await named('Daylight');await named('Save a stationary chapter link');await named('Sunset');await named('Save a stationary chapter link');
    expect(useFieldNotes.getState().progress).toMatchObject({hill:true,water:true,bend:true,light:true});
    await named('View Field Notes');await named('Reset notes');expect(useFieldNotes.getState().progress.light).toBe(false);
    await named('Turn off and erase');expect(useFieldNotes.getState().enabled).toBe(false);
    expect(useDrone.getState().active).toBe(false);
  }finally{unmount();}
});
