import {useLayoutEffect} from 'react';
import type {Project1961Data,SceneMetadata} from '../types';
import {useAppStore} from '../store/useAppStore';
import {useOccluderRoots} from './Occluders';
import {TerrainElevationIndex} from '../lib/terrainCollision';
import {frontageCut,useFrontageCut} from '../lib/frontageCut';

export function FrontageCutProbe({project,terrain}:{project:Project1961Data;terrain:SceneMetadata['terrain']}){
  const id=useAppStore(s=>s.selectedAptId),number=useAppStore(s=>s.selectedPlot),mode=useAppStore(s=>s.terrainMode);
  const roots=useOccluderRoots();
  useLayoutEffect(()=>{
    const plot=project.plots.find(p=>p.plot===number),apt=plot?.apartments.find(a=>a.id===id);
    const building=plot?.buildings.find(b=>b.code===apt?.building);
    if(!plot||!building||!apt||mode!=='proposed'||!roots.has('site-proposed'))return;
    const index=new TerrainElevationIndex(terrain,mode,roots);
    const cut=frontageCut(plot,building,apt,(x,z)=>index.groundY(x,z),roots.get('retaining-walls'));
    useFrontageCut.setState({cut});
    return ()=>useFrontageCut.setState({cut:null});
  },[project,terrain,roots,id,number,mode]);
  return null;
}
