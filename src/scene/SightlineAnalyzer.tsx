import { useLayoutEffect, useMemo, useState } from 'react';
import { Line } from '@react-three/drei';
import type { Project1961Data } from '../types';
import { useAppStore } from '../store/useAppStore';
import { requiredOccluders, type Coast } from '../lib/coast';
import { analyzeSightline, type RayVisual } from '../lib/sightline';
import { useOccluderRoots } from './Occluders';

export function SightlineAnalyzer({ p1961, coast }: { p1961: Project1961Data; coast: Coast }) {
  const selectedAptId = useAppStore(s => s.selectedAptId);
  const layers = useAppStore(s => s.layers);
  const terrainMode = useAppStore(s => s.terrainMode);
  const style = useAppStore(s => s.visualStyle);
  const toolsOpen = useAppStore(s => s.toolsOpen);
  const cameraPreset = useAppStore(s => s.cameraPreset);
  const setSightline = useAppStore(s => s.setSightline);
  const roots = useOccluderRoots();
  const [rays, setRays] = useState<RayVisual[]>([]);
  const apt = useMemo(() => p1961.plots.flatMap(p => p.apartments).find(a => a.id === selectedAptId),
    [p1961, selectedAptId]);

  useLayoutEffect(() => {
    const keys = requiredOccluders(layers, terrainMode);
    const analysis = apt && analyzeSightline(apt, coast, roots, keys);
    setRays(analysis?.rays ?? []);
    setSightline(analysis?.result ?? null);
  }, [apt, coast, layers, terrainMode, style, roots, setSightline]);

  if (!rays.length || cameraPreset.startsWith('balcony') || toolsOpen) return null;
  return <group name="sightline-rays">{rays.map((r, i) => (
    <Line key={i} points={r.points} color={r.clear ? '#38bdf8' : '#f59e0b'} lineWidth={1.6}
      transparent opacity={r.clear ? 0.65 : 0.5} dashed={!r.clear} dashSize={5} gapSize={3} />
  ))}</group>;
}
