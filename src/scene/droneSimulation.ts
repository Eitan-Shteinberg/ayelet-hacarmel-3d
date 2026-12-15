import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { inferProjectForPlot } from '../lib/geo';
import type { DroneAxes, DroneTelemetry } from '../store/drone';
import type { Plot1961, Project1961Data, ProjectScope, TerrainMode } from '../types';
import { DroneWorld, FLIGHT_CEILING_ASL_M, ROTOR_CLEARANCE, type FlightContact } from './droneWorld';

const { clamp, degToRad, radToDeg } = MathUtils;
const TAU = Math.PI*2;
const BOOM_ANGLES = [0,.28,.59,.9];
const BOOM_SCALES = [1,.80,.58,.40];
const UP = new Vector3(0,1,0);
// Reserve a metre for an above/behind lens at the ceiling, even on a portrait screen.
const MAX_HOVER_Y = FLIGHT_CEILING_ASL_M-ROTOR_CLEARANCE-1;
const VIEW_Y = -.24; // Normalized screen height: drone centre is 62% down the canvas.
const LAUNCH_GAZE_DOWN = .18; // About 10° below level: leave the distant skyline in view.
export type FlightLens = ReturnType<typeof flightLens>;

export function flightLens(aspect: number, mobile: boolean) {
  const fov = clamp(radToDeg(2*Math.atan(Math.tan(degToRad(31))/aspect)),38,74);
  const half = Math.tan(degToRad(fov/2));
  const widthFraction = mobile ? (aspect<1 ? .235 : .175) : .165;
  return { aspect, fov, arm: clamp(1.16/(widthFraction*2*aspect*half),2.5,16),
    bias: Math.atan(-VIEW_Y*half) };
}

export function launchPlot(project: Project1961Data, selected: string | null, scope: ProjectScope) {
  const plots = project.plots, chosen = plots.find(p => p.plot===selected);
  if (chosen) return chosen;
  const scoped = plots.filter(p => scope==='both' || inferProjectForPlot(p.plot)===scope);
  if (!scoped.length) return plots[0];
  const mean = scoped.reduce((v,p) => v.add(new Vector3().fromArray(p.centroid_3js)),new Vector3())
    .divideScalar(scoped.length);
  const distance = (p: Plot1961) => Math.hypot(p.centroid_3js[0]-mean.x,p.centroid_3js[2]-mean.z);
  return scoped.reduce((nearest,p) => distance(p)<distance(nearest) ? p : nearest);
}

/** Camera and rotors never participate in the world's collision registry. Positive compass
 * heading is clockwise from -Z; the model's corresponding Three Y rotation is -heading. */
export class DroneSimulation {
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly home = new Vector3();
  readonly eye = new Vector3();
  heading = 0;
  pitch = 0;
  roll = 0;
  private elevation = .36;
  private readonly next = new Vector3();
  private readonly part = new Vector3();
  private readonly wish = new Vector3();
  private readonly delta = new Vector3();
  private readonly rawEye = new Vector3();
  private readonly smoothEye = new Vector3();
  private readonly nextEye = new Vector3();
  private readonly frameOrigin = new Vector3();
  private readonly frameEye = new Vector3();
  private constrainedView = false;
  private settled = false;
  private lastLens?: FlightLens;

  brake() { this.velocity.set(0,0,0); this.pitch = this.roll = 0; }

