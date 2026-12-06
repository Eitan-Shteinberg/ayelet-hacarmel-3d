import { useCallback, useEffect, useState } from 'react';

// A missing core GLB must not withhold all the other georeferenced context.
export const CONTEXT_FALLBACK_MS = 3500;
export function useCoreLoading(sceneAvailable: boolean, photoStudy: boolean) {
  const [coreTerrainReady, setReady] = useState(false);
  const [released, setReleased] = useState(false);
  const onCoreMounted = useCallback(() => setReady(true), []);
  useEffect(() => {
    if (!sceneAvailable || coreTerrainReady || released) return;
    if (photoStudy) { setReleased(true); return; }
    const timer = window.setTimeout(() => setReleased(true), CONTEXT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [sceneAvailable, coreTerrainReady, released, photoStudy]);
  return {coreTerrainReady, onCoreMounted, loadContext:sceneAvailable && (coreTerrainReady || released || photoStudy)};
}
