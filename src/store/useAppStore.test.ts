import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { window.history.replaceState(null,'','/'); });

it('lands on the hillside, remembers deliberate project choice, and gives an explicit share priority',async()=>{
  const saved=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v)});
  const visit=async(q:string)=>{window.history.replaceState(null,'','/'+q);vi.resetModules();return (await import('./useAppStore')).useAppStore.getState();};
  try{
    let s=await visit('');
    expect(s).toMatchObject({chooserOpen:false,toolsOpen:false,activeProject:'both',planMode:'sheves_2026',onboardingDismissed:false});
    s.setActiveProject('1960');s=await visit('');expect(s).toMatchObject({activeProject:'1960',cameraPreset:'focus_1960',chooserOpen:false});
    s.selectPlot('29');expect(saved.get('ayelet-onboarding-v1')).toBe('1');
    expect(await visit('?plot=16')).toMatchObject({activeProject:'1961',toolsTab:'plots',toolsOpen:true});
    expect(await visit('?project=both')).toMatchObject({activeProject:'both'});
    expect(await visit('')).toMatchObject({activeProject:'1960',onboardingDismissed:true});
  }finally{vi.unstubAllGlobals();}
});

it.each([
  ['?project=1960&view=street5_eye','sheves_2026','walk'],
  ['?project=1960&view=street5_eye&plan=base','base_2019','walk'],
  ['?project=1960&plan=sheves','sheves_2026','fly'],
] as const)('hydrates scenario and pace independently of project scope from %s', async (search, scenario, pace) => {
  window.history.replaceState(null,'',search);
  vi.resetModules();
  const { useAppStore } = await import('./useAppStore');
  expect(useAppStore.getState()).toMatchObject({activeProject:'1960', planMode:scenario, travelPace:pace,
    cameraPreset:pace === 'walk' ? 'street5_eye' : 'focus_1960', pendingSharedPose:null});
  useAppStore.getState().setActiveProject('both',true);
  expect(useAppStore.getState()).toMatchObject({activeProject:'both', planMode:scenario, travelPace:'fly'});
});

it('defaults to labels on, accepts a visit-only opt-out, and never overrides a saved opt-out', async () => {
  const key = 'ayelet-nearby-v1';
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string) => values.get(k) ?? null,setItem:(k:string,v:string) => values.set(k,v)});
  const load = async (q: string) => {
    window.history.replaceState(null,'',q);
    vi.resetModules();
    return (await import('./useAppStore')).useAppStore;
  };
  try {
    let store = await load('?project=1961&plot=16');
    let get = store.getState;
    get().selectPlot('16');
    get().selectApt('example',false);
    expect(get()).toMatchObject({nearbyEnabled:true,nearbyPanelOpen:false,nearbyFilter:'all'});
    expect(localStorage.getItem(key)).toBeNull();
    get().setToolsOpen(true); get().openNearby('tools');
    expect(get()).toMatchObject({nearbyEnabled:true,nearbyPanelOpen:true,helpOpen:false,toolsOpen:false});
    expect(localStorage.getItem(key)).toBeNull();
    get().setHelpOpen(true);
    expect(get().nearbyPanelOpen).toBe(false);
    get().openNearby('plot');
    expect(get().helpOpen).toBe(false);
    get().setLightingMood('sunset');
    expect(get()).toMatchObject({nearbyPanelOpen:false, nearbyEnabled:true});
    get().openNearby(); expect(get().nearbyPanelOpen).toBe(false);
    store = await load('?project=both'); get=store.getState;
    expect(get().nearbyEnabled).toBe(true);
    get().setNearbyEnabled(false);
    expect(localStorage.getItem(key)).toBe('0');
    expect((await load('?project=both')).getState()).toMatchObject({nearbyEnabled:false,nearbyPanelOpen:false});
    store = await load('?project=1961&plot=16&nearby=1&pin=city-hall&guide=1'); get = store.getState;
    expect(get()).toMatchObject({nearbyEnabled:false,nearbyPanelOpen:false});
    expect(localStorage.getItem(key)).toBe('0');
    const {shareQuery:shared, resolveSharedPin} = await import('../lib/sceneClock');
    resolveSharedPin(null);
    expect(get()).toMatchObject({pendingSharedPin:null, selectedPlaceId:null, nearbyPanelOpen:false});
    expect(shared(get())).not.toContain('pin=');
    expect(shared(get())).toContain('nearby=0');
    get().setNearbyEnabled(true);
    expect(localStorage.getItem(key)).toBe('1');
    store = await load('?project=1961&plot=16&nearby=0');
    expect(store.getState()).toMatchObject({nearbyEnabled:false,nearbyPanelOpen:false});
    expect(shared(store.getState())).toContain('nearby=0');
    expect((await load('?project=1961&plot=16')).getState().nearbyEnabled).toBe(true);
  } finally {vi.unstubAllGlobals();}
});
