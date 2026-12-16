import { Box3, InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { requiredOccluders } from '../lib/coast';
import { DEFAULT_LAYERS } from '../lib/geo';
import { TerrainElevationIndex } from '../lib/terrainCollision';
import type { SceneMetadata, TerrainMode, TreeTuple } from '../types';

type Terrain = SceneMetadata['terrain'];
type Bounds = Terrain['regional_bounds_local'];
export type FlightContact = 'blocked' | 'limited' | null;
export const ROTOR_CLEARANCE = .80; // Encloses a tilted rotor tip in every heading.
export const FLIGHT_CEILING_ASL_M = 750; // A virtual chart limit, not a real-world flight rule.
const CELL = 14;

// Slab clipping in the box's own yaw frame, including a stationary/parallel segment.
class Solid {
  constructor(readonly x: number, readonly y: number, readonly z: number,
    readonly rx: number, readonly ry: number, readonly rz: number, readonly c: number, readonly s: number) {}

  hits(a: Vector3, b: Vector3, r: number) {
    let lo = 0, hi = 1;
    const clip = (p: number, d: number, half: number) => {
      if (Math.abs(d) < 1e-12) return Math.abs(p) <= half;
      const u = (-half-p)/d, v = (half-p)/d;
      lo = Math.max(lo, Math.min(u,v)); hi = Math.min(hi, Math.max(u,v));
      return lo <= hi;
    };
    const x = a.x-this.x, z = a.z-this.z, dx = b.x-a.x, dz = b.z-a.z;
    return clip(a.y-this.y,b.y-a.y,this.ry+r) &&
      clip(x*this.c+z*this.s,dx*this.c+dz*this.s,this.rx+r) &&
      clip(z*this.c-x*this.s,dz*this.c-dx*this.s,this.rz+r);
  }
}

/** Per-instance oriented solid envelopes, not one bounding box around an entire housing estate.
 * The merged static GLBs (including the city facades/roofs) use per-face boxes. They seal
 * surfaces conservatively, not interiors; launch always comes from unobstructed sky. */
export class DroneSolids {
  private readonly cells = new Map<number, Solid[]>();
  private count = 0;
  get size() { return this.count; }
  // Shipped metre coordinates fit in signed 12-bit horizontal / 9-bit vertical cell indices.
  private key(x: number, y: number, z: number) { return (x*4096 + z)*512+y; }
  private insert(box: Solid) {
    const {x,y,z,rx,ry,rz,c,s} = box;
    const w = Math.abs(c)*rx + Math.abs(s)*rz, d = Math.abs(s)*rx + Math.abs(c)*rz;
    for (let i=Math.floor((x-w)/CELL); i<=Math.floor((x+w)/CELL); i++)
      for (let j=Math.floor((y-ry)/CELL); j<=Math.floor((y+ry)/CELL); j++)
        for (let k=Math.floor((z-d)/CELL); k<=Math.floor((z+d)/CELL); k++) {
          const key = this.key(i,j,k), bucket = this.cells.get(key);
          if (bucket) bucket.push(box); else this.cells.set(key,[box]);
        }
    this.count++;
  }

  addRoot(root: Object3D) {
    const instance = new Matrix4(), world = new Matrix4(), bb = new Box3();
    const center = new Vector3(), half = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();
    const addBox = (bounds: Box3, matrix?: Matrix4) => {
      bounds.getCenter(center); bounds.getSize(half).multiplyScalar(.5);
      if (!matrix) { this.insert(new Solid(center.x,center.y,center.z,half.x,half.y,half.z,1,0)); return; }
      const m = matrix.elements, sx = Math.hypot(m[0],m[2]);
      if (!sx || Math.abs(m[1])+Math.abs(m[4])+Math.abs(m[6])+Math.abs(m[9]) > 1e-7 ||
          Math.abs(m[0]*m[8] + m[2]*m[10]) > 1e-6) {
        addBox(bb.copy(bounds).applyMatrix4(matrix)); return;
      }
      center.applyMatrix4(matrix);
      this.insert(new Solid(center.x,center.y,center.z,half.x*sx,half.y*Math.abs(m[5]),
        half.z*Math.hypot(m[8],m[10]),m[0]/sx,m[2]/sx));
    };
    root.updateWorldMatrix(true,true);
    root.traverseVisible(obj => {
      if (!(obj instanceof Mesh)) return;
      const g = obj.geometry, pos = g.getAttribute('position');
      if (!pos?.count) return;
      if (obj instanceof InstancedMesh || g.type === 'BoxGeometry' || g.type === 'ExtrudeGeometry') {
        if (!g.boundingBox) g.computeBoundingBox();
        if (obj instanceof InstancedMesh) {
          for (let i=0; i<obj.count; i++) {
            obj.getMatrixAt(i,instance);
            addBox(g.boundingBox!,world.multiplyMatrices(obj.matrixWorld,instance));
          }
        } else addBox(g.boundingBox!,obj.matrixWorld);
      } else {
        const index = g.index, end = Math.min(index?.count ?? pos.count,g.drawRange.start+g.drawRange.count);
        const vertex = (v: Vector3, i: number) => v.fromBufferAttribute(pos,index ? index.getX(i) : i).applyMatrix4(obj.matrixWorld);
        for (let i=g.drawRange.start; i+2<end; i+=3) {
          vertex(a,i); vertex(b,i+1); vertex(c,i+2);
          bb.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
          addBox(bb);
        }
      }
    });
  }

  addTrees(trees: TreeTuple[], mode: TerrainMode) {
    for (const [x,y,z,r,h,,source,existingY] of trees) {
      if (mode === 'existing' && (source ?? 0)<2) continue;
      const base = mode === 'existing' ? existingY ?? y : y;
      // Plant meshes normalize their horizontal radius; root/toe vertices can be below grade.
      this.insert(new Solid(x,base+.46*h,z,r,.54*h,r,1,0));
    }
  }

  intersects(a: Vector3, b: Vector3, r: number) {
    // A box expanded in *local* axes may extend sqrt(2)*r outside its world-XZ bounds.
    const pad = Math.SQRT2*r;
    const x1 = Math.floor((Math.max(a.x,b.x)+pad)/CELL), y1 = Math.floor((Math.max(a.y,b.y)+r)/CELL);
    const z1 = Math.floor((Math.max(a.z,b.z)+pad)/CELL);
    for (let x=Math.floor((Math.min(a.x,b.x)-pad)/CELL); x<=x1; x++)
      for (let z=Math.floor((Math.min(a.z,b.z)-pad)/CELL); z<=z1; z++)
        for (let y=Math.floor((Math.min(a.y,b.y)-r)/CELL); y<=y1; y++) {
          const cell = this.cells.get(this.key(x,y,z));
          if (cell) for (const box of cell) if (box.hits(a,b,r)) return true;
        }
    return false;
  }
}

function inChart(reg: Bounds, crest: Bounds, x0: number, z0: number, x1: number, z1: number) {
  const inside = (b: Bounds) => x0>=b[0] && x1<=b[2] && z0>=-b[3] && z1<=-b[1];
  return inside(reg) || inside(crest) || (reg[2]===crest[0] && x0>=reg[0] && x1<=crest[2] &&
    z0>=Math.max(-reg[3],-crest[3]) && z1<=Math.min(-reg[1],-crest[1]));
}

export class DroneWorld {
  constructor(private readonly meta: Terrain, readonly ground: Pick<TerrainElevationIndex,'groundY'|'heightIn'>,
    readonly solids: DroneSolids) {}

  inside(x: number, z: number, margin = ROTOR_CLEARANCE) {
    return inChart(this.meta.regional_bounds_local,this.meta.carmel_crest.bounds_local,
      x-margin,z-margin,x+margin,z+margin);
  }

  private clearsGround(x: number, y: number, z: number, bx: number, by: number, bz: number, r: number, depth: number): boolean {
    const h = this.ground.heightIn(Math.min(x,bx)-r,Math.min(z,bz)-r,Math.max(x,bx)+r,Math.max(z,bz)+r);
    if (Math.min(y,by) > h+r) return true;
    // Refine a suspect swept rectangle, but never downgrade it to point samples.
    if (!depth || Math.max(Math.abs(x-bx),Math.abs(z-bz)) < .4) return false;
    const mx = (x+bx)/2, my = (y+by)/2, mz = (z+bz)/2;
    return this.clearsGround(x,y,z,mx,my,mz,r,depth-1) && this.clearsGround(mx,my,mz,bx,by,bz,r,depth-1);
  }

  constraint(a: Vector3, b: Vector3, r = ROTOR_CLEARANCE) {
    if (!inChart(this.meta.regional_bounds_local,this.meta.carmel_crest.bounds_local,
      Math.min(a.x,b.x)-r,Math.min(a.z,b.z)-r,Math.max(a.x,b.x)+r,Math.max(a.z,b.z)+r) ||
      Math.max(a.y,b.y)+r > FLIGHT_CEILING_ASL_M) return 'boundary';
    if (!this.clearsGround(a.x,a.y,a.z,b.x,b.y,b.z,r,4)) return 'terrain';
    return this.solids.intersects(a,b,r) ? 'solid' : null;
  }

  contact(a: Vector3, b: Vector3, r = ROTOR_CLEARANCE): FlightContact {
    const hit=this.constraint(a,b,r);
    return hit==='solid' ? 'blocked' : hit ? 'limited' : null;
  }

  passage(a: Vector3, b: Vector3, radius: number) {
    const count=Math.max(1,Math.ceil(a.distanceTo(b)/32));
    const start=a.clone(), end=new Vector3();
    for (let i=1;i<=count;i++) {
      end.lerpVectors(a,b,i/count);
      const hit=this.constraint(start,end,radius);
      if (hit) return hit==='boundary' ? 'boundary' : 'obstacle';
      start.copy(end);
    }
    return null;
  }

  // A local segment padded by the longest boom contains every intermediate rotor,
  // eye and boom, including a change of heading or a look gesture during the leg.
  corridor(a: Vector3, b: Vector3, arm: number) {
    return this.passage(a,b,arm+ROTOR_CLEARANCE);
  }

  // Bound the continuously moving boom by its middle segment expanded by half
  // the greater endpoint travel. Refine near surfaces rather than sample instants.
  boomClear(a: Vector3, eye: Vector3, b: Vector3, nextEye: Vector3, depth=4): boolean {
    const pad=Math.max(a.distanceTo(b),eye.distanceTo(nextEye))*.5;
    const mid=new Vector3().lerpVectors(a,b,.5), lens=new Vector3().lerpVectors(eye,nextEye,.5);
    if (!this.contact(mid,lens,ROTOR_CLEARANCE+pad)) return true;
    return depth>0 && pad>.015 && this.boomClear(a,eye,mid,lens,depth-1) && this.boomClear(mid,lens,b,nextEye,depth-1);
  }
}

export function droneRootKeys(mode: TerrainMode) {
  const keys = [...requiredOccluders(DEFAULT_LAYERS,mode),'terrain-carmel-crest'];
  if (mode === 'proposed') keys.push('proposed-infrastructure');
  return keys;
}

export function buildDroneWorld(terrain: Terrain, roots: ReadonlyMap<string,Object3D>, mode: TerrainMode, trees: TreeTuple[] | null) {
  const required = droneRootKeys(mode);
  if (!trees || !required.every(key => roots.has(key))) return null;
  const solids = new DroneSolids();
  for (const key of required) {
    if (key.startsWith('site-') || key.startsWith('terrain-')) continue;
    const before = solids.size;
    solids.addRoot(roots.get(key)!);
    if (solids.size===before) return null;
  }
  solids.addTrees(trees,mode);
  return new DroneWorld(terrain,new TerrainElevationIndex(terrain,mode,roots),solids);
}
