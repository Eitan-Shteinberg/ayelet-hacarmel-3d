import { Ray, Vector3 } from 'three';
import type { PlanningRecords } from './approvedNearby';

type XYZ = [number, number, number];
type Cell = PlanningRecords['statutory'][number];

export function cellGauge(outline: XYZ[], height: number | null, absoluteCap?: number) {
  const sides: number[] = [], top = outline.map(([x,y,z]) => {
    const topY = height === null ? absoluteCap : Math.min(y + height, absoluteCap ?? Infinity);
    if (topY === undefined || !Number.isFinite(topY) || topY < y) throw new Error('Invalid plan height datum');
    return [x, topY, z];
  });
  // Lift the rim off terrain to prevent z-fighting, not the published ASL cap.
  const base = outline.map(([x,y,z],i) => [x, Math.min(y + .4, top[i][1]), z]);
  base.forEach((a,i) => {
    const j = (i + 1) % base.length, b = base[j];
    sides.push(...a, ...b, ...top[j], ...a, ...top[j], ...top[i]);
  });
  return {base:new Float32Array(base.flat()), top:new Float32Array(top.flat()), sides:new Float32Array(sides)};
}

const byCell = new WeakMap<Cell, ReturnType<typeof cellGauge>[]>();
export function cellGauges(cell: Cell) {
  let gauges = byCell.get(cell);
  if (!gauges) {
    gauges = [cell.outline_xyz, ...(cell.other_rings_xyz ?? [])].map(ring =>
      cellGauge(ring, cell.height_m_above_designated_entrance, cell.max_asl_m));
    byCell.set(cell, gauges);
  }
  return gauges;
}

export function futurePlanCrossings(eye: XYZ, water: XYZ, cells: readonly Cell[]): string[] {
  const origin = new Vector3(...eye), direction = new Vector3(...water).sub(origin);
  const far = direction.length() - .01, ray = new Ray(origin, direction.normalize());
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), point = new Vector3();
  const plans = new Set<string>();
  for (const cell of cells) {
    if (plans.has(cell.plan)) continue;
    const crosses = cellGauges(cell).some(({sides}) => {
      for (let i = 0; i < sides.length; i += 9) {
        a.fromArray(sides,i); b.fromArray(sides,i+3); c.fromArray(sides,i+6);
        if (!ray.intersectTriangle(a,b,c,false,point)) continue;
        const distance = point.distanceTo(origin);
        if (distance >= .01 && distance <= far) return true;
      }
      return false;
    });
    if (crosses) plans.add(cell.plan);
  }
  return [...plans].sort();
}
