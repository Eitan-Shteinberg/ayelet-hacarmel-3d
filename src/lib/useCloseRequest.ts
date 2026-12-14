import {useEffect,useRef} from 'react';

/** Let supported mobile browsers dismiss in-page UI on system Back without rewriting shared URLs. */
export function useCloseRequest(active:boolean, close:()=>void) {
  const action=useRef(close);action.current=close;
  useEffect(()=>{
    const Watcher=(window as Window & {CloseWatcher?:new()=>EventTarget & {destroy():void}}).CloseWatcher;
    if(!active||!Watcher)return;
    const watcher=new Watcher();
    const handle=()=>action.current();
    watcher.addEventListener('close',handle);
    return ()=>{watcher.removeEventListener('close',handle);watcher.destroy();};
  },[active]);
}
