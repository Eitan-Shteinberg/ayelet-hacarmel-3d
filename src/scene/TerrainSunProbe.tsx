import { memo, useLayoutEffect, useMemo } from 'react';
import type { Project1961Data, SceneMetadata } from '../types';
import { useAppStore } from '../store/useAppStore';
import { sunStudyReceiver, sunStudyReference, terrainSunCache } from '../lib/terrainHorizon';
import { useOccluderRoots } from './Occluders';

export const TerrainSunProbe = memo(function TerrainSunProbe({ meta, project }: {
  meta: SceneMetadata; project: Project1961Data;
}) {
  const mode = useAppStore(s => s.terrainMode), season = useAppStore(s => s.season);
  const preset = useAppStore(s => s.cameraPreset), plot = useAppStore(s => s.selectedPlot);
  const apt = useAppStore(s => s.cameraPreset.startsWith('balcony') ? s.selectedAptId : null);
  const sectionZ = useAppStore(s => s.cameraPreset === 'section' ? s.sectionZ : 0);
  const reference = useAppStore(sunStudyReference);
  const publish = useAppStore(s => s.setTerrainSunStudy);
  const roots = useOccluderRoots(), site = roots.get(`site-${mode}`), region = roots.get('terrain-regional');
  const crest = roots.get('terrain-carmel-crest');
  const cache = useMemo(() => terrainSunCache(meta.terrain, mode, site, region, crest), [meta.terrain, mode, site, region, crest]);
  useLayoutEffect(() => {
    const receiver = sunStudyReceiver(meta, project, preset, plot, apt, sectionZ);
    const study = cache && receiver ? cache(receiver, season) : null;
    publish(study && { ...study, reference });
  }, [cache, season, meta, project, preset, plot, apt, sectionZ, reference, publish]);
  useLayoutEffect(() => () => publish(null), [publish]);
  return null;
});