  // The full rotor silhouette gets a clear tube to the lens. A second sweep protects
  // the camera's own movement, so switching shoulders cannot teleport through a wall.
  private chase(world: DroneWorld, p: Vector3, heading: number, lens: FlightLens, mix: number, spawning = false) {
    const c = Math.cos(heading), s = Math.sin(heading);
    for (const scale of BOOM_SCALES) {
      const length = lens.arm*scale;
      if (length<1.6) continue;
      for (const extra of BOOM_ANGLES) {
        const preferredRise = length*Math.sin(Math.min(1.30,this.elevation+extra));
        const rise = Math.min(preferredRise,FLIGHT_CEILING_ASL_M-ROTOR_CLEARANCE-p.y-.001);
        // A constrained boom is a recovery maneuver in flight, not a good opening view.
        if (spawning && (scale!==1 || extra!==0 || rise<preferredRise)) continue;
        if (rise<=0) continue;
        const back = Math.sqrt(length*length-rise*rise);
        const raw = this.rawEye.set(p.x-s*back,p.y+rise,p.z+c*back);
        if (world.contact(p,raw,ROTOR_CLEARANCE)) continue;
        if (spawning) this.nextEye.copy(raw);
        else {
          // Smooth the boom relative to the moving airframe, not its world position:
          // a boosted drone must not run ahead of the frame. Never interpolate unchecked.
          const eye = this.smoothEye.copy(this.eye).sub(this.position).add(p);
          if (eye.distanceToSquared(raw)<1e-6) eye.copy(raw); else eye.lerp(raw,mix);
          const behind = (eye.z-p.z)*c-(eye.x-p.x)*s;
          if (behind>0 && eye.distanceToSquared(p)>=1.6**2 && !world.contact(p,eye,ROTOR_CLEARANCE) && !world.contact(this.eye,eye,.28)) {
            this.nextEye.copy(eye);
          } else if (!world.contact(this.eye,raw,.28)) this.nextEye.copy(raw);
          else continue;
        }
        this.constrainedView = scale!==1 || extra!==0 || rise<preferredRise;
        this.settled = this.nextEye.equals(raw);
        return true;
      }
    }
    return false;
  }

  launch(world: DroneWorld, plot: Plot1961, mode: TerrainMode, lens: FlightLens) {
    const [fx,,fz] = plot.centroid_3js;
    const fy = Math.max(world.ground.groundY(fx,fz)+3,...(mode==='proposed' ? plot.buildings.map(b => b.roof_peak_asl_m+1) : []));
    const focus = new Vector3(fx,fy,fz), sky = new Vector3(), backdrop = new Vector3();
    for (const lift of [0,10,24,48,96,200]) {
      // Start on the uphill side looking across the chosen roofs toward the coast.
      for (const [dx,dz] of [[48,28],[38,-37],[16,47],[-45,24]]) {
        const x = fx+dx, z = fz+dz;
        const y = Math.max(world.ground.groundY(x,z)+29,fy+23) + lift;
        const p = this.next.set(x,y,z), heading = Math.atan2(-dx,dz);
        if (y>MAX_HOVER_Y) continue;
        sky.set(x,FLIGHT_CEILING_ASL_M-ROTOR_CLEARANCE-.001,z);
        if (world.contact(sky,p) || world.contact(p,focus,.12)) continue;
        this.elevation = LAUNCH_GAZE_DOWN+lens.bias;
        if (!this.chase(world,p,heading,lens,1,true)) continue;
        // Clear the view *past* the aircraft as well as the tube behind it. A safe
        // rotor position alone can leave a nearby wall filling the middle of the frame.
        const s=Math.sin(heading), c=Math.cos(heading);
        if ([-7,0,7].some(side=>{
          backdrop.set(x+40*s+side*c,y-40*Math.tan(this.elevation),z-40*c+side*s);
          return !!world.contact(p,backdrop,ROTOR_CLEARANCE);
        })) continue;
        this.position.copy(p); this.home.copy(p); this.eye.copy(this.nextEye);
        this.heading = heading; this.brake(); this.lastLens = lens;
        return true;
      }
    }
    return false;
  }

