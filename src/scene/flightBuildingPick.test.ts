// @vitest-environment node
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { expect, it } from 'vitest';
import { flightOwnerData } from '../lib/flightIdentification';
import { pickVisibleFlightBuilding } from './flightBuildingPick';

it('resolves the nearest rendered instance with the presented camera and strips apartment details from the result', () => {
  const scene=new Scene(), project=new Group(), craft=new Group(), camera=new PerspectiveCamera(50,2,.1,100);
  scene.add(project,craft);
  const box=new BoxGeometry(), mat=new MeshBasicMaterial(), mesh=new InstancedMesh(box,mat,2);
  mesh.setMatrixAt(0,new Matrix4().makeTranslation(3,0,-12));mesh.setMatrixAt(1,new Matrix4().makeTranslation(3,0,-8));
  const items=[{plot:'1',building:'1A',id:'rear-slot'},{plot:'1',building:'1B',id:'front-slot'}];
  mesh.userData=flightOwnerData(({instanceId})=>items[instanceId ?? -1]);
  project.add(mesh);
  const roots=new Map([['project-1961',project]]);
  const rect={left:32,top:15,width:300,height:150};
  const pick=()=>pickVisibleFlightBuilding(camera,scene,roots,craft,rect,182,90);
  camera.updateMatrixWorld();expect(pick()).toBeNull();
  camera.position.x=3;camera.updateMatrixWorld();
  expect(pick()).toEqual({plot:'1',building:'1B'});
  expect(pickVisibleFlightBuilding(camera,scene,roots,craft,rect,12,90)).toBeNull();
  const obstacle=new Group(), face=new Mesh(box,mat);face.position.set(3,0,-4);obstacle.add(face);
  scene.add(obstacle);
  for (const id of ['terrain-regional','site-proposed','osm-instances','project-1960']) {
    roots.set(id,obstacle);expect(pick(),id).toBeNull();roots.delete(id);
  }
  obstacle.name='carmel-trees';expect(pick()).toBeNull();
  obstacle.visible=false;expect(pick()).toEqual({plot:'1',building:'1B'});
  craft.add(face);expect(pick()).toBeNull();
  craft.visible=false;expect(pick()).toEqual({plot:'1',building:'1B'});
  project.remove(mesh);expect(pick()).toBeNull();
  box.dispose();mat.dispose();mesh.dispose();
});
