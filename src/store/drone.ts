import {create} from 'zustand';

export interface DroneAxes {forward:number;right:number;turn:number;lift:number;boost:boolean}
export type DroneSource='keys'|'move'|'look';
export const NO_DRONE_FIX={height:null,speed:null,heading:null,distance:null} as const;
export type DroneTelemetry = {status:'loading'|'flying'|'limited'|'blocked'} &
  ({height:number; speed:number; heading:number; distance:number} | typeof NO_DRONE_FIX);
interface DroneSession {
  active:boolean; paused:boolean; unavailable:boolean;
  speedMultiplier:number; adjustSpeed:(direction:1|-1)=>void; resetSpeed:()=>void;
  axes:DroneAxes; homeSeq:number; brakeSeq:number; telemetry:DroneTelemetry;
  enter:(opener?:HTMLElement|null)=>void; exit:()=>void; fail:()=>void;
  setInput:(source:DroneSource,input:Partial<DroneAxes>)=>void;
  addLook:(yaw:number,pitch:number)=>void; consumeLook:()=>{yaw:number;pitch:number};
  clearInput:()=>void; brake:()=>void; home:()=>void; setPaused:(paused:boolean)=>void;
  setTelemetry:(telemetry:DroneTelemetry)=>void;
}
const neutral:DroneAxes={forward:0,right:0,turn:0,lift:0,boost:false};
const waiting:DroneTelemetry={status:'loading',...NO_DRONE_FIX};
const clamp=(n:number)=>Math.max(-1,Math.min(1,Number.isFinite(n)?n:0));
let returnFocus:HTMLElement|null=null;

/** Flight is a temporary second camera. It never writes the explorer's plot, sheets, URL or camera preset. */
export const useDrone=create<DroneSession>((set,get)=>{
  const inputs=new Map<DroneSource,Partial<DroneAxes>>();
  let yaw=0,pitch=0;
  function reset(){inputs.clear();yaw=pitch=0;return neutral;}
  return {
    active:false,paused:false,unavailable:false,axes:neutral,homeSeq:0,brakeSeq:0,telemetry:waiting,speedMultiplier:1,
    adjustSpeed:direction=>set(s=>{
      const next=direction===1?s.speedMultiplier*2:Math.max(1,s.speedMultiplier/2);
      return Number.isFinite(next)&&next!==s.speedMultiplier?{speedMultiplier:next}:s;
    }),
    resetSpeed:()=>set({speedMultiplier:1}),
    enter:opener=>{
      if(get().active)return;
      returnFocus=opener??null;
      set({active:true,paused:false,unavailable:false,telemetry:waiting,axes:reset(),homeSeq:0,brakeSeq:0,speedMultiplier:1});
    },
    exit:()=>set({active:false,paused:false,axes:reset(),telemetry:waiting,speedMultiplier:1}),
    fail:()=>set({active:false,paused:false,unavailable:true,axes:reset(),telemetry:waiting,speedMultiplier:1}),
    setInput:(source,input)=>{
      if(!get().active||get().paused)return;
      inputs.set(source,input);
      const merged={...neutral};
      for(const sample of inputs.values()){
        for(const k of ['forward','right','turn','lift'] as const)merged[k]+=clamp(sample[k]??0);
        merged.boost||=!!sample.boost;
      }
      for(const k of ['forward','right','turn','lift'] as const)merged[k]=clamp(merged[k]);
      set({axes:merged});
    },
    addLook:(y,p)=>{if(get().active&&!get().paused){yaw=clamp(yaw+y);pitch=clamp(pitch+p);}},
    consumeLook:()=>{const result={yaw,pitch};yaw=pitch=0;return result;},
    clearInput:()=>set({axes:reset()}),
    brake:()=>set(s=>({axes:reset(),brakeSeq:s.brakeSeq+1})),
    home:()=>set(s=>({axes:reset(),homeSeq:s.homeSeq+1,brakeSeq:s.brakeSeq+1})),
    setPaused:paused=>set(s=>({paused,axes:reset(),brakeSeq:s.brakeSeq+1})),
    setTelemetry:telemetry=>{if(get().active)set({telemetry});},
  };
});

export function restoreDroneFocus(){
  const el=returnFocus?.isConnected&&!returnFocus.closest('[hidden]')?returnFocus:document.getElementById('scenic-fly')??
    document.getElementById('dock-views')??document.getElementById('enter-drone');
  returnFocus=null;el?.focus({preventScroll:true});
}
