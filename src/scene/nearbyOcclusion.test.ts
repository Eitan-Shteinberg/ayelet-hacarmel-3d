import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, PlaneGeometry, Vector3, type Object3D } from 'three';
import { expect, it, vi } from 'vitest';
import { NearbyDepthBudget, NearbyLabelDepth } from './nearbyOcclusion';

const v = (x: number,y: number,z: number) => new Vector3(x,y,z);
const depth = (root: Object3D) => new NearbyLabelDepth(new Map([['mounted',root]]));

it('culls a label behind the actual terrain ridge but not beyond a false bounding-box hit or past the label', () => {
  const geometry = new PlaneGeometry(30,40,8,12).rotateX(-Math.PI/2).translate(0,0,-20);
  const pos = geometry.getAttribute('position');
  for (let i=0; i<pos.count; i++) if (Math.abs(pos.getZ(i)+20)<1) pos.setY(i,6);
  const tester = depth(new Mesh(geometry,new MeshBasicMaterial()));
  expect(tester.hidesLabel(v(0,3,-2),v(0,3,-38))).toBe(true);
  expect(tester.hidesLabel(v(0,3,-2),v(0,3,-9))).toBe(false);
  expect(tester.hidesLabel(v(0,8,-2),v(0,8,-38))).toBe(false);
  const triangle = new BufferGeometry();
  triangle.setAttribute('position',new Float32BufferAttribute([-1,-1,-5,1,-1,-5,-1,1,-5],3));
  const open = depth(new Mesh(triangle,new MeshBasicMaterial()));
  expect(open.hidesLabel(v(.8,.8,0),v(.8,.8,-10))).toBe(false);
  expect(open.hidesLabel(v(-.3,-.4,0),v(-.3,-.4,-10))).toBe(true);
  expect(open.hidesLabel(v(-.3,-.4,-10),v(-.3,-.4,0))).toBe(false);
});

it('checks transformed instances and opaque material groups, not hidden layers or transparent glazing', () => {
  const root = new Group(); root.position.set(4,0,-8);
  const box = new BoxGeometry(2,7,2), pane = new MeshBasicMaterial({transparent:true,opacity:.35});
  const inst = new InstancedMesh(box,new MeshBasicMaterial(),2);
  inst.setMatrixAt(0,new Matrix4().makeTranslation(3,3,0));
  inst.setMatrixAt(1,new Matrix4().makeTranslation(-3,3,0));
  root.add(inst,new Mesh(box,pane));
  const tester = depth(root), hidden = (x: number) => tester.hidesLabel(v(x,2,0),v(x,2,-20));
  expect(hidden(7)).toBe(true); expect(hidden(1)).toBe(true); expect(hidden(4)).toBe(false);
  root.visible=false; expect(hidden(7)).toBe(false);
  const mixed = new BufferGeometry();
  mixed.setAttribute('position',new Float32BufferAttribute([-1,-1,-4,1,-1,-4,0,1,-4, 3,-1,-4,5,-1,-4,4,1,-4],3));
  mixed.addGroup(0,3,0); mixed.addGroup(3,3,1);
  const groups = depth(new Mesh(mixed,[pane,new MeshBasicMaterial()]));
  expect(groups.hidesLabel(v(0,0,0),v(0,0,-9))).toBe(false);
  expect(groups.hidesLabel(v(4,0,0),v(4,0,-9))).toBe(true);
});

it('bounds fresh checks per tick, never paints an unchecked label, and invalidates moved samples', () => {
  const hidesLabel = vi.fn(() => false), budget = new NearbyDepthBudget({hidesLabel});
  const eye = v(0,2,0), anchor = v(0,4,-35);
  budget.begin(true,0);
  expect(['a','b','c','d'].map(id=>budget.clear(id,eye,anchor,true))).toEqual([true,true,false,false]);
  expect(budget.clear('a',eye,anchor,false)).toBe(true);
  expect(budget.clear('a',v(3,2,0),anchor,false)).toBe(false);
  expect(hidesLabel).toHaveBeenCalledTimes(2);
  // Even a small translation must not keep an old positive result indefinitely after stopping.
  budget.begin(false,.5); hidesLabel.mockReturnValue(true);
  expect(['a','c','d','e'].map(id=>budget.clear(id,v(.4,2,0),anchor,true))).toEqual([false,false,false,false]);
  expect(hidesLabel).toHaveBeenCalledTimes(5);
});

it('defers a second mobile check after an expensive first lookup', () => {
  let now=0;
  const timer = vi.spyOn(performance,'now').mockImplementation(()=>now);
  try {
    const budget = new NearbyDepthBudget({hidesLabel:()=>{now+=5; return false;}});
    const eye=v(0,0,0), anchor=v(0,0,-20);
    budget.begin(true,0);
    expect(budget.clear('first',eye,anchor,true)).toBe(true);
    expect(budget.clear('second',eye,anchor,true)).toBe(false);
    budget.begin(true,.15); expect(budget.clear('second',eye,anchor,true)).toBe(true);
  } finally { timer.mockRestore(); }
});
