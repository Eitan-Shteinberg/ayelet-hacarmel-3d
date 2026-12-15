import {Box3,InstancedMesh,Matrix4,Mesh,Raycaster,Vector3} from 'three';
import {expect,it} from 'vitest';
import {makeDroneModel} from './DroneModel';

it('builds a finite metre-scale quadcopter with four separate spinning discs, physical gear and a front gimbal',()=>{
  const model=makeDroneModel();
  try{
    const root=model.root;root.updateMatrixWorld(true);
    const props=root.getObjectByName('Four propellers') as InstancedMesh;
    expect(props.count).toBe(4);
    const mat=new Matrix4(),positions=()=>Array.from({length:4},(_,i)=>{
      props.getMatrixAt(i,mat);return new Vector3().setFromMatrixPosition(mat).toArray();
    });
    const centers=positions();expect(new Set(centers.map(([x,,z])=>`${Math.sign(x)}/${Math.sign(z)}`)).size).toBe(4);
    const start=props.instanceMatrix.array.slice();model.spin(.75);
    expect(positions()).toEqual(centers);expect(props.instanceMatrix.array).not.toEqual(start);
    const bounds=new Box3().setFromObject(root),size=bounds.getSize(new Vector3());
    expect(size.x).toBeGreaterThan(1);expect(size.x).toBeLessThan(1.3);expect(size.y).toBeLessThan(.45);
    for(const child of root.children as Mesh[]){
      const {geometry:g}=child;expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
      expect(g.getAttribute('position').array.every(Number.isFinite)).toBe(true);
    }
    expect(root.children).toHaveLength(5); // Four static materials and one instanced propeller batch.
    const ray=new Raycaster(new Vector3(0,-.089,-1),new Vector3(0,0,1));
    expect(ray.intersectObject(root,true)[0].object.name).toBe('Quadcopter lens');
    expect(bounds.min.y).toBeLessThan(-.14);
  }finally{model.dispose();}
});
