import {create} from 'zustand';
import type {FlightFix,StopId} from '../store/flightGuide';

type Light='day'|'sunset';
type Progress={hill:boolean;water:boolean;bend:boolean;light:boolean;stamp:string|null;mood:Light|null};
const empty:Progress={hill:false,water:false,bend:false,light:false,stamp:null,mood:null};
const key='ayelet-field-notes-v1';
function load() {
  try{
    const raw=localStorage.getItem(key);if(!raw)return null;const p=JSON.parse(raw);
    if(!p||!['hill','water','bend','light'].every(k=>typeof p[k]==='boolean')||
      !(p.stamp===null||typeof p.stamp==='string'&&/^[a-z0-9:-]{1,24}$/.test(p.stamp))||
      !(p.mood===null||p.mood==='day'||p.mood==='sunset'))return null;
    return {...empty,hill:p.hill,water:p.water,bend:p.bend,light:p.light,stamp:p.stamp,mood:p.mood} as Progress;
  }catch{return null;}
}
function write(p:Progress|null){
  try{if(p)localStorage.setItem(key,JSON.stringify(p));else localStorage.removeItem(key);return true;}
  catch{return false;}
}
const saved=load();
export const useFieldNotes=create<{enabled:boolean;progress:Progress;durable:boolean}>(()=>({enabled:!!saved,progress:saved??empty,durable:true}));
export function enableNotes(on:boolean){
  useFieldNotes.setState({enabled:on,progress:{...empty},durable:write(on?empty:null)});
}
export function resetNotes(){enableNotes(useFieldNotes.getState().enabled);}
function patch(change:Partial<Progress>){
  const {enabled,progress}=useFieldNotes.getState();if(!enabled)return;
  const next={...progress,...change};useFieldNotes.setState({progress:next,durable:write(next)});
}
// No track or raw coordinates in storage. Keep only the last explicitly saved
// composition's local fingerprint, independent of hour, for the light pair.
export function compositionKey(f:FlightFix) {
  const s=[...f.eye.map(n=>Math.round(n/2)),...f.target.map(n=>Math.round(n/2)),Math.round(f.fov)].join(':');
  let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);
  return (h>>>0).toString(36);
}
export function noteStill(stamp:string,mood:Light) {
  const {progress:p}=useFieldNotes.getState();
  patch({stamp,mood,light:p.light||(p.stamp===stamp&&p.mood!==null&&p.mood!==mood)});
}
export function noteObservation(stop:StopId,fix:FlightFix|null,expected:readonly number[],isStatic=false,proposed=true) {
  if(!useFieldNotes.getState().enabled||stop==='bend'&&!proposed)return false;
  if(!isStatic){
    if(!fix||Math.hypot(fix.position[0]-expected[0],fix.position[2]-expected[2])>200)return false;
    const dx=fix.target[0]-fix.eye[0],dz=fix.target[2]-fix.eye[2],side=dx/Math.max(.001,Math.hypot(dx,dz));
    if(stop==='ridge'&&side>-.45||stop==='sea'&&side<.45)return false;
    if(stop==='bend'){
      const dy=fix.target[1]-fix.eye[1],[x,y,z]=[18.1-fix.eye[0],98.86-fix.eye[1],117.6-fix.eye[2]];
      if((x*dx+y*dy+z*dz)/(Math.hypot(x,y,z)*Math.hypot(dx,dy,dz))<Math.cos(fix.fov*Math.PI/360))return false;
    }
  }
  if(stop==='ridge')patch({hill:true});else if(stop==='sea')patch({water:true});else if(stop==='bend')patch({bend:true});else return false;
  return true;
}
