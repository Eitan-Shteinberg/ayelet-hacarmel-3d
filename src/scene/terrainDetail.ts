import { Box3, Matrix4, Mesh, Ray, Vector3, type BufferGeometry, type Object3D } from 'three';
import { detailWindow, type BoundsEN } from '../lib/geo';
import { SEA_SURFACE_Y } from '../lib/coast';
import type { FlightFix } from '../store/flightGuide';

const REACH = 800, BLOCK = 96 * 3;
const blocks = new WeakMap<BufferGeometry, Box3[]>();
const p = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();

// Keep only bounds around runs of source indices, never another copy of the ground mesh.
function faceBounds(g: BufferGeometry) {
  let boxes = blocks.get(g);
  if (!boxes) {
    const pos = g.attributes.position, ix = g.index, count = ix?.count ?? pos.count;
    boxes = [];
    for (let i=0; i<count; i+=BLOCK) {
      const box = new Box3(), end = Math.min(count, i+BLOCK);
      for (let j=i; j<end; j++) box.expandByPoint(p.fromBufferAttribute(pos, ix ? ix.getX(j) : j));
      boxes.push(box);
    }
    blocks.set(g,boxes);
  }
  return boxes;
}

/** Display only: nearest face of the actually mounted scenario, not the flight target or an ASL plane. */
export class TerrainDetailRay {
  private meshes: Mesh[] = [];
  private local = new Ray();
  private inverse = new Matrix4();
  private end = new Vector3();
  private world = new Ray();
  constructor(roots: readonly Object3D[], private site: BoundsEN, private region: BoundsEN) {
    for (const root of roots) {
      root.updateWorldMatrix(true,true);
      root.traverseVisible(o=>{ if (o instanceof Mesh && o.geometry.attributes.position) this.meshes.push(o); });
    }
  }
  tile({eye,target}: Pick<FlightFix,'eye'|'target'>) {
    const ray=this.world;
    ray.origin.fromArray(eye);
    ray.direction.fromArray(target).sub(ray.origin);
    if (!(ray.direction.lengthSq()>0)) return null;
    ray.direction.normalize();
    ray.at(REACH,this.end);
    if(Math.max(eye[0],this.end.x)<this.region[0] || Math.min(eye[0],this.end.x)>this.region[2] ||
      Math.max(eye[2],this.end.z)<-this.region[3] || Math.min(eye[2],this.end.z)>-this.region[1]) return null;
    let best=REACH;
    let found=false;
    for (const mesh of this.meshes) {
      const g=mesh.geometry, pos=g.attributes.position, ix=g.index;
      this.inverse.copy(mesh.matrixWorld).invert();
      this.local.copy(ray).applyMatrix4(this.inverse);
      const localReach=ray.at(best,this.end).applyMatrix4(this.inverse).distanceToSquared(this.local.origin);
      const reaches=(box:Box3)=>box.containsPoint(this.local.origin) ||
        (!!this.local.intersectBox(box,p) && p.distanceToSquared(this.local.origin)<=localReach);
      if (!g.boundingBox) g.computeBoundingBox();
      if (!reaches(g.boundingBox!)) continue;
      const boxes=faceBounds(g), count=Math.min(ix?.count ?? pos.count,g.drawRange.start+g.drawRange.count);
      for(let k=0;k<boxes.length;k++) {
        if(!reaches(boxes[k])) continue;
        const stop=Math.min((k+1)*BLOCK,count);
        for(let i=Math.max(g.drawRange.start,k*BLOCK);i+2<stop;i+=3) {
          a.fromBufferAttribute(pos,ix ? ix.getX(i) : i);
          b.fromBufferAttribute(pos,ix ? ix.getX(i+1) : i+1);
          c.fromBufferAttribute(pos,ix ? ix.getX(i+2) : i+2);
          if(!this.local.intersectTriangle(a,b,c,false,p)) continue;
          const d=p.applyMatrix4(mesh.matrixWorld).distanceTo(ray.origin);
          if(d<=best){found=true;best=d;}
        }
      }
    }
    if(!found) return null;
    ray.at(best,p);
    // The rendered water hides the marine shelf. No imagery request for a seabed hit.
    return p.y<=SEA_SURFACE_Y ? null : detailWindow(p.x,-p.z,best,this.site,this.region);
  }
}

/** Seek a settled gaze *before* doing a face query, including when a moving drone stays in one tile. */
export class SettledGaze {
  private lastEye = new Vector3();
  private lastDir = new Vector3();
  private tracedEye = new Vector3();
  private tracedDir = new Vector3();
  private previous = -Infinity;
  private since = -Infinity;
  private traced = -Infinity;
  private cached: BoundsEN | null = null;
  sample(now: number, fix: FlightFix | null, project: (fix:FlightFix)=>BoundsEN|null) {
    if (!fix) { this.previous=-Infinity; return null; }
    a.fromArray(fix.eye);
    b.fromArray(fix.target).sub(a).normalize();
    const dt=Math.max(.2,Math.min(.5,now-this.previous));
    const unsteady=!Number.isFinite(this.previous) || now<this.previous ||
      a.distanceToSquared(this.lastEye)>(8*dt+.15)**2 || b.dot(this.lastDir)<Math.cos(.13*dt+.005);
    this.previous=now;this.lastEye.copy(a);this.lastDir.copy(b);
    if(unsteady) {this.since=now;this.traced=-Infinity;return null;}
    if(now-this.since<.8) return null;
    // Slow approaches can cross multiple 6 m resample points in *one* 480 m window.
    // Keep an identical in-flight request alive; only the projected tile key can replace it.
    if(!Number.isFinite(this.traced) || (now-this.traced>=1 &&
      (a.distanceToSquared(this.tracedEye)>36 || b.dot(this.tracedDir)<.9994))) {
      this.traced=now;this.tracedEye.copy(a);this.tracedDir.copy(b);this.cached=project(fix);
    }
    return this.cached;
  }
}
