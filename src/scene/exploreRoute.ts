import { MathUtils, Vector3 } from 'three';
import { SCENIC_STOPS } from '../lib/scenicStops';
import type { DroneAxes } from '../store/drone';
import type { FlightFix, FlightReason, GuideAction, GuideReading, Point3, StopId } from '../store/flightGuide';
import type { Plot1961, TerrainMode } from '../types';
import { DroneSimulation, finitePoint, type FlightLens } from './droneSimulation';
import { DroneWorld, FLIGHT_CEILING_ASL_M, ROTOR_CLEARANCE, flightScale } from './droneWorld';

const west=-Math.PI/2, tau=Math.PI*2;
const wrap=(angle:number)=>Math.atan2(Math.sin(angle),Math.cos(angle));
const lerp=MathUtils.lerp;
const clamp=MathUtils.clamp;
const v=(p:Point3)=>new Vector3(...p);
const roofs:Point3=[-.28,124,-41.51], island:Point3=[18.1,98.86,117.6];
type Key = {p:Vector3; heading:number; dip:number; stop?:StopId};
const node=(p:Point3,heading=west,dip=.12):Key=>({p:v(p),heading,dip});
function sight(p:Vector3,focus:Vector3) {
  const dx=focus.x-p.x,dz=focus.z-p.z;
  return {heading:Math.atan2(dx,-dz),dip:Math.atan2(p.y-focus.y,Math.hypot(dx,dz))};
}
const stops=SCENIC_STOPS.map(s=>{
  const k=node(s.point,s.id==='sea'?-west:west,s.id==='sea'?.025:.12);
  if(s.id==='ridge') {k.heading=west+MathUtils.degToRad(7.5);k.dip=.064;}
  if(s.id==='terraces'||s.id==='bend') Object.assign(k,sight(k.p,v(s.id==='bend'?island:roofs)));
  return {...k,stop:s.id};
});
const findStop=(id:StopId)=>stops.find(k=>k.stop===id);
const nextStop=(id:StopId)=>stops[stops.findIndex(k=>k.stop===id)+1]?.stop ?? null;

// The crest and regional terrain have another rise before the terraces. These
// local scene keyframes keep it in view before descending. Nothing leaves the app.
const spine:Key[]=[stops[0],node([3300,407,-40]),node([2050,352,-40]),node([950,327,-40]),
  node([470,303,-40]),node([255,252,-30]),stops[1],stops[2],node([-270,173,85]),stops[3],
  node([-2380,122,-40]),node([-2695,108,-40],-2.6,.08),stops[4]];

function between(a:Key,b:Key,t:number):Key {
  return {p:a.p.clone().lerp(b.p,t),heading:wrap(a.heading+t*wrap(b.heading-a.heading)),dip:lerp(a.dip,b.dip,t)};
}

function chapter(sim:DroneSimulation, dest:StopId,lens:FlightLens) {
  const end=spine.findIndex(k=>k.stop===dest);
  if(end<0)return [];
  let best=Infinity, slot=0, join=spine[0];
  for(let i=0;i<spine.length-1;i++) {
    const a=spine[i],b=spine[i+1],d=b.p.clone().sub(a.p);
    const t=clamp(sim.position.clone().sub(a.p).dot(d)/d.lengthSq(),0,1), k=between(a,b,t);
    const distance=k.p.distanceToSquared(sim.position);
    if(distance<best) {best=distance;slot=i+t;join=k;}
  }
  const start:Key={p:sim.position.clone(),heading:sim.heading,dip:sim.elevation-lens.bias};
  const path=[start];
  if(best>1e-10)path.push(join);
  if(slot<=end) for(let j=Math.floor(slot)+1;j<=end;j++)path.push(spine[j]);
  else for(let j=Math.ceil(slot)-1;j>=end;j--)path.push(spine[j]);
  return path;
}

