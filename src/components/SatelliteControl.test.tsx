import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useAppStore} from '../store/useAppStore';
import {SatelliteControl, SatelliteLayerSettings} from './SatelliteControl';

let host:HTMLDivElement, root:Root;
const state=useAppStore.getState;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('localStorage',{setItem:vi.fn()});
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  useAppStore.setState({...useAppStore.getInitialState(),lang:'en'});
});
afterEach(() => {
  act(()=>root.unmount());host.remove();useAppStore.setState(useAppStore.getInitialState());
  vi.unstubAllGlobals();
});
const find=(id:string)=>host.querySelector<HTMLButtonElement>(`#${id}`)!;
const click=(id:string)=>act(()=>find(id).click());

it.each(['en','he'] as const)('identifies an off link and allows a direct choice in an accessible nonmodal %s control',lang => {
  useAppStore.setState({lang,satelliteOverlay:false,aerialOrigin:'link',aerialPreference:'off'});
  const keys=vi.fn();
  act(()=>root.render(<div onKeyDown={keys}><SatelliteControl/><SatelliteLayerSettings/><button id="outside">Outside</button></div>));
  const trigger=find('satellite-control');
  expect(host.querySelectorAll('#satellite-control')).toHaveLength(1);
  expect(trigger.textContent).toContain(lang==='he'?'לוויין':'Satellite');
  expect(trigger.getAttribute('aria-label')).toContain('sat=0');
  expect(trigger.parentElement?.dir).toBe(lang==='he'?'rtl':'ltr');expect(trigger.getAttribute('aria-expanded')).toBe('false');
  click('satellite-control');const group=host.querySelector('[role=group]')!;
  expect(trigger.getAttribute('aria-controls')).toBe(group.id);expect(group.textContent).toContain('© Esri World Imagery');
  click('satellite-enable');expect(state()).toMatchObject({satelliteOverlay:true,aerialPreference:'on',aerialOrigin:'saved'});
  expect(trigger.parentElement?.dataset.satelliteState).toBe('loading');expect(find('layers-satellite-disable')).toBeTruthy();
  act(()=>{find('satellite-disable').focus();find('satellite-disable').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
  expect(keys).not.toHaveBeenCalled();expect(document.activeElement).toBe(trigger);expect(trigger.getAttribute('aria-expanded')).toBe('false');
  click('satellite-control');act(()=>find('outside').focus());expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('distinguishes partial imagery, fallback and on; retry neither toggles nor changes the preference or navigation', () => {
  useAppStore.setState({satelliteOverlay:true,aerialStatus:'preview',aerialVisible:true,aerialRetryable:true,approvedNearby:true});
  const before=state();
  act(()=>root.render(<SatelliteControl/>));click('satellite-control');
  const wrap=find('satellite-control').parentElement!;
  expect(wrap.dataset).toMatchObject({satelliteState:'preview',satelliteRetryable:'true'});
  click('satellite-retry');
  expect(find('satellite-retry')).toBeNull();
  expect(state()).toMatchObject({aerialRetrySeq:before.aerialRetrySeq+1,aerialVisible:true,aerialPreference:before.aerialPreference,
    satelliteOverlay:true,approvedNearby:true,cameraSeq:before.cameraSeq});
  act(()=>state().setAerialStatus('fallback',false,true));expect(wrap.dataset.satelliteState).toBe('fallback');
  expect(find('satellite-retry').disabled).toBe(true);
  act(()=>state().setAerialStatus('ready',true));expect(wrap.dataset.satelliteState).toBe('on');expect(find('satellite-retry')).toBeNull();
  act(()=>state().setVisualStyle('zoning'));expect(wrap.dataset.satelliteState).toBe('off');expect(find('satellite-enable')).toBeNull();
  expect(find('satellite-disable')).toBeNull();expect(find('satellite-retry')).toBeNull();
  act(()=>{state().setVisualStyle('concept');state().setAerialStatus('reference',false);});
  expect(wrap.dataset.satelliteState).toBe('off');expect(wrap.textContent).toContain('Historical reference');
});
