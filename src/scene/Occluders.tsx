import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { Object3D } from 'three';

type Register = (key: string, root: Object3D | null) => void;
const RegisterContext = createContext<Register | null>(null);
const RootsContext = createContext<ReadonlyMap<string, Object3D>>(new Map());

export function Occluders({ children }: { children: ReactNode }) {
  const [roots, setRoots] = useState(new Map<string, Object3D>());
  const register = useCallback<Register>((key, root) => {
    setRoots(old => {
      if ((old.get(key) ?? null) === root) return old;
      const next = new Map(old);
      if (root) next.set(key, root);
      else next.delete(key);
      return next;
    });
  }, []);
  return <RegisterContext.Provider value={register}><RootsContext.Provider value={roots}>
    {children}
  </RootsContext.Provider></RegisterContext.Provider>;
}

export function useOccluder(key: string) {
  const register = useContext(RegisterContext);
  if (!register) throw new Error('Occluder outside scene registry');
  return useCallback((root: Object3D | null) => register(key, root), [register, key]);
}

export const useOccluderRoots = () => useContext(RootsContext);
