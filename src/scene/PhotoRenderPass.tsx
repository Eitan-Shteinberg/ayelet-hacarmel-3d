import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Vector4 } from 'three';
import type { SceneMetadata } from '../types';
import { photoViewport, referenceCamera, type PhotoReference } from '../lib/photoMatch';
import { TerrainElevationIndex } from '../lib/terrainCollision';
import { useOccluderRoots } from './Occluders';

/** Render the same scene once through a fixed photographic lens. Never borrow or move the orbit camera. */
export function PhotoRenderPass({photo,terrain,frame,onReady}: {
  photo: PhotoReference; terrain: SceneMetadata['terrain']; frame: RefObject<HTMLDivElement | null>;
  onReady: (id: string | null) => void;
}) {
  const roots = useOccluderRoots();
  const camera = useMemo(() => {
    if (!roots.has('site-existing') || !roots.has('terrain-regional') || !roots.has('terrain-carmel-crest')) return null;
    const index = new TerrainElevationIndex(terrain,'existing',roots);
    return referenceCamera(photo,index.groundY(photo.station.east,-photo.station.north));
  }, [roots,terrain,photo]);
  const rect = useRef<DOMRect | null>(null);
  const saved = useMemo(() => ({viewport:new Vector4(),scissor:new Vector4()}),[]);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => { rect.current = node.getBoundingClientRect(); };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(node); if (node.parentElement) resize.observe(node.parentElement);
    window.addEventListener('resize',measure);
    return () => { resize.disconnect(); window.removeEventListener('resize',measure); rect.current=null; };
  }, [frame,photo]);
  useLayoutEffect(() => {
    onReady(camera ? photo.id : null);
    return () => onReady(null);
  }, [camera,photo,onReady]);
  useFrame(({gl,scene,size}) => {
    if (!camera || !rect.current) return;
    const r = photoViewport(rect.current,size);
    if (r.width < 1 || r.height < 1) return;
    const scissor = gl.getScissorTest();
    gl.getViewport(saved.viewport); gl.getScissor(saved.scissor);
    try {
      gl.setViewport(r.x,r.y,r.width,r.height);
      gl.setScissor(r.x,r.y,r.width,r.height); gl.setScissorTest(true);
      gl.render(scene,camera);
    } finally {
      gl.setViewport(saved.viewport); gl.setScissor(saved.scissor); gl.setScissorTest(scissor);
    }
  }, 1);
  return null;
}
