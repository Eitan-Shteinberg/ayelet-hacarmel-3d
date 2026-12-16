import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, type RootState } from '@react-three/fiber';
import { Group, PerspectiveCamera, type Object3D } from 'three';
import { useReducedMotion } from '../lib/devicePreferences';
import { NO_DRONE_FIX, useDrone, type DroneTelemetry } from '../store/drone';
import { useFlightGuide, type GuideAction, type GuideReading } from '../store/flightGuide';
import { useAppStore } from '../store/useAppStore';
import type { Plot1961, Project1961Data, SceneMetadata, TerrainMode, TreeTuple } from '../types';
import { DroneModel } from './DroneModel';
import { useOccluderRoots } from './Occluders';
import { DroneSimulation, flightLens, launchPlot, type FlightLens } from './droneSimulation';
import { buildDroneWorld, droneRootKeys, type DroneWorld } from './droneWorld';
import { ScenicGuide } from './exploreRoute';
import { registerFlightIdentification } from '../lib/flightIdentification';
import { pickVisibleFlightBuilding } from './flightBuildingPick';

type Props = { meta: SceneMetadata; project: Project1961Data; trees: TreeTuple[] | null; isMobile: boolean };
type Frame = Pick<RootState,'gl'|'scene'|'camera'|'clock'|'size'>;
type Status = DroneTelemetry['status'];

type Restore=Extract<GuideAction,{kind:'restore'}>;
type Session=ReturnType<typeof useDrone.getState>;
type GuideState=ReturnType<typeof useFlightGuide.getState>;
function sameFix(a:GuideReading['fix'],b:GuideReading['fix']) {
  if(!a||!b)return a===b;
  return a.heading===b.heading && a.elevation===b.elevation && a.fov===b.fov &&
    (['position','eye','target','home'] as const).every(k=>a[k].every((n,i)=>n===b[k][i]));
}

// One live guided visit, not one per physical pass. A rebuild takes an exact fix
// from its previous rendered eye, never from a 5 Hz UI sample or a selected plot.
class GuideDriver {
  readonly pilot=new ScenicGuide();
  readonly camera=new PerspectiveCamera(46,1,.14,25000);
  private world:DroneWorld|null=null;
  private hold?:Restore;
  private seq=-1;
  private brakeSeq=-1;
  private homeSeq=-1;
  private publishedAt=-Infinity;
  constructor(private readonly openingSeq:number, private readonly opening:GuideAction|null) {}

  draw(world:DroneWorld|null,lens:FlightLens,api:GuideState,state:Session,dt:number,now:number,reduced:boolean,
    plot:Plot1961|undefined,modeData:TerrainMode):Status {
    const pilot=this.pilot, sim=pilot.sim, changed=this.world!==world;
    if(changed) {
      if(this.world && pilot.valid)this.hold={kind:'restore',fix:sim.fix(this.world,this.camera),stop:pilot.stop,next:pilot.next};
      this.world=world;pilot.pause();pilot.valid=false;
      if(world && this.hold) {
        pilot.command(world,lens,this.hold);
        if(pilot.valid)this.hold=undefined;
      }
      state.clearInput();
    }
    const command=this.seq!==api.seq, first=this.seq<0, hidden=typeof document!=='undefined'&&document.hidden;
    const interrupted=this.brakeSeq!==state.brakeSeq && this.brakeSeq!==-1;
    const home=this.homeSeq!==state.homeSeq&&this.homeSeq!==-1;
    this.brakeSeq=state.brakeSeq;this.homeSeq=state.homeSeq;
    if(world) {
      if(home)pilot.home(world,lens);
      if(command) {
        this.seq=api.seq;
        const action=api.action;
        if(action?.kind==='restore' || action?.kind==='jump' || action?.kind==='stop')this.hold=undefined;
        // A pause during physical-layer loading must not discard the still being
        // opened. An explicit replacement cut, on the other hand, wins outright.
        if(first && this.openingSeq!==api.seq && (action?.kind==='pause'||action?.kind==='takeover'||action?.kind==='resume')) {
          if(!this.opening)pilot.launch(world,lens,plot,modeData);
          else pilot.command(world,lens,this.opening.kind==='resume'?{kind:'stop',stop:this.opening.stop}:this.opening);
        }
        if(!action)pilot.launch(world,lens,plot,modeData);
        else if(first&&this.openingSeq===api.seq&&action.kind==='resume')pilot.command(world,lens,{kind:'stop',stop:action.stop});
        else pilot.command(world,lens,action);
        if(action?.kind!=='takeover')state.clearInput();
      }
      if(hidden || state.paused || (interrupted && interruptedSeq>=this.seq)) {
        if(pilot.mode!=='still')pilot.pause();
        sim.brake();
      } else if(!changed&&!home&&(!command || api.action?.kind==='takeover')) {
        const axes=api.fast&&!state.axes.boost?{...state.axes,boost:true}:state.axes;
        pilot.advance(world,lens,axes,state.consumeLook(),dt,reduced);
      }
      if(pilot.valid)sim.frame(this.camera,lens);
    }
    const mode=world?pilot.mode:'still',reason=world?pilot.reason:'layers';
    const stop=world?pilot.stop:null,next=pilot.next, remaining=world?pilot.remaining:0;
    const semantic=api.mode!==mode||api.reason!==reason||api.stop!==stop||api.next!==next||!!api.fix!==pilot.valid;
    if(semantic || changed || (world&&command) || home || interrupted || now-this.publishedAt>=.2) {
      const fix=world&&pilot.valid?sim.fix(world,this.camera):null;
      if(semantic || api.remaining!==remaining || !sameFix(fix,api.fix))api.publish({fix,mode,reason,stop,next,remaining});
      this.publishedAt=now;
    }
    return !world?'loading':!pilot.valid?'blocked':reason==='obstacle'||reason==='camera'?'blocked':reason?'limited':'flying';
  }
}
let guided:GuideDriver|undefined,interruptedSeq=-1;
useFlightGuide.subscribe((s,p)=>{
  if(!s.enabled)guided=undefined;
  else if(!p.enabled || (s.seq!==p.seq && !s.fix && !s.reason && !s.next && s.mode==='manual' &&
    (p.fix || p.reason || p.next || p.mode!=='manual')))guided=new GuideDriver(s.seq,s.action);
});
useDrone.subscribe((s,p)=>{
  if(!s.active)guided=undefined;
  if(s.brakeSeq!==p.brakeSeq && useFlightGuide.getState().enabled)interruptedSeq=useFlightGuide.getState().seq;
});

