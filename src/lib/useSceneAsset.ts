import {useEffect, useState} from 'react';
import {fetchJsonWithRetry} from './fetchRetry';
import {reportLayerFailure} from './sceneIssues';

export function useSceneAsset<T>(name:string, enabled:boolean, initial:T|null=null) {
  const [data,setData]=useState<T|null>(initial),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!enabled||data!==null)return;
    const controller=new AbortController(), {signal}=controller;
    let unregister:(()=>void)|undefined;
    fetchJsonWithRetry<T>(`${import.meta.env.BASE_URL}data/${name}`,{signal,cache:attempt?'no-cache':'default'})
      .then(result=>{if(!signal.aborted)setData(result);})
      .catch(error=>{if(!signal.aborted){
        console.warn(`Scene layer unavailable: ${name}`,error);
        unregister=reportLayerFailure(name,()=>setAttempt(n=>n+1));
      }});
    return ()=>{controller.abort();unregister?.();};
  },[enabled,data,attempt,name]);
  return data;
}
