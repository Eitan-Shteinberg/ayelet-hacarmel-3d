import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type EN = [number, number];
type Edge = [EN, EN]; // south and north ends of one cross-section, local ITM
export type Lamp = [number, number, number, number]; // x, proposed ground y, z, yaw toward curb
export interface StoneWalk {
  cell: '412';
  streets: ['501', '502'];
  edges: [Edge, Edge];
  panels: [number, number, number, number][]; // end fraction, top start, top end, buried toe
}
export interface Infrastructure {
  lamps: Record<'501' | '502', Lamp[]>;
  walk: StoneWalk;
}

export function lampGeometries() {
  const plinth = new THREE.CylinderGeometry(.13, .17, .78, 8).translate(0, -.10, 0);
  const pole = new THREE.CylinderGeometry(.052, .094, 5.85, 8).translate(0, 3.11, 0);
  const direction = new THREE.Vector3(.55, .19, 0);
  const arm = new THREE.CylinderGeometry(.041, .055, direction.length(), 8);
  arm.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  arm.translate(.275, 6.09, 0);
  const hood = new THREE.BoxGeometry(.52, .095, .25).translate(.64, 6.19, 0);
  const parts = [plinth, pole, arm, hood];
  const graphite = mergeGeometries(parts);
  parts.forEach(p => p.dispose());
  const diffuser = new THREE.BoxGeometry(.47, .04, .215).translate(.65, 6.126, 0);
  return [graphite, diffuser] as const;
}

export function duskEmission(altitudeDeg: number) {
  return .72 * (1 - THREE.MathUtils.smoothstep(altitudeDeg, -4, 5));
}

export function stoneWalkGeometry(walk: StoneWalk) {
  const pos: number[] = [], colors: number[] = [], indices: number[] = [];
  const stone = new THREE.Color('#d6c6ab'), face = new THREE.Color('#b6a48c');
  const metal = new THREE.Color('#595a55');
  const v = (p: THREE.Vector3, c: THREE.Color, tone = 1) => {
    pos.push(p.x, p.y, p.z);
    colors.push(c.r*tone, c.g*tone, c.b*tone);
    return pos.length/3 - 1;
  };
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3,
    tint: THREE.Color, tone = 1) => {
    const i = v(a, tint, tone);
    v(b, tint, tone); v(c, tint, tone); v(d, tint, tone);
    indices.push(i, i+1, i+2, i, i+2, i+3);
  };
  function point(t: number, across: number, y: number) {
    const [west, east] = walk.edges;
    const at = (axis: 0 | 1) => THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(west[0][axis], west[1][axis], across),
      THREE.MathUtils.lerp(east[0][axis], east[1][axis], across), t);
    return new THREE.Vector3(at(0), y, -at(1));
  }
  function rail(a: THREE.Vector3, b: THREE.Vector3, radius: number) {
    const axis = b.clone().sub(a).normalize();
    const side = axis.clone().cross(new THREE.Vector3(0, 0, 1)).normalize().multiplyScalar(radius);
    const up = axis.clone().cross(side);
    const start = pos.length/3;
    for (const p of [a, b]) {
      for (let k = 0; k < 6; k++) {
        const rad = k*Math.PI/3;
        v(p.clone().addScaledVector(side, Math.cos(rad)).addScaledVector(up, Math.sin(rad)), metal);
      }
    }
    for (let k = 0; k < 6; k++) {
      const i = start+k, j = start+(k+1)%6;
      indices.push(i, j, j+6, i, j+6, i+6);
    }
  }

  let a = 0;
  walk.panels.forEach(([b, start, end, toe], i) => {
    const sw = point(a, 0, start), se = point(b, 0, end);
    const nw = point(a, 1, start), ne = point(b, 1, end);
    const s0 = point(a, 0, toe), s1 = point(b, 0, toe);
    const n0 = point(a, 1, toe), n1 = point(b, 1, toe);
    quad(sw, se, ne, nw, stone, .96 + .04*((7*i)%11)/10);
    quad(s0, s1, se, sw, face);
    quad(n1, n0, nw, ne, face);
    // Expose only the vertical riser between neighboring stones, not two
    // coincident internal faces. The outer skirts follow the sampled hillside.
    const prev = i === 0 ? toe : walk.panels[i-1][2];
    if (start > prev) quad(point(a, 1, prev), point(a, 0, prev), sw, nw, face);
    if (start < prev) quad(sw, nw, point(a, 1, prev), point(a, 0, prev), face);
    if (i === walk.panels.length-1) quad(s1, n1, ne, se, face);
    a = b;
  });

  // Keep the rails and their supports inside the audited walk strip. Batch
  // them with the stone; neither stairs nor lamps allocate per-item lights.
  for (const side of [.07, .93]) {
    const inset = .002; // ~7 cm on the 412 link; even the post radius stays inside.
    let prev = point(inset, side, walk.panels[0][1] + .94);
    let lastPost = prev;
    rail(point(inset, side, walk.panels[0][1] - .015), prev, .035);
    walk.panels.forEach(([t, , end], i) => {
      const y = Math.max(end, walk.panels[i+1]?.[1] ?? end);
      const top = point(Math.min(1-inset, t), side, y+.94);
      rail(prev, top, .039);
      if (top.distanceTo(lastPost) >= 1.65 || i === walk.panels.length-1) {
        rail(new THREE.Vector3(top.x, end-.03, top.z), top, .035);
        lastPost = top;
      }
      prev = top;
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
