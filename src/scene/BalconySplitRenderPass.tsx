import { useLayoutEffect, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, PerspectiveCamera, Vector4, type Scene, type WebGLRenderer } from 'three';
import { requiredOccluders, type Coast } from '../lib/coast';
import { analyzeSightline, withFutureSightlineRisk, type SightlineAnalysis } from '../lib/sightline';
import { useFutureSightlineCells } from '../lib/approvedNearby';
import { useAppStore } from '../store/useAppStore';
import { closeSplit, resolveSplit, useBalconySplit } from '../store/balconySplit';
import type { ApartmentSlot, Plot1961, TreeTuple } from '../types';
import { useOccluderRoots } from './Occluders';

export function splitScratch() {
  return { cameras: [new PerspectiveCamera(), new PerspectiveCamera()], viewport: new Vector4(),
    scissor: new Vector4(), color: new Color() };
}

/** The two full-width projections line up at the wipe; narrowing the viewport would squeeze the lens. */
export function drawBalconySplit(gl: WebGLRenderer, scene: Scene, active: PerspectiveCamera,
  decks: readonly [ApartmentSlot, ApartmentSlot], width: number, height: number, wipe: number,
  saved: ReturnType<typeof splitScratch>) {
  if (width < 2 || height < 1) return;
  const cut = Math.round(width * wipe / 100);
  const scissorTest = gl.getScissorTest(), auto = gl.autoClear, alpha = gl.getClearAlpha();
  gl.getScissor(saved.scissor); gl.getViewport(saved.viewport); gl.getClearColor(saved.color);
  try {
    gl.setViewport(0, 0, width, height);
    gl.setScissorTest(true);
    // Explicitly clear depth as well, even if a preceding pass disabled automatic clears.
    gl.autoClear = false;
    for (let i = 0; i < 2; i++) {
      const cam = saved.cameras[i];
      cam.copy(active, false);
      if(cam.aspect!==width/height){cam.aspect=width/height;cam.updateProjectionMatrix();}
      cam.position.fromArray(decks[i].balcony_world_3js);
      cam.updateMatrixWorld(true);
      gl.setScissor(i ? cut : 0, 0, i ? width - cut : cut, height);
      gl.clear(true, true, true);
      gl.render(scene, cam);
    }
  } finally {
    gl.autoClear = auto;
    gl.setClearColor(saved.color, alpha);
    gl.setViewport(saved.viewport); gl.setScissor(saved.scissor); gl.setScissorTest(scissorTest);
  }
}

type SplitProps = { plots: readonly Plot1961[]; coast: Coast; trees: TreeTuple[] | null };
function ActiveSplit({ plots, coast, trees, decks }: SplitProps & { decks: readonly [ApartmentSlot, ApartmentSlot] }) {
  const saved = useMemo(splitScratch, []);
  const roots = useOccluderRoots(), layers = useAppStore(s => s.layers), terrain = useAppStore(s => s.terrainMode);
  const style = useAppStore(s => s.visualStyle);
  const cells = useFutureSightlineCells();
  const [baseline, setBaseline] = useState<readonly [SightlineAnalysis | null, SightlineAnalysis | null] | null>(null);
  useLayoutEffect(() => {
    const measure = (apt: ApartmentSlot) => {
      const plot = plots.find(p => p.plot === apt.plot);
      return terrain === 'proposed' && plot ? analyzeSightline(apt, coast, roots, requiredOccluders(layers, terrain),
        plot.ew_angle_deg, layers.trees ? trees : null) : null;
    };
    setBaseline([measure(decks[0]), measure(decks[1])]);
  }, [decks, plots, coast, trees, roots, layers, terrain, style]);
  useLayoutEffect(() => {
    if (!baseline) return;
    const result = (i: 0 | 1) => withFutureSightlineRisk(baseline[i], cells)?.result ?? null;
    useBalconySplit.setState({ evidence: [result(0), result(1)] });
  }, [baseline, cells]);
  useLayoutEffect(() => () => { useBalconySplit.setState({ evidence:null }); }, []);
  useFrame(({ gl, scene, camera, size }) => {
    if (!(camera instanceof PerspectiveCamera) || !useBalconySplit.getState().pair) { gl.render(scene, camera); return; }
    drawBalconySplit(gl, scene, camera, decks, size.width, size.height, useBalconySplit.getState().wipe, saved);
  }, 1);
  return null;
}

/** Only an active comparison takes over R3F rendering. Never mount alongside the photographic pass. */
export function BalconySplitRenderPass(props: SplitProps) {
  const pair = useBalconySplit(s => s.pair), slots = useAppStore(s => s.comparisonSlots), plan = useAppStore(s => s.planMode);
  const decks = useMemo(() => pair && slots === pair ? resolveSplit(pair, plan, props.plots) : null, [pair, slots, plan, props.plots]);
  useLayoutEffect(() => { if (pair && !decks) closeSplit(); }, [pair, decks]);
  return decks ? <ActiveSplit {...props} decks={decks}/> : null;
}