/** Owns only the flight lens and airframe. No mutation of the renderer settings, R3F
 * default camera or OrbitControls. Every branch renders exactly once. */
export class DroneFlightPass {
  private readonly sim = new DroneSimulation();
  private readonly camera = new PerspectiveCamera(46,1,.14,25000);
  private readonly required: string[];
  private roots?: ReadonlyMap<string,Object3D>;
  private world: DroneWorld | null = null;
  private checked = false;
  private flying = false;
  private homeSeq = -1;
  private brakeSeq = -1;
  private waitingSince?: number;
  private lens?: FlightLens;
  private mobile?: boolean;
  private telemetryAt = -Infinity;
  private last?: DroneTelemetry;
  private pickFrame?: {camera:PerspectiveCamera; scene:Frame['scene']; canvas:HTMLCanvasElement; ship:Group};
  identify = (x:number,y:number) => {
    const g=useFlightGuide.getState(), f=this.pickFrame;
    if (!f || !this.roots || !useDrone.getState().active || !g.enabled || !g.fix || g.clean ||
      (g.mode!=='manual' && g.mode!=='still') || !f.ship.visible || !f.canvas?.getBoundingClientRect) return null;
    return pickVisibleFlightBuilding(f.camera,f.scene,this.roots,f.ship,f.canvas.getBoundingClientRect(),x,y);
  };

  constructor(private readonly terrain: SceneMetadata['terrain'], private readonly mode: TerrainMode,
    private readonly trees: TreeTuple[] | null) {
    this.required=droneRootKeys(mode);
  }

