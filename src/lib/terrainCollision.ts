import { Mesh, Object3D, Vector3 } from 'three';
import type { SceneMetadata, TerrainMode } from '../types';
import { SEA_SURFACE_Y } from './coast';

export const CAMERA_CLEARANCE_M = 2.2;
export const MAX_ALTITUDE_M = 1400;
export const ALTITUDE_STEP_M = 16;
export const ALTITUDE_SPEED_MPS = 48;
const FOOTPRINT_M = 1.6;
const MIN_PIVOT_M = 2;
type Terrain = SceneMetadata['terrain'];
type Bounds = [number, number, number, number];

// Highest point of a triangle edge inside a horizontal rectangle, including intersections.
function edgeHeight(x: number, y: number, z: number, dx: number, dy: number, dz: number,
  left: number, back: number, right: number, front: number) {
  let lo = 0, hi = 1;
  if (dx === 0) {
    if (x < left || x > right) return -Infinity;
  } else {
    const a = (left-x)/dx, b = (right-x)/dx;
    lo = Math.max(lo, Math.min(a,b)); hi = Math.min(hi, Math.max(a,b));
  }
  if (dz === 0) {
    if (z < back || z > front) return -Infinity;
  } else {
    const a = (back-z)/dz, b = (front-z)/dz;
    lo = Math.max(lo, Math.min(a,b)); hi = Math.min(hi, Math.max(a,b));
  }
  return lo <= hi ? y + dy*(dy > 0 ? hi : lo) : -Infinity;
}

/** Uniform spatial bins over the actual indexed faces, including irregular seam/shore triangles. */
class TriangleGrid {
  private readonly xyz: Float64Array;
  private readonly faces: Uint32Array;
  private readonly offsets: Uint32Array;
  private readonly entries: Uint32Array;
  private readonly nx: number;
  private readonly nz: number;
  private readonly minX: number;
  private readonly minZ: number;
  private readonly maxX: number;
  private readonly maxZ: number;

  constructor(root: Object3D, private readonly step: number) {
    const meshes: Mesh[] = [];
    root.updateWorldMatrix(true, true);
    root.traverse(o => { if (o instanceof Mesh) meshes.push(o); });
    const vertexCount = meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
    const indexCount = meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count), 0);
    if (!vertexCount || !indexCount || indexCount % 3) throw new Error(`Invalid terrain mesh: ${root.name}`);
    this.xyz = new Float64Array(vertexCount * 3);
    this.faces = new Uint32Array(indexCount);
    let left = Infinity, back = Infinity, right = -Infinity, front = -Infinity, base = 0, next = 0;
    const v = new Vector3();
    for (const mesh of meshes) {
      const positions = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
      for (let i = 0; i < positions.count; i++) {
        v.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).toArray(this.xyz, 3*(base+i));
        left = Math.min(left, v.x); back = Math.min(back, v.z);
        right = Math.max(right, v.x); front = Math.max(front, v.z);
      }
      for (let i = 0, len = index?.count ?? positions.count; i < len; i++) {
        this.faces[next++] = 3*(base + (index ? index.getX(i) : i));
      }
      base += positions.count;
    }
    this.minX = left; this.minZ = back; this.maxX = right; this.maxZ = front;
    this.nx = Math.max(1, Math.ceil((right-left)/step));
    this.nz = Math.max(1, Math.ceil((front-back)/step));
    this.offsets = new Uint32Array(this.nx*this.nz + 1);
    const putFaces = (put: (bin: number, face: number) => void) => {
      const p = this.xyz;
      for (let f = 0; f < this.faces.length; f += 3) {
        const a = this.faces[f], b = this.faces[f+1], c = this.faces[f+2];
        const x0 = this.col(Math.min(p[a],p[b],p[c])), x1 = this.col(Math.max(p[a],p[b],p[c]));
        const z0 = this.row(Math.min(p[a+2],p[b+2],p[c+2])), z1 = this.row(Math.max(p[a+2],p[b+2],p[c+2]));
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) put(j*this.nx+i, f);
      }
    };
    putFaces(bin => this.offsets[bin+1]++);
    for (let i = 1; i < this.offsets.length; i++) this.offsets[i] += this.offsets[i-1];
    this.entries = new Uint32Array(this.offsets[this.offsets.length-1]);
    const cursor = this.offsets.slice(0, -1);
    putFaces((bin, face) => { this.entries[cursor[bin]++] = face; });
  }

  private col(x: number) { return Math.min(this.nx-1, Math.max(0, Math.floor((x-this.minX)/this.step))); }
  private row(z: number) { return Math.min(this.nz-1, Math.max(0, Math.floor((z-this.minZ)/this.step))); }

  maxHeight(left: number, back: number, right: number, front: number) {
    if (left > this.maxX || right < this.minX || back > this.maxZ || front < this.minZ) return -Infinity;
    const p = this.xyz, point = left === right && back === front;
    const x0 = this.col(left), x1 = this.col(right), z1 = this.row(front);
    let best = -Infinity;
    for (let j = this.row(back); j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const cell = j*this.nx + i;
      for (let k = this.offsets[cell]; k < this.offsets[cell+1]; k++) {
        const f = this.entries[k], a = this.faces[f], b = this.faces[f+1], c = this.faces[f+2];
        const x = p[a], y = p[a+1], z = p[a+2];
        if (Math.max(y, p[b+1], p[c+1]) <= best) continue;
        const ux = p[b]-x, uy = p[b+1]-y, uz = p[b+2]-z;
        const vx = p[c]-x, vy = p[c+1]-y, vz = p[c+2]-z;
        const det = ux*vz-uz*vx;
        if (det === 0) continue;
        // A plane's highest point in the clipped polygon is either its uphill
        // rectangle corner or on a clipped triangle edge. This also catches
        // peaks *between* the centre and the four footprint samples.
        const qx = (point || (uy*vz-vy*uz)/det <= 0 ? left : right) - x;
        const qz = (point || (ux*vy-vx*uy)/det <= 0 ? back : front) - z;
        const u = (qx*vz-qz*vx)/det, v = (ux*qz-uz*qx)/det;
        if (u >= -1e-10 && v >= -1e-10 && u+v <= 1+1e-10) {
          best = Math.max(best, y+u*uy+v*vy);
        } else if (!point) {
          best = Math.max(best,
            edgeHeight(x,y,z, ux,uy,uz, left,back,right,front),
            edgeHeight(x,y,z, vx,vy,vz, left,back,right,front),
            edgeHeight(p[b],p[b+1],p[b+2], vx-ux,vy-uy,vz-uz, left,back,right,front));
        }
      }
    }
    return best;
  }
}

