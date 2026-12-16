import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { inferProjectForPlot } from '../lib/geo';
import { validCameraPose } from '../lib/cameraPose';
import type { DroneAxes, DroneTelemetry } from '../store/drone';
import type { FlightFix, FlightReason, Point3 } from '../store/flightGuide';
import type { Plot1961, Project1961Data, ProjectScope, TerrainMode } from '../types';
import { DroneWorld, FLIGHT_CEILING_ASL_M, ROTOR_CLEARANCE, flightScale, type FlightContact } from './droneWorld';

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
export const finitePoint = (p: unknown): p is Point3 => Array.isArray(p) && p.length===3 &&
  [p[0],p[1],p[2]].every(Number.isFinite);
type SweepHit = ReturnType<DroneWorld['constraint']> | 'camera';
const cause = (hit: SweepHit): FlightReason =>
  hit==='boundary' || hit==='camera' ? hit : hit ? 'obstacle' : null;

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
  elevation = .36;
  reason: FlightReason = null;
  private stillOptics?: {target:Vector3; fov:number};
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

  /** Explicit cuts enter from open sky. The city shells have faces rather than filled
   * interiors, so a clear endpoint alone is not enough to place a new aircraft. */
  place(world: DroneWorld, p: Vector3, heading: number, elevation: number, lens: FlightLens, focus?:Vector3): FlightReason {
    const hit=world.constraint(p.clone().setY(FLIGHT_CEILING_ASL_M-ROTOR_CLEARANCE-.001),p);
    if (hit || p.y>MAX_HOVER_Y) return cause(hit) ?? 'boundary';
    const old=this.elevation;
    this.elevation=elevation;
    if (!this.chase(world,p,heading,lens,1,true) || (focus && !this.framesFocus(world,p,focus,lens))) {
      this.elevation=old; return 'camera';
    }
    this.brake(); this.position.copy(p); this.eye.copy(this.nextEye); this.heading=heading;
    this.lockFocus(focus,lens); this.lastLens=lens; return null;
  }

  private framesFocus(world: DroneWorld, p: Vector3, focus:Vector3,lens:FlightLens) {
    const gaze=focus.clone().sub(this.nextEye),ship=p.clone().sub(this.nextEye);
    return gaze.length()>=1 && gaze.normalize().dot(ship.normalize())>=Math.cos(degToRad(lens.fov*.42)) &&
      !world.passage(this.nextEye,focus,.1);
  }

  private lockFocus(focus:Vector3|undefined,lens:FlightLens) {
    this.stillOptics=focus ? {target:focus.clone().sub(this.eye).clampLength(0,100).add(this.eye),fov:lens.fov} : undefined;
  }

  private checkMove(world:DroneWorld,p:Vector3,heading:number,lens:FlightLens,mix:number,frameChord=false):SweepHit {
    const hit=world.constraint(this.position,p) ?? (frameChord ? world.constraint(this.frameOrigin,p) : null);
    if (hit || p.y>MAX_HOVER_Y) return hit ?? 'boundary';
    if (!this.chase(world,p,heading,lens,mix) || !world.boomClear(this.position,this.eye,p,this.nextEye) ||
        (frameChord && !world.boomClear(this.frameOrigin,this.frameEye,p,this.nextEye))) return 'camera';
    return null;
  }

  /** Never commit a failed probe. Bisection starts with a chart-sized segment,
   * not the unbounded user request; even a blocked diagonal costs at most 18 probes. */
  private safePrefix(end:Vector3,check:(p:Vector3)=>SweepHit,hit:NonNullable<SweepHit>) {
    const p=new Vector3(),distance=end.distanceTo(this.position);
    let lo=0,hi=1;
    for(let i=0;i<18 && (hi-lo)*distance>.02;i++) {
      const mid=(lo+hi)*.5;
      const blocked=check(p.lerpVectors(this.position,end,mid));
      if(blocked){hi=mid;hit=blocked;}else lo=mid;
    }
    return {p:lo>0 && !check(p.lerpVectors(this.position,end,lo)) ? p : null,hit};
  }

  moveChecked(world: DroneWorld, p: Vector3, heading: number, elevation: number, lens: FlightLens,focus?:Vector3,
    approach=false): FlightReason {
    const old=this.elevation;
    this.elevation=clamp(elevation,.1,1.1);
    const check=(end:Vector3):SweepHit=>this.checkMove(world,end,heading,lens,1) ??
      (focus && !this.framesFocus(world,end,focus,lens) ? 'camera' : null);
    let hit:SweepHit=check(p);
    if (hit) {
      const prefix=approach ? this.safePrefix(p,check,hit) : null;
      hit=prefix?.hit ?? hit;
      if(!prefix?.p){this.elevation=old; this.settled=false; return cause(hit);}
      p=prefix.p;
    }
    this.lastLens=lens; this.heading=heading;
    this.position.copy(p); this.eye.copy(this.nextEye); this.lockFocus(focus,lens); return cause(hit);
  }

  restore(world: DroneWorld, fix: FlightFix, lens: FlightLens): FlightReason {
    if (!fix || !finitePoint(fix.position) || !finitePoint(fix.home) || !finitePoint(fix.eye) ||
        !finitePoint(fix.target) || !validCameraPose(fix) || !Number.isFinite(fix.heading) ||
        Math.abs(fix.heading)>TAU+.001 || !Number.isFinite(fix.elevation) || fix.elevation<.099 || fix.elevation>1.101) return 'invalid';
    const p=new Vector3(...fix.position), home=new Vector3(...fix.home), eye=new Vector3(...fix.eye), target=new Vector3(...fix.target);
    for (const point of [p,home]) {
      if (point.y>MAX_HOVER_Y) return 'boundary';
      const hit=world.constraint(point.clone().setY(FLIGHT_CEILING_ASL_M-ROTOR_CLEARANCE-.001),point);
      if (hit) return cause(hit);
    }
    const boom=p.clone().sub(eye), arm=boom.length(), gaze=target.clone().sub(eye).normalize();
    const behind=boom.x*Math.sin(fix.heading)-boom.z*Math.cos(fix.heading);
    if (arm<1.59 || arm>16.01 || behind<-.001 || eye.y<p.y-.001 ||
        gaze.dot(boom.normalize())<Math.cos(degToRad(fix.fov/2)+.005)) return 'invalid';
    if (world.contact(p,eye) || world.contact(eye,target,.05)) return 'camera';
    this.brake(); this.position.copy(p); this.eye.copy(eye); this.home.copy(home);
    this.heading=fix.heading; this.elevation=fix.elevation; this.lastLens=lens; this.settled=true;
    this.constrainedView=false; this.stillOptics={target,fov:fix.fov}; return null;
  }

  fix(world: DroneWorld, camera: PerspectiveCamera): FlightFix {
    const target=this.stillOptics?.target.clone() ?? camera.getWorldDirection(new Vector3()).multiplyScalar(100).add(this.eye);
    if (!this.stillOptics && world.contact(this.eye,target,.05)) {
      // Stop the optical axis just before the first surface/chart edge. A postcard
      // can then recheck its actual sight line against another scenario.
      const probe=new Vector3(); let lo=0, hi=1;
      for (let i=0;i<14;i++) {
        const mid=(lo+hi)/2;
        if (world.contact(this.eye,probe.lerpVectors(this.eye,target,mid),.05)) hi=mid; else lo=mid;
      }
      target.lerpVectors(this.eye,target,Math.max(0,lo-.0001));
    }
    const point=(v: Vector3) => {const a=v.toArray(); Object.freeze(a); return a;};
    return Object.freeze({position:point(this.position),home:point(this.home),eye:point(this.eye),target:point(target),
      fov:camera.fov,heading:this.heading,elevation:this.elevation});
  }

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
        this.heading = heading; this.brake(); this.lastLens = lens; this.stillOptics=undefined; this.reason=null;
        return true;
      }
    }
    return false;
  }

  advance(world: DroneWorld, axes: DroneAxes, look: {yaw:number; pitch:number}, seconds: number,
    lens: FlightLens, reducedMotion: boolean, speedMultiplier = 1): DroneTelemetry['status'] {
    this.reason=null;
    if (this.stillOptics && !axes.forward && !axes.right && !axes.turn && !axes.lift && !look.pitch && !look.yaw) return 'flying';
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
      const speed=this.wish.length(), k=speed ? 4.8 : 7.5, response=-Math.expm1(-k*h);
      const driveTime=Math.max(0,h-response/k);
      // Integrate in chart space. A request that could accelerate from rest
      // beyond the entire map in this step is equivalent to reaching its edge.
      // Limit BEFORE multiplying, leaving the store's speed selection untouched.
      const scale=flightScale(speedMultiplier,world.span/Math.max(speed,Number.EPSILON)/Math.max(driveTime,Number.EPSILON));
      this.wish.multiplyScalar(scale);
      this.delta.copy(this.velocity).multiplyScalar(response/k).addScaledVector(this.wish,driveTime).clampLength(0,world.span);
      this.velocity.lerp(this.wish,response);
      if (!speed && this.velocity.lengthSq()<.008**2) this.velocity.set(0,0,0);
      if (this.delta.y>MAX_HOVER_Y-this.position.y) {
        this.delta.y=MAX_HOVER_Y-this.position.y; this.velocity.y=0; contact='limited'; this.reason='boundary';
      }
      const next = this.next.copy(this.position).add(this.delta);
      const updateView = !this.settled || lens!==this.lastLens || yaw!==0 ||
        oldElevation!==this.elevation || !next.equals(this.position);
      let shortened=false;
      if(updateView) {
        const check=(end:Vector3)=>this.checkMove(world,end,heading,lens,mix,i>0);
        const hit=check(next);
        if(hit) {
          const prefix=this.delta.length()>ROTOR_CLEARANCE ? this.safePrefix(next,check,hit) : null;
          const limit=prefix?.hit ?? hit;
          this.reason=cause(limit);contact=limit==='boundary'||limit==='terrain'?'limited':'blocked';
          if(prefix?.p){next.copy(prefix.p);this.brake();shortened=true;}
          else {
            next.copy(this.position);
            // Slide along clear components, but always check the resulting displayed chord.
            if(hit!=='camera')for (const axis of ['y','x','z'] as const) {
              if (!this.delta[axis]) continue;
              this.part.copy(next); this.part[axis] += this.delta[axis];
              if (!world.contact(next,this.part)) next.copy(this.part); else this.velocity[axis] = 0;
            }
            if(hit==='camera'||check(next)) {
              this.elevation=oldElevation; this.settled=false; this.brake(); break;
            }
          }
        }
      }
      if (updateView) {this.eye.copy(this.nextEye); this.stillOptics=undefined;}
      this.position.copy(next); this.heading = heading; this.lastLens = lens;
      const lean = reducedMotion ? .045 : .21;
      const pitch = -clamp((this.velocity.x*s-this.velocity.z*c)/(throttle*scale),-1,1)*lean;
      const roll = -clamp((this.velocity.x*c+this.velocity.z*s)/(throttle*scale)+axes.turn*.25,-1,1)*lean;
      this.pitch += (pitch-this.pitch)*mix; this.roll += (roll-this.roll)*mix;
      if (!pitch && Math.abs(this.pitch)<1e-4) this.pitch=0;
      if (!roll && Math.abs(this.roll)<1e-4) this.roll=0;
      if(shortened)break;
    }
    if (!this.reason && this.constrainedView) this.reason='camera';
    return contact ?? (this.constrainedView ? 'limited' : 'flying');
  }

  frame(camera: PerspectiveCamera, lens: FlightLens) {
    const fov=this.stillOptics?.fov ?? lens.fov;
    if (camera.aspect!==lens.aspect || camera.fov!==fov || camera.zoom!==1) {
      camera.aspect = lens.aspect; camera.fov = fov; camera.zoom=1; camera.updateProjectionMatrix();
    }
    camera.position.copy(this.eye); camera.up.copy(UP);
    camera.lookAt(this.stillOptics?.target ?? this.position);
    if (!this.stillOptics) camera.rotateX(lens.bias);
    camera.updateMatrixWorld(true);
  }

  telemetry(world: DroneWorld, status: DroneTelemetry['status']): DroneTelemetry {
    const p = this.position;
    return { status, height: Math.round(Math.max(0,p.y-world.ground.groundY(p.x,p.z))),
      speed: Math.round(this.velocity.length()*10)/10, heading: (Math.round(radToDeg(this.heading))+360)%360,
      distance: Math.round(p.distanceTo(this.home)) };
  }
}
