import {create} from 'zustand';

export type Point3 = [number, number, number];
export type StopId = 'ridge' | 'terraces' | 'bend' | 'city' | 'sea';
export type FlightFix = {position:Point3; home:Point3; heading:number; elevation:number; eye:Point3; target:Point3; fov:number};
export type FlightReason = 'boundary'|'obstacle'|'camera'|'layers'|'connection'|'invalid'|null;
export type GuideAction =
  | {kind:'stop'|'resume'; stop:StopId}
  | {kind:'jump'|'look'; point:Point3}
  | {kind:'step'; axis:'forward'|'right'|'turn'|'lift'; sign:1|-1}
  | {kind:'restore'; fix:FlightFix; stop?:StopId|null; next?:StopId|null}
  | {kind:'orbit'|'pause'|'takeover'};
export type GuideReading = {fix:FlightFix|null; stop:StopId|null; next:StopId|null;
  mode:'manual'|'still'|'tour'|'orbit'; reason:FlightReason; remaining:number};
const empty:GuideReading={fix:null,stop:null,next:null,mode:'manual',reason:null,remaining:0};
interface GuideState extends GuideReading {
  enabled:boolean; fast:boolean; clean:boolean; seq:number; action:GuideAction|null;
  begin:(action?:GuideAction)=>void; close:()=>void; send:(action:GuideAction)=>void;
  publish:(reading:GuideReading)=>void;
}
// Only low-rate, copied snapshots cross from the render loop into the interface.
export const useFlightGuide=create<GuideState>((set)=>({
  ...empty,enabled:false,fast:false,clean:false,seq:0,action:null,
  begin:(action)=>set(s=>({...empty,enabled:true,fast:false,clean:false,seq:s.seq+1,action:action??null})),
  close:()=>set({...empty,enabled:false,fast:false,clean:false,action:null}),
  send:action=>set(s=>({action,seq:s.seq+1})),
  publish:reading=>set(reading),
}));
