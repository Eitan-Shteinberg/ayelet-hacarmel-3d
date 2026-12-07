import { useLayoutEffect, useMemo, type MutableRefObject, type RefObject } from 'react';
import type { OrbitControls } from 'three-stdlib';
import { BalconyGyroLook, stopBalconyGyro, useBalconyGyroStatus } from '../lib/balconyGyro';

export function useDeviceOrientation(controls: RefObject<OrbitControls | null>, enabled: boolean, view: string, seq: number) {
  const look = useMemo(() => new BalconyGyroLook(), []);
  useLayoutEffect(() => { look.recenter(); }, [look, view, seq]);
  useLayoutEffect(() => {
    if (!enabled) { stopBalconyGyro(); return; }
    const ctrl = controls.current;
    const manual = () => {
      if (useBalconyGyroStatus.getState().status !== 'off') stopBalconyGyro();
    };
    ctrl?.addEventListener('start', manual);
    return () => { ctrl?.removeEventListener('start', manual); stopBalconyGyro(); };
  }, [controls, enabled]);
  return look;
}

// The free/orbit camera only holds a ref; the sensor module is requested on a mobile balcony.
export default function GyroController({controls,view,seq,driver}:{
  controls:RefObject<OrbitControls|null>; view:string; seq:number; driver:MutableRefObject<BalconyGyroLook|null>;
}) {
  const look=useDeviceOrientation(controls,true,view,seq);
  useLayoutEffect(()=>{driver.current=look;return ()=>{driver.current=null;};},[look,driver]);
  return null;
}
