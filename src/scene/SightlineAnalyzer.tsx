import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { PerspectiveCamera } from 'three';
import type { Project1961Data, TreeTuple } from '../types';
import { useAppStore } from '../store/useAppStore';
import { requiredOccluders, type Coast } from '../lib/coast';
import { analyzeSightline, nearshoreFrameMask, withFutureSightlineRisk } from '../lib/sightline';
import { useFutureSightlineCells } from '../lib/approvedNearby';
import { balconyLocation } from '../lib/balcony';
import { useOccluderRoots } from './Occluders';

export function SightlineAnalyzer({ p1961, coast, trees }: { p1961: Project1961Data; coast: Coast; trees: TreeTuple[] | null }) {
  const selectedAptId = useAppStore(s => s.selectedAptId);
  const selectedPlot = useAppStore(s => s.selectedPlot);
  const layers = useAppStore(s => s.layers);
  const terrainMode = useAppStore(s => s.terrainMode);
  const style = useAppStore(s => s.visualStyle);
  const toolsOpen = useAppStore(s => s.toolsOpen && s.toolsTab!=='plots');
  const cameraPreset = useAppStore(s => s.cameraPreset);
  const setSightline = useAppStore(s => s.setSightline);
  const setFrame = useAppStore(s => s.setSightlineFrame);
  const roots = useOccluderRoots();
  const balcony = cameraPreset.startsWith('balcony');
  const location = useMemo(() => (balcony || selectedAptId) ? balconyLocation(p1961, selectedPlot, selectedAptId) : null,
    [p1961, selectedPlot, selectedAptId, balcony]);
  // Existing mode is not evidence for a view from an unbuilt apartment.
  const [baseline, setBaseline] = useState<ReturnType<typeof analyzeSightline>>(null);
  const cells = useFutureSightlineCells();
  const analysis = useMemo(() => withFutureSightlineRisk(baseline, cells), [baseline, cells]);
  const sampled = useRef(-Infinity);
  useLayoutEffect(() => {
    const next = terrainMode === 'proposed' && location?.apt && (balcony || location.apt.id === selectedAptId)
      ? analyzeSightline(location.apt, coast, roots, requiredOccluders(layers, terrainMode), location.plot.ew_angle_deg, layers.trees ? trees : null)
      : null;
    setBaseline(next);
    sampled.current = -Infinity;
    setFrame(null);
  }, [location, balcony, selectedAptId, coast, layers, terrainMode, roots, trees, style, setFrame]);
  useLayoutEffect(() => { setSightline(analysis?.result ?? null); }, [analysis, setSightline]);
  useFrame(({camera, clock}) => {
    if (!balcony || !analysis || !(camera instanceof PerspectiveCamera) || clock.elapsedTime-sampled.current < .125) return;
    sampled.current = clock.elapsedTime;
    const mask = nearshoreFrameMask(camera, analysis.rays);
    if (mask !== useAppStore.getState().sightlineFrame) setFrame(mask);
  });

  if (!analysis || balcony || toolsOpen) return null;
  return <group name="sightline-rays">{analysis.rays.map((r, i) => {
    const risk = !!analysis.result.futureRisk?.plansByRay[i]?.length;
    return <Line key={i} points={risk ? [r.points[0],r.water] : r.points} color={risk ? '#e879f9' : r.clear ? '#38bdf8' : '#f59e0b'}
      lineWidth={risk ? 2.2 : 1.6} transparent opacity={risk ? .85 : r.clear ? .65 : .5}
      dashed={risk || !r.clear} dashSize={risk ? 9 : 5} gapSize={3} />;
  })}</group>;
}
