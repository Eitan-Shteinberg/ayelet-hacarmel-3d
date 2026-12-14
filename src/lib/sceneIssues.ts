import {create} from 'zustand';

type Recovery = () => void;
export const useSceneIssues=create<{layers:ReadonlyMap<string,Recovery>}>(()=>({layers:new Map()}));

// Separate scene instances (e.g. photo comparison) must not clear a newer failure.
export function reportLayerFailure(name:string,retry:Recovery) {
  useSceneIssues.setState(s=>({layers:new Map(s.layers).set(name,retry)}));
  return ()=>{
    useSceneIssues.setState(s=>{
      if(s.layers.get(name)!==retry)return s;
      const layers=new Map(s.layers);layers.delete(name);return {layers};
    });
  };
}
