import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { Mesh, PerspectiveCamera, PlaneGeometry, Scene, Vector4, type Object3D } from 'three';
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { photos } from '../lib/photoReferences';
import { PhotoRenderPass } from './PhotoRenderPass';
import type { SceneMetadata } from '../types';

let roots = new Map<string,Object3D>();
type Tick = (state: { gl: ReturnType<typeof recorder>; camera:PerspectiveCamera; scene:Scene; size:{left:number;top:number;height:number} }) => void;
let tick: Tick;
vi.mock('@react-three/fiber', () => ({ useFrame: (fn: Tick, order:number) => { expect(order).toBe(1); tick=fn; } }));
vi.mock('./Occluders', () => ({ useOccluderRoots: () => roots }));
function recorder() {
  return {
    getViewport: (out:Vector4) => out.set(0,0,390,844), setViewport:vi.fn(),
    getScissor: (out:Vector4) => out.set(1,2,388,840), setScissor:vi.fn(),
    getScissorTest:() => false, setScissorTest:vi.fn(), render:vi.fn(),
  };
}
it('draws through the registered lens inside the measured photo frame and restores render state even on failure', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('ResizeObserver',class {observe() {} disconnect() {}});
  const root=createRoot(document.createElement('div')), frame={current:document.createElement('div')}, onReady=vi.fn();
  const width=380,height=285,top=120,left=5;
  frame.current.getBoundingClientRect=() => new DOMRect(left,top,width,height);
  const terrain:SceneMetadata['terrain']=JSON.parse(readFileSync(resolve('public','data','scene-metadata.json'),'utf8')).terrain;
  const gl=recorder(), interactive=new PerspectiveCamera(66,.47,.6,25000), scene=new Scene();
  interactive.position.set(13,160,-20); interactive.lookAt(155,113,24);
  const before=interactive.quaternion.clone();
  const run=() => tick({gl,camera:interactive,scene,size:{left:0,top:0,height:844}});
  const geo=new PlaneGeometry(30,30).rotateX(-Math.PI/2);
  try {
    const render=() => act(() => root.render(h(PhotoRenderPass,{photo:photos[1],terrain,frame,onReady})));
    render();run(); expect(gl.render).not.toHaveBeenCalled();expect(onReady).toHaveBeenLastCalledWith(null);
    roots=new Map(['site-existing','terrain-regional','terrain-carmel-crest'].map(k => [k,new Mesh(geo)]));
    render();run();expect(onReady).toHaveBeenLastCalledWith('west');
    const [,fixed]=gl.render.mock.calls[0];
    expect(fixed).not.toBe(interactive);
    expect(fixed.aspect).toBe(4/3);expect(fixed.fov).toBe(photos[1].camera.verticalFov);
    expect(gl.setViewport).toHaveBeenCalledWith(left,844-top-height,width,height);
    expect(gl.setScissor).toHaveBeenCalledWith(left,844-top-height,width,height);
    gl.render.mockImplementationOnce(() => {throw new Error('test renderer interrupted');});
    expect(run).toThrow('test renderer interrupted');
    expect(gl.setScissorTest).toHaveBeenLastCalledWith(false);
    expect(gl.setViewport.mock.lastCall?.[0].toArray()).toEqual([0,0,390,844]);
    expect(gl.setScissor.mock.lastCall?.[0].toArray()).toEqual([1,2,388,840]);
    expect(interactive.position.toArray()).toEqual([13,160,-20]);
    expect(interactive.quaternion.equals(before)).toBe(true);
    expect(interactive.fov).toBe(66);
  } finally {act(() => root.unmount());geo.dispose();roots.clear();vi.unstubAllGlobals();}
});
