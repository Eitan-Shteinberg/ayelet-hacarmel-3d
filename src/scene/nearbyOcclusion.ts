import { BackSide, Box3, DoubleSide, InstancedMesh, Matrix4, Mesh, Ray, Vector3,
  type BufferGeometry, type Material, type Object3D } from 'three';

// Bound work on the *displayed anchors*, not the whole directory or the pointer.
// Boxes are only a broad phase; only an actual opaque triangle hides a badge.
const FACES_PER_BLOCK = 96, INSTANCE_CELL = 64, DETAIL_BUDGET = 16000;
type Block = { bounds: Box3; start: number; end: number };
const blocksCache = new WeakMap<BufferGeometry,Block[]>();
const temp = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), matrix = new Matrix4();
const box = new Box3();
const opaque = (m?: Material) => !!m && m.visible && m.colorWrite && !m.transparent && m.opacity>=1 &&
  !m.alphaTest && !m.alphaHash && !('transmission' in m && Number(m.transmission)>0);

function triangleBlocks(geo: BufferGeometry) {
  let blocks = blocksCache.get(geo);
  if (blocks) return blocks;
  const pos = geo.getAttribute('position'), index = geo.index, count = index?.count ?? pos.count;
  blocks = [];
  if (!geo.boundingBox) geo.computeBoundingBox();
  for (let start=0; start<count; start+=3*FACES_PER_BLOCK) {
    const end = Math.min(count,start+3*FACES_PER_BLOCK);
    const bounds = count<=3*FACES_PER_BLOCK ? geo.boundingBox! : new Box3();
    if (bounds !== geo.boundingBox) for (let i=start; i<end; i++) {
      bounds.expandByPoint(temp.fromBufferAttribute(pos,index ? index.getX(i) : i));
    }
    blocks.push({bounds,start,end});
  }
  blocksCache.set(geo,blocks);
  return blocks;
}

class Segment {
  ray = new Ray();
  end = new Vector3();
  lengthSq = 0;
  set(from: Vector3,to: Vector3, inverse?: Matrix4) {
    this.ray.origin.copy(from); this.end.copy(to);
    if (inverse) { this.ray.origin.applyMatrix4(inverse); this.end.applyMatrix4(inverse); }
    this.ray.direction.subVectors(this.end,this.ray.origin);
    this.lengthSq = this.ray.direction.lengthSq();
    this.ray.direction.normalize();
  }
  reaches(bounds: Box3) {
    return bounds.containsPoint(this.ray.origin) || (!!this.ray.intersectBox(bounds,temp) &&
      temp.distanceToSquared(this.ray.origin)<=this.lengthSq);
  }
}

type Instances = {bounds: Box3; ids: number[]};
function batches(mesh: InstancedMesh) {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const cells = new Map<string,Instances>();
  for (let i=0; i<mesh.count; i++) {
    mesh.getMatrixAt(i,matrix);
    const key = `${Math.floor(matrix.elements[12]/INSTANCE_CELL)},${Math.floor(matrix.elements[14]/INSTANCE_CELL)}`;
    let cell = cells.get(key);
    if (!cell) { cell={bounds:new Box3(),ids:[]}; cells.set(key,cell); }
    cell.bounds.union(box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix)); cell.ids.push(i);
  }
  return [...cells.values()];
}

export class NearbyLabelDepth {
  private meshes: { mesh: Mesh; inverse: Matrix4; bounds: Box3; instances?: Instances[] }[] | null = null;
  private local = new Segment();
  private instance = new Segment();
  private world = new Segment();
  private work = 0;
  private end = new Vector3();

  constructor(private roots: ReadonlyMap<string,Object3D>) {}

  private prepare() {
    const entries: NonNullable<typeof this.meshes> = [];
    for (const root of this.roots.values()) {
      root.updateWorldMatrix(true,true);
      root.traverseVisible(obj => {
        if (!(obj instanceof Mesh) || obj.userData.sightlineOccluder === false) return;
        const material: Material | Material[] = obj.material;
        if (!(Array.isArray(material) ? material.some(opaque) : opaque(material))) return;
        if (!obj.geometry.getAttribute('position')) return;
        const instances = obj instanceof InstancedMesh ? batches(obj) : undefined;
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        const bounds = instances ? instances.reduce((b,r) => b.union(r.bounds),new Box3()) : obj.geometry.boundingBox!.clone();
        entries.push({mesh:obj,inverse:obj.matrixWorld.clone().invert(),bounds:bounds.applyMatrix4(obj.matrixWorld),instances});
      });
    }
    this.meshes = entries;
    return entries;
  }

