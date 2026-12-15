import { useMemo, useRef } from 'react';
import { useFrame, type RootState } from '@react-three/fiber';
import { Group, PerspectiveCamera, type Object3D } from 'three';
import { useReducedMotion } from '../lib/devicePreferences';
import { NO_DRONE_FIX, useDrone, type DroneTelemetry } from '../store/drone';
import { useAppStore } from '../store/useAppStore';
import type { Plot1961, Project1961Data, SceneMetadata, TerrainMode, TreeTuple } from '../types';
import { DroneModel } from './DroneModel';
import { useOccluderRoots } from './Occluders';
import { DroneSimulation, flightLens, launchPlot, type FlightLens } from './droneSimulation';
import { buildDroneWorld, droneRootKeys, type DroneWorld } from './droneWorld';

type Props = { meta: SceneMetadata; project: Project1961Data; trees: TreeTuple[] | null; isMobile: boolean };
type Frame = Pick<RootState,'gl'|'scene'|'camera'|'clock'|'size'>;
type Status = DroneTelemetry['status'];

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

  constructor(private readonly terrain: SceneMetadata['terrain'], private readonly mode: TerrainMode,
    private readonly trees: TreeTuple[] | null) {
    this.required=droneRootKeys(mode);
  }

  draw({gl,scene,camera,clock,size}: Frame, dt: number, roots: ReadonlyMap<string,Object3D>, ship: Group | null,
    plot: Plot1961 | undefined, mobile: boolean, reduced: boolean) {
    const state=useDrone.getState(), now=clock.elapsedTime, aspect=size.width/Math.max(1,size.height);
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
      if (world) {
        if (this.homeSeq!==state.homeSeq) {
          this.homeSeq=state.homeSeq; this.brakeSeq=state.brakeSeq;
          this.flying=!!plot && this.sim.launch(world,plot,this.mode,lens);
          state.clearInput(); status=this.flying ? 'flying' : 'blocked';
        } else if (this.flying) {
          if (this.brakeSeq!==state.brakeSeq || state.paused) {
            this.brakeSeq=state.brakeSeq; this.sim.brake(); status='flying';
          } else status=this.sim.advance(world,state.axes,state.consumeLook(),dt,lens,reduced);
        } else status='blocked';
        if (this.flying) {
          ship.position.copy(this.sim.position);
          ship.rotation.set(this.sim.pitch,-this.sim.heading,this.sim.roll,'YXZ');
          this.sim.frame(this.camera,lens);
        }
      } else if (this.checked || now-this.waitingSince>=15) status='blocked';
      if (now-this.telemetryAt>=.2 || (this.last && (this.last.height!==null)!==this.flying)) {
        const t = world && this.flying ? this.sim.telemetry(world,status) : {...NO_DRONE_FIX,status};
        const last=this.last;
        if (!last || last.status!==t.status || last.height!==t.height || last.speed!==t.speed ||
            last.heading!==t.heading || last.distance!==t.distance) {
          state.setTelemetry(t); this.last=t;
        }
        this.telemetryAt=now;
      }
    }
    const show = !!ship && state.active && aspect>0 && this.flying;
    if (ship) ship.visible=show;
    gl.render(scene,show ? this.camera : camera);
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
  useFrame((frame,dt) => pass.draw(frame,dt,roots,ship.current,plot,isMobile,reduced),1);
  return <group name="virtual-flight-airframe" ref={ship} visible={false}>
    <DroneModel reducedMotion={reduced}/>
  </group>;
}