const cache = new WeakMap<Object3D, TriangleGrid>();
function gridFor(root: Object3D | undefined, step: number) {
  if (!root) return undefined;
  let grid = cache.get(root);
  if (!grid) { grid = new TriangleGrid(root, step); cache.set(root, grid); }
  return grid;
}

// Metadata bounds are E,N. Camera and mesh queries are X,Z (north is -Z).
function intersects(b: Bounds, x0: number, z0: number, x1: number, z1: number) {
  return x0 <= b[2] && x1 >= b[0] && z0 <= -b[1] && z1 >= -b[3];
}

export class TerrainElevationIndex {
  private readonly site: TriangleGrid | undefined;
  private readonly region: TriangleGrid | undefined;
  private readonly crest: TriangleGrid | undefined;
  private readonly loadingSiteY: number;
  readonly ready: boolean;

  constructor(private readonly terrain: Terrain, mode: TerrainMode, roots: ReadonlyMap<string, Object3D>) {
    this.site = gridFor(roots.get(`site-${mode}`), terrain.site_grid_step_m);
    this.region = gridFor(roots.get('terrain-regional'), terrain.regional_grid_step_m);
    this.crest = gridFor(roots.get('terrain-carmel-crest'), terrain.carmel_crest.grid_step_m);
    // Preset/site transitions must not block on a distant optional GLB.
    this.ready = !!this.site && !!this.region;
    const stats = terrain.proposed_stats;
    this.loadingSiteY = Math.ceil(Math.max(stats.site_z_existing_range[1], stats.site_z_proposed_range[1]) + 0.005);
  }

  /** Maximum surface in an ordered world-XZ rectangle, using conservative ceilings for unloaded tiles. */
  heightIn(x0: number, z0: number, x1: number, z1: number) {
    const site = this.terrain.site_bounds_local;
    let y = SEA_SURFACE_Y;
    if (intersects(site, x0,z0,x1,z1)) {
      y = Math.max(y, this.site ? this.site.maxHeight(x0,z0,x1,z1) : this.loadingSiteY);
      if (x0 >= site[0] && x1 <= site[2] && z0 >= -site[3] && z1 <= -site[1]) return y;
    }
    if (intersects(this.terrain.regional_bounds_local, x0,z0,x1,z1)) {
      y = Math.max(y, this.region ? this.region.maxHeight(x0,z0,x1,z1) : Math.ceil(this.terrain.carmel_peak_m + 0.05));
    }
    const crest = this.terrain.carmel_crest;
    if (intersects(crest.bounds_local, x0,z0,x1,z1)) {
      y = Math.max(y, this.crest ? this.crest.maxHeight(x0,z0,x1,z1) : Math.ceil(crest.peak_m + .005));
    }
    return y;
  }