  private intersects(mesh: Mesh, seg: Segment) {
    const g = mesh.geometry;
    if (!seg.reaches(g.boundingBox!)) return false;
    const pos = g.getAttribute('position'), index = g.index;
    const materials: Material | Material[] = mesh.material;
    if (!Array.isArray(materials) && !opaque(materials)) return false;
    for (const block of triangleBlocks(g)) {
      if (!seg.reaches(block.bounds)) continue;
      const end = Math.min(block.end,g.drawRange.start+g.drawRange.count);
      for (let i=Math.max(block.start,g.drawRange.start); i+2<end; i+=3) {
        if (--this.work < 0) return true; // Unverified this pass: withhold the badge.
        let material: Material;
        if (Array.isArray(materials)) {
          const group = g.groups.find(r => i>=r.start && i<r.start+r.count);
          if (!group || !opaque(materials[group.materialIndex ?? 0])) continue;
          material=materials[group.materialIndex ?? 0];
        } else material=materials;
        a.fromBufferAttribute(pos,index ? index.getX(i) : i);
        b.fromBufferAttribute(pos,index ? index.getX(i+1) : i+1);
        c.fromBufferAttribute(pos,index ? index.getX(i+2) : i+2);
        const hit = material.side===BackSide ? seg.ray.intersectTriangle(c,b,a,true,temp)
          : seg.ray.intersectTriangle(a,b,c,material.side!==DoubleSide,temp);
        if (hit && temp.distanceToSquared(seg.ray.origin)<seg.lengthSq) return true;
      }
    }
    return false;
  }

  /** Private to label painting: no hit position, object identity, input rays, or scene mutation. */
  hidesLabel(eye: Vector3, label: Vector3) {
    const entries = this.meshes ?? this.prepare();
    const length = eye.distanceTo(label);
    if (length<.25) return true;
    this.end.copy(label).lerp(eye,.2/length);
    this.world.set(eye,this.end);
    this.work = DETAIL_BUDGET;
    for (const {mesh,bounds,inverse,instances} of entries) {
      if (!mesh.visible || !this.world.reaches(bounds)) continue;
      let parent = mesh.parent;
      while (parent?.visible) parent=parent.parent;
      if (parent) continue;
      this.local.set(eye,this.end,inverse);
      if (instances && mesh instanceof InstancedMesh) {
        for (const block of instances) {
          if (!this.local.reaches(block.bounds)) continue;
          for (const i of block.ids) {
            if (--this.work < 0) return true;
            mesh.getMatrixAt(i,matrix);
            this.instance.set(this.local.ray.origin,this.local.end,matrix.invert());
            if (this.intersects(mesh,this.instance)) return true;
          }
        }
      } else if (this.intersects(mesh,this.local)) return true;
    }
    return false;
  }
}

type Sample = {eye: Vector3; anchor: Vector3; hidden: boolean; at: number};
/** Stale or untested anchors stay hidden until a bounded layout tick certifies them. */
export class NearbyDepthBudget {
  private samples = new Map<string,Sample>();
  private remaining = 0;
  private now = 0;
  private availableMs = 0;
  constructor(private depth: Pick<NearbyLabelDepth,'hidesLabel'>) {}
  begin(mobile: boolean, now: number) {
    this.remaining=mobile ? 2 : 3; this.availableMs=mobile ? 3 : 6; this.now=now;
  }
  clear(id: string, eye: Vector3, anchor: Vector3, mayTest: boolean) {
    const sample = this.samples.get(id);
    // At walking height, even small translations past a wall should prompt a new sample.
    const tolerance = Math.min(7,Math.max(.7,eye.distanceTo(anchor)*.008));
    if (sample) {
      const move = sample.eye.distanceToSquared(eye), drift = sample.anchor.distanceToSquared(anchor);
      if ((move<1e-8 && drift<1e-8) || (this.now-sample.at<.35 && move<=tolerance*tolerance && drift<=.75*.75))
        return !sample.hidden;
    }
    if (!mayTest || this.remaining===0 || this.availableMs<=0) return false;
    this.remaining--;
    const start = performance.now();
    const hidden = this.depth.hidesLabel(eye,anchor);
    this.availableMs-=performance.now()-start;
    this.samples.set(id,{eye:eye.clone(),anchor:anchor.clone(),hidden,at:this.now});
    return !hidden;
  }
}