function circle(sim:DroneSimulation,lens:FlightLens) {
  const center=v(roofs),offset=sim.position.clone().sub(center),path:Key[]=[];
  for(let i=0;i<=96;i++) {
    const angle=tau*i/96,c=Math.cos(angle),s=Math.sin(angle),p=sim.position.clone();
    if(i>0&&i<96)p.set(center.x+c*offset.x-s*offset.z,p.y,center.z+s*offset.x+c*offset.z);
    path.push({p,...sight(p,center)});
  }
  path[0].heading=sim.heading;path[0].dip=sim.elevation-lens.bias;
  return path;
}

type Leg={from:Key;to:Key;length:number};
export class ScenicGuide {
  readonly sim=new DroneSimulation();
  valid=false;
  mode:GuideReading['mode']='still';
  reason:FlightReason=null;
  stop:StopId|null=null;
  next:StopId|null='ridge';
  remaining=0;
  private legs:Leg[]=[];
  private leg=0;
  private along=0;
  private yawOffset=0;
  private pitchOffset=0;
  private homeView?: {heading:number;elevation:number};
  private lastLensArm=0;

  pause() {
    this.sim.brake();this.legs=[];this.mode='still';
  }

  private arrived(stop:StopId|null) {
    this.pause(); this.valid=true;this.reason=null;this.stop=stop;
    this.next=stop ? nextStop(stop) : this.nearest(); this.remaining=0;
  }

  private nearest(world?:DroneWorld,lens?:FlightLens) {
    const sorted=stops.slice().sort((a,b)=>a.p.distanceToSquared(this.sim.position)-b.p.distanceToSquared(this.sim.position));
    if(!world || !lens)return sorted[0].stop;
    const scratch=new DroneSimulation();
    return sorted.find(s=>!scratch.place(world,s.p,s.heading,s.dip+lens.bias,lens))?.stop ?? null;
  }

  private fail(reason:FlightReason,world:DroneWorld,lens:FlightLens) {
    this.pause();this.reason=reason;this.remaining=0;this.next=this.nearest(world,lens);
  }

  private cut(world:DroneWorld,key:Key,lens:FlightLens,focus?:Vector3) {
    const reason=this.sim.place(world,key.p,key.heading,clamp(key.dip+lens.bias,.1,1.1),lens,focus);
    if(reason) return reason;
    if(!this.valid) {
      this.sim.home.copy(this.sim.position);
      this.homeView={heading:this.sim.heading,elevation:this.sim.elevation};
    }
    this.arrived(key.stop ?? null);return null;
  }

  home(world:DroneWorld,lens:FlightLens) {
    if(!this.valid) return;
    const pose=this.homeView ?? this.sim;
    const target=stops.find(s=>s.p.distanceToSquared(this.sim.home)<.0001);
    const reason=this.cut(world,{p:this.sim.home.clone(),heading:pose.heading,dip:pose.elevation-lens.bias,stop:target?.stop},lens);
    if(reason)this.fail(reason,world,lens);
  }

  launch(world:DroneWorld,lens:FlightLens,plot:Plot1961|undefined,mode:TerrainMode) {
    if(!plot || !this.sim.launch(world,plot,mode,lens)) {
      this.valid=false;this.stop=null;this.fail(plot?'connection':'invalid',world,lens);return;
    }
    this.arrived(null);this.mode='manual';
    this.homeView={heading:this.sim.heading,elevation:this.sim.elevation};
  }

  restore(world:DroneWorld,fix:FlightFix,lens:FlightLens) {
    const oldHome=this.sim.home.clone();
    const reason=this.sim.restore(world,fix,lens);
    if(reason) {this.valid=false;this.stop=null;this.fail(reason,world,lens);return;}
    const home=stops.find(k=>k.p.distanceToSquared(this.sim.home)<.0001);
    this.homeView=(oldHome.equals(this.sim.home)?this.homeView:undefined) ??
      (home?{heading:home.heading,elevation:home.dip+lens.bias}:{heading:fix.heading,elevation:fix.elevation});
    this.arrived(stops.find(k=>k.p.distanceToSquared(this.sim.position)<.0001)?.stop ?? null);
  }