  groundY(x: number, z: number) { return this.heightIn(x,z,x,z); }

  // Skip whole clear segments. For a suspect segment, bisect near-first:
  // checking its *area* also catches a narrow ridge between point samples.
  private clearTo(eye: Vector3, dx: number, dy: number, dz: number, lo: number, hi: number): number {
    const x0 = eye.x + lo*dx, x1 = eye.x + hi*dx, z0 = eye.z + lo*dz, z1 = eye.z + hi*dz;
    const ground = this.heightIn(Math.min(x0,x1), Math.min(z0,z1), Math.max(x0,x1), Math.max(z0,z1));
    if (eye.y + Math.min(lo*dy, hi*dy) >= ground) return hi;
    if (hi-lo <= 0.01) return lo;
    const mid = (lo+hi)/2, near = this.clearTo(eye, dx, dy, dz, lo, mid);
    return near < mid ? near : this.clearTo(eye, dx, dy, dz, mid, hi);
  }

  /** Display-only test for a Nearby badge. Use the same triangle bins as the camera guard. */
  hidesNearbyLabel(eye: Vector3, anchor: Vector3) {
    const dx = anchor.x-eye.x, dy = anchor.y-eye.y, dz = anchor.z-eye.z;
    const length = Math.hypot(dx,dy,dz);
    if (length === 0) return false;
    const ux = dx/length, uy = dy/length, uz = dz/length;
    for (let lo=0; lo<length; lo+=24) {
      const hi = Math.min(lo+24,length);
      if (this.clearTo(eye,ux,uy,uz,lo,hi) < hi) return true;
    }
    return false;
  }

  fitPivot(eye: Vector3, pivot: Vector3, recoverTo: number) {
    const dx = pivot.x-eye.x, dy = pivot.y-eye.y, dz = pivot.z-eye.z;
    const range = Math.hypot(dx,dy,dz);
    if (!range || (range >= Math.max(MIN_PIVOT_M, recoverTo) && pivot.y >= this.groundY(pivot.x,pivot.z)-1)) return;
    const end = Math.max(MIN_PIVOT_M, range, recoverTo);
    // The local clearance footprint protects the first two metres in any gaze direction.
    let safe = MIN_PIVOT_M;
    while (safe < end) {
      const next = Math.min(end, safe + 24);
      safe = this.clearTo(eye, dx/range, dy/range, dz/range, safe, next);
      if (safe < next) break;
    }
    const t = safe/range;
    pivot.set(eye.x + t*dx, eye.y + t*dy, eye.z + t*dz);
  }

  cameraFloor(eye: Vector3, pivot: Vector3, radius = FOOTPRINT_M) {
    let dx = pivot.x-eye.x, dz = pivot.z-eye.z;
    const reach = MIN_PIVOT_M / (Math.hypot(dx,dz) || 1);
    dx *= reach; dz *= reach;
    const r = Math.max(FOOTPRINT_M, radius);
    return this.heightIn(eye.x+Math.min(0,dx)-r, eye.z+Math.min(0,dz)-r,
      eye.x+Math.max(0,dx)+r, eye.z+Math.max(0,dz)+r) + Math.max(CAMERA_CLEARANCE_M, r);
  }
}

/** Translate both ends of the gaze; terrain may change the orbit radius but never its direction. */
export function constrainFreeCamera(index: TerrainElevationIndex, eye: Vector3, pivot: Vector3,
  delta = 0, section = false, radius = FOOTPRINT_M, recoverTo = 0) {
  const floor = index.cameraFloor(eye, pivot, radius);
  const nextEyeY = Math.min(MAX_ALTITUDE_M, Math.max(floor, eye.y + delta));
  const eyeDy = nextEyeY - eye.y;
  eye.y = nextEyeY;
  pivot.y += eyeDy;
  if (!section) index.fitPivot(eye, pivot, recoverTo);
  return eyeDy;
}