  advance(world: DroneWorld, axes: DroneAxes, look: {yaw:number; pitch:number}, seconds: number,
    lens: FlightLens, reducedMotion: boolean): DroneTelemetry['status'] {
    const dt = clamp(seconds,0,.1); // Never replay suspended-tab time or a long GC stall.
    const steps = Math.max(1,Math.ceil(dt*60)), h = dt/steps;
    const gain = reducedMotion ? 20 : 10, mix = -Math.expm1(-gain*h);
    let contact: FlightContact = null;
    const throttle = axes.boost ? 36 : 12, liftSpeed = axes.boost ? 16 : 7;
    const length = Math.max(1,Math.hypot(axes.forward,axes.right,axes.lift));
    this.frameOrigin.copy(this.position); this.frameEye.copy(this.eye);
    for (let i=0; i<steps; i++) {
      const yaw = axes.turn*h*1.52+look.yaw/steps, mid = this.heading+yaw/2;
      const heading = (this.heading+yaw)%TAU, c = Math.cos(mid), s = Math.sin(mid);
      this.wish.set((axes.forward*s+axes.right*c)*throttle,axes.lift*liftSpeed,
        (-axes.forward*c+axes.right*s)*throttle).divideScalar(length);
      const oldElevation = this.elevation;
      // Positive look pitch raises the gaze, lowering the behind/above boom.
      this.elevation = clamp(this.elevation-look.pitch/steps,.10,1.10);
      const k = this.wish.lengthSq() ? 4.8 : 7.5, response = -Math.expm1(-k*h);
      this.delta.copy(this.velocity).sub(this.wish).multiplyScalar(response/k).addScaledVector(this.wish,h);
      this.velocity.lerp(this.wish,response);
      if (!this.wish.lengthSq() && this.velocity.lengthSq()<.008**2) this.velocity.set(0,0,0);
      if (this.delta.y>MAX_HOVER_Y-this.position.y) {
        this.delta.y=MAX_HOVER_Y-this.position.y; this.velocity.y=0; contact='limited';
      }
      const next = this.next.copy(this.position).add(this.delta);
      const hit = this.delta.lengthSq() ? world.contact(this.position,next) : null;
      if (hit) {
        contact = hit; next.copy(this.position);
        // Slide along clear components; a blocked forward move never prevents climbing away.
        for (const axis of ['y','x','z'] as const) {
          if (!this.delta[axis]) continue;
          this.part.copy(next); this.part[axis] += this.delta[axis];
          if (!world.contact(next,this.part)) next.copy(this.part);
          else this.velocity[axis] = 0;
        }
        // The rendered segment connects the two poses, not the three slide probes.
        if (world.contact(this.position,next)) { next.copy(this.position); this.velocity.set(0,0,0); }
      }
      const updateView = !this.settled || lens!==this.lastLens || yaw!==0 ||
        oldElevation!==this.elevation || !next.equals(this.position);
      // The visible displacement also spans several physics steps on a slow frame.
      // Don't let its chord cut a corner that the individual substeps passed around.
      if (updateView && ((i>0 && world.contact(this.frameOrigin,next)) || !this.chase(world,next,heading,lens,mix) ||
          (i>0 && world.contact(this.frameEye,this.nextEye,.28)))) {
        this.elevation = oldElevation; this.settled=false; this.brake(); contact = 'blocked'; break;
      }
      if (updateView) this.eye.copy(this.nextEye);
      this.position.copy(next); this.heading = heading; this.lastLens = lens;
      const lean = reducedMotion ? .045 : .21;
      const pitch = -clamp((this.velocity.x*s-this.velocity.z*c)/throttle,-1,1)*lean;
      const roll = -clamp((this.velocity.x*c+this.velocity.z*s)/throttle+axes.turn*.25,-1,1)*lean;
      this.pitch += (pitch-this.pitch)*mix; this.roll += (roll-this.roll)*mix;
      if (!pitch && Math.abs(this.pitch)<1e-4) this.pitch=0;
      if (!roll && Math.abs(this.roll)<1e-4) this.roll=0;
    }
    return contact ?? (this.constrainedView ? 'limited' : 'flying');
  }

  frame(camera: PerspectiveCamera, lens: FlightLens) {
    if (camera.aspect!==lens.aspect || camera.fov!==lens.fov) {
      camera.aspect = lens.aspect; camera.fov = lens.fov; camera.updateProjectionMatrix();
    }
    camera.position.copy(this.eye); camera.up.copy(UP);
    camera.lookAt(this.position); camera.rotateX(lens.bias); camera.updateMatrixWorld(true);
  }

  telemetry(world: DroneWorld, status: DroneTelemetry['status']): DroneTelemetry {
    const p = this.position;
    return { status, height: Math.round(Math.max(0,p.y-world.ground.groundY(p.x,p.z))),
      speed: Math.round(this.velocity.length()*10)/10, heading: (Math.round(radToDeg(this.heading))+360)%360,
      distance: Math.round(p.distanceTo(this.home)) };
  }
}