  private plan(world:DroneWorld,lens:FlightLens,path:Key[],dest:StopId,mode:'tour'|'orbit'):FlightReason {
    if(!path.length)return 'invalid';
    const legs:Leg[]=[], arm=Math.max(this.sim.eye.distanceTo(this.sim.position),lens.arm);
    let remaining=0;
    for(let i=1;i<path.length;i++) {
      const from=path[i-1],to=path[i],length=from.p.distanceTo(to.p);
      if(length<.00001)continue;
      if(world.corridor(from.p,to.p,arm))return 'connection';
      legs.push({from,to,length});remaining+=length;
    }
    if(!legs.length){this.arrived(dest);return null;}
    this.sim.brake();this.legs=legs;this.leg=this.along=this.yawOffset=this.pitchOffset=0;
    this.remaining=remaining;this.mode=mode;this.next=dest;this.reason=null;this.lastLensArm=arm;
    return null;
  }

  private focus(world:DroneWorld,point:Point3):Vector3 {
    const target=v(point);
    target.y=Math.max(target.y,world.ground.groundY(target.x,target.z))+1.5;
    const sky=target.clone().setY(FLIGHT_CEILING_ASL_M-1),probe=target.clone();
    if(world.contact(sky,target,.15)) {
      let low=target.y,high=sky.y;
      for(let i=0;i<13;i++) {
        probe.y=(low+high)*.5;
        if(world.contact(sky,probe,.15))low=probe.y;else high=probe.y;
      }
      target.y=high+1;
    }
    return target;
  }

  private destination(world:DroneWorld,lens:FlightLens,action:Extract<GuideAction,{point:Point3}>):FlightReason {
    const {point}=action;
    if(!finitePoint(point)||point[1]<-2||point[1]>FLIGHT_CEILING_ASL_M-4)return 'invalid';
    if(!world.inside(point[0],point[2],action.kind==='jump'?80:ROTOR_CLEARANCE))return 'boundary';
    const focus=this.focus(world,point);
    if(action.kind==='look') {
      if(!this.valid)return 'invalid';
      const p=this.sim.position, aim=sight(p,focus);
      if(p.distanceTo(focus)<1)return 'camera';
      return this.sim.moveChecked(world,p,aim.heading,aim.dip+lens.bias,lens,focus);
    }
    for(const dy of [22,44,74])for(const [dx,dz] of [[48,28],[-40,32],[32,-44],[-48,-30]]) {
      const p=focus.clone();p.x+=dx;p.z+=dz;p.y=Math.max(focus.y+dy,world.ground.groundY(p.x,p.z)+dy);
      if(world.contact(p,focus,.12))continue;
      if(!this.cut(world,{p,...sight(p,focus)},lens,focus))return null;
    }
    return 'connection';
  }

  command(world:DroneWorld,lens:FlightLens,action:GuideAction,speedMultiplier=1) {
    this.pause();
    if(action.kind==='pause')return;
    this.reason=null;
    let reason:FlightReason=null;
    switch(action.kind) {
      case 'restore':
        this.restore(world,action.fix,lens);
        if(this.valid) {
          if(action.stop===null || (action.stop && findStop(action.stop)))this.stop=action.stop;
          if(action.next===null || (action.next && findStop(action.next)))this.next=action.next;
        }
        return;
      case 'stop': {
        const k=findStop(action.stop);reason=k?this.cut(world,k,lens):'invalid';break;
      }
      case 'jump':case 'look': reason=this.destination(world,lens,action);break;
      case 'resume': reason=this.valid?this.plan(world,lens,chapter(this.sim,action.stop,lens),action.stop,'tour'):'invalid';break;
      case 'orbit': reason=this.valid&&this.stop==='terraces'&&this.sim.position.distanceTo(stops[1].p)<.1?
        this.plan(world,lens,circle(this.sim,lens),'terraces','orbit'):'connection';break;
      case 'step': {
        if(!this.valid||!['forward','right','turn','lift'].includes(action.axis)||![1,-1].includes(action.sign)){reason='invalid';break;}
        const from=this.sim.position.clone(),p=from.clone(),h=this.sim.heading,n=action.sign;
        const stride=action.axis==='lift'?4:6,distance=n*stride*flightScale(speedMultiplier,world.span/stride);
        if(action.axis==='lift')p.y+=distance;
        if(action.axis==='forward')p.addScaledVector(new Vector3(Math.sin(h),0,-Math.cos(h)),distance);
        if(action.axis==='right')p.addScaledVector(new Vector3(Math.cos(h),0,Math.sin(h)),distance);
        reason=this.sim.moveChecked(world,p,wrap(h+(action.axis==='turn'?n*Math.PI/12:0)),this.sim.elevation,lens,undefined,speedMultiplier>1);
        if(!from.equals(this.sim.position))this.stop=null;
        if(!reason)this.mode='manual';
        break;
      }
      case 'takeover':if(!this.valid)reason='invalid';else {this.mode='manual';this.remaining=0;}break;
    }
    if(reason)this.fail(reason,world,lens);
  }

