import {Raycaster,Vector3,type Object3D} from 'three';
import {create} from 'zustand';
import type {ApartmentSlot,Building1961,Plot1961} from '../types';
import {streetFrontage} from './streetFrontage';

type CutPoint={x:number;z:number;y:number};
export interface FrontageCut {
  id:string;street:number;stationY:number;sillY:number;deckY:number;sillDistance:number;length:number;
  ground:[number,number][]; walls:[number,number][];wallsChecked:boolean;
}
export const useFrontageCut=create<{cut:FrontageCut|null}>(()=>({cut:null}));

/** Unfold the two section lines at the sill. The connecting line is not a driveway or walking route. */
export function frontageCut(plot:Plot1961,building:Building1961,apt:ApartmentSlot,
  groundY:(x:number,z:number)=>number,wallRoot?:Object3D):FrontageCut|null {
  const station=streetFrontage(plot,building),garage=building.volumes.find(v=>v.garage)?.garage;
  if(!station||!garage||!garage.edges_uv.length||!garage.stations.length)return null;
  const [u0,v0,u1,v1]=garage.edges_uv[0],u=(u0+u1)/2,v=(v0+v1)/2,c=Math.cos(building.angle_rad),s=Math.sin(building.angle_rad);
  const origin={x:station.x,z:station.z,y:groundY(station.x,station.z)};
  const sill={x:building.center_local[0]+u*c-v*s,z:-building.center_local[1]-u*s-v*c,y:garage.stations[0][2]};
  const [x,,z]=apt.balcony_world_3js,deck={x,z,y:apt.elevation_asl_m};
  const distance=(a:CutPoint,b:CutPoint)=>Math.hypot(a.x-b.x,a.z-b.z);
  const sillDistance=distance(origin,sill),length=sillDistance+distance(sill,deck);
  if(!Number.isFinite(length)||length<=0)return null;
  const ground:FrontageCut['ground']=[],walls:FrontageCut['walls']=[];
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0));
  wallRoot?.updateWorldMatrix(true,true);
  // Half-metre samples: thin walls between samples can be missed.
  for(const [a,b,start] of [[origin,sill,0],[sill,deck,sillDistance]] as const){
    const d=distance(a,b),steps=Math.max(1,Math.ceil(d/.5));
    for(let i=ground.length?1:0;i<=steps;i++){
      const t=i/steps,x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t,at=start+d*t,base=groundY(x,z);
      ground.push([at,base]);
      if(wallRoot){ray.ray.origin.set(x,1500,z);const top=ray.intersectObject(wallRoot,true)[0]?.point.y;
        if(top!==undefined&&top>base)walls.push([at,top]);}
    }
  }
  return {id:apt.id,street:station.preset==='street5_eye'?5:3,stationY:origin.y,sillY:sill.y,deckY:deck.y,
    sillDistance,length,ground,walls,wallsChecked:!!wallRoot};
}
