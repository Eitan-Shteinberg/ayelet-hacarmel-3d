import { useLayoutEffect, useMemo, type RefObject } from 'react';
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