  draw({gl,scene,camera,clock,size}: Frame, dt: number, roots: ReadonlyMap<string,Object3D>, ship: Group | null,
    plot: Plot1961 | undefined, mobile: boolean, reduced: boolean) {
    const state=useDrone.getState(), now=clock.elapsedTime, aspect=size.width/Math.max(1,size.height);
    const guide=useFlightGuide.getState();
    this.waitingSince ??= now;
    let status: Status = 'loading';
    if (state.active && ship && aspect>0) {
      if (!this.lens || this.lens.aspect!==aspect || this.mobile!==mobile) {
        this.lens=flightLens(aspect,mobile); this.mobile=mobile;
      }
      const lens=this.lens;
      // Only a changed physical layer invalidates the sampled solids. Do not lose a
      // mid-flight pose when unrelated labels or probes join/leave the registry.
      const previous=this.roots;
      const changed = previous && roots!==previous && this.required.some(key=>previous.get(key)!==roots.get(key));
      this.roots=roots;
      // The registry can still contain a just-unmounted root until React applies its update.
      const attached = !!this.trees && this.required.every(key => !!roots.get(key)?.parent);
      if (changed || !attached) {
        if (this.checked) { this.sim.brake(); state.clearInput(); this.waitingSince=now; this.telemetryAt=-Infinity; }
        this.flying=false; this.checked=false; this.world=null; this.homeSeq=-1;
      }
      if (attached && !this.checked) {
        this.checked=true;
        try { this.world=buildDroneWorld(this.terrain,roots,this.mode,this.trees); }
        catch (error) { console.warn('Flight collision geometry is unavailable.',error); }
      }
      const world=this.world;
      let sim=this.sim;
      if(guide.enabled) {
        guided ??= new GuideDriver(guide.seq,guide.action);
        status=guided.draw(world,lens,guide,state,dt,now,reduced,plot,this.mode);
        if(!world && (this.checked || now-this.waitingSince>=15))status='blocked';
        this.flying=!!world&&guided.pilot.valid;
        sim=guided.pilot.sim;
        this.homeSeq=-1;
      } else if (world) {
        if (this.homeSeq!==state.homeSeq) {
          this.homeSeq=state.homeSeq; this.brakeSeq=state.brakeSeq;
          this.flying=!!plot && this.sim.launch(world,plot,this.mode,lens);
          state.clearInput(); status=this.flying ? 'flying' : 'blocked';
        } else if (this.flying) {
          if (this.brakeSeq!==state.brakeSeq || state.paused) {
            this.brakeSeq=state.brakeSeq; this.sim.brake(); status='flying';
          } else status=this.sim.advance(world,state.axes,state.consumeLook(),dt,lens,reduced);
        } else status='blocked';
      } else if (this.checked || now-this.waitingSince>=15) status='blocked';
      if(this.flying) {
        ship.position.copy(sim.position);
        ship.rotation.set(sim.pitch,-sim.heading,sim.roll,'YXZ');
        if(!guide.enabled)sim.frame(this.camera,lens);
      }
      if (now-this.telemetryAt>=.2 || (this.last && (this.last.height!==null)!==this.flying)) {
        const t = world && this.flying ? sim.telemetry(world,status) : {...NO_DRONE_FIX,status};
        const last=this.last;
        if (!last || last.status!==t.status || last.height!==t.height || last.speed!==t.speed ||
            last.heading!==t.heading || last.distance!==t.distance) {
          state.setTelemetry(t); this.last=t;
        }
        this.telemetryAt=now;
      }
    }
    const show = !!ship && state.active && aspect>0 && this.flying;
    if (ship) ship.visible=show && !(guide.enabled && guide.clean);
    gl.render(scene,show ? (guide.enabled ? guided!.camera : this.camera) : camera);
    if (show && guide.enabled && !guide.clean) {
      if (this.pickFrame?.camera!==guided!.camera || this.pickFrame.scene!==scene || this.pickFrame.ship!==ship)
        this.pickFrame={camera:guided!.camera,scene,canvas:gl.domElement,ship};
    } else this.pickFrame=undefined;
  }
}

export function DroneFlight({meta,project,trees,isMobile}: Props) {
  const ship = useRef<Group>(null);
  const roots = useOccluderRoots(), mode = useAppStore(s => s.terrainMode);
  const scope = useAppStore(s => s.activeProject), selected = useAppStore(s => s.selectedPlot);
  const style = useAppStore(s => s.visualStyle), reduced = useReducedMotion();
  const plot = useMemo(() => launchPlot(project,selected,scope),[project,selected,scope]);
  // Instance matrices are installed in layout effects. Snapshot in the first frame AFTER
  // commit, not during React render, including a change of plan or facade style.
  const pass = useMemo(() => new DroneFlightPass(meta.terrain,mode,trees),[meta.terrain,mode,trees,project,style]);
  useLayoutEffect(()=>registerFlightIdentification(pass.identify),[pass]);
  // Browsers need not deliver a single frame between hiding and showing a tab.
  // This guard also applies while another explore surface temporarily owns input.
  useEffect(()=>{
    if(typeof document==='undefined')return;
    const hide=()=>{
      const state=useDrone.getState();
      if(document.hidden && state.active && !state.paused && useFlightGuide.getState().enabled)state.setPaused(true);
    };
    document.addEventListener('visibilitychange',hide);
    hide();
    return ()=>document.removeEventListener('visibilitychange',hide);
  },[]);
  useFrame((frame,dt) => pass.draw(frame,dt,roots,ship.current,plot,isMobile,reduced),1);
  return <group name="virtual-flight-airframe" ref={ship} visible={false}>
    <DroneModel reducedMotion={reduced}/>
  </group>;
}