  advance(world:DroneWorld,lens:FlightLens,axes:DroneAxes,look:{yaw:number;pitch:number},seconds:number,reduced:boolean,speedMultiplier=1) {
    if(!this.valid)return;
    const travel=!!(axes.forward||axes.right||axes.turn||axes.lift);
    if(travel && this.mode!=='manual'){this.pause();this.mode='manual';this.remaining=0;}
    if(this.mode==='still' || this.mode==='manual') {
      if(this.mode==='still'&&!look.yaw&&!look.pitch)return;
      const before=this.sim.position.clone();
      this.sim.advance(world,axes,look,seconds,lens,reduced,speedMultiplier);
      if(!this.sim.position.equals(before))this.stop=null;
      if(travel||look.yaw||look.pitch||this.sim.reason)this.reason=this.sim.reason;
      return;
    }
    const leg=this.legs[this.leg];
    if(!leg)return;
    if(lens.arm>this.lastLensArm) {
      if(this.legs.slice(this.leg).some((l,i)=>world.corridor(i?l.from.p:this.sim.position,l.to.p,lens.arm))) {
        this.fail('connection',world,lens);return;
      }
      this.lastLensArm=lens.arm;
    }
    this.yawOffset=wrap(this.yawOffset+look.yaw);
    this.pitchOffset=clamp(this.pitchOffset-look.pitch,-1,1);
    const dt=clamp(seconds,0,.1),cruise=this.mode==='orbit'?18:axes.boost?190:115;
    // Expose the scenery on long legs and slow down before the next still. Never
    // cross a corner in one displayed frame: the rendered chord is the checked leg.
    const left=leg.length-this.along,normal=dt*Math.min(cruise,10+this.remaining*.55);
    // At any setting, approach the final still rather than jumping the last leg
    // in one frame. Elsewhere only the end of the current checked leg limits travel.
    const arrival=this.leg===this.legs.length-1 ? 10*dt-this.remaining*Math.expm1(-4.8*dt) : left;
    const distance=normal>0 ? normal*flightScale(speedMultiplier,Math.min(left,arrival)/normal) : 0;
    const atEnd=distance>=left-1e-8;
    this.along=atEnd?leg.length:this.along+distance;
    const k=atEnd?leg.to:between(leg.from,leg.to,this.along/leg.length),before=this.sim.position.clone();
    const reason=this.sim.moveChecked(world,k.p,wrap(k.heading+this.yawOffset),k.dip+lens.bias+this.pitchOffset,lens);
    if(reason){this.fail(reason,world,lens);return;}
    if(dt>0)this.sim.velocity.subVectors(k.p,before).divideScalar(Math.max(dt,Number.EPSILON));
    this.remaining=Math.max(0,this.remaining-distance); this.stop=null;
    if(atEnd) {
      this.leg++;this.along=0;
      if(this.leg===this.legs.length)this.arrived(this.next);
    }
  }
}
