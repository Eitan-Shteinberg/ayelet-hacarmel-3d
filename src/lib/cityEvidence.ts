import type { Intersection, Object3D } from 'three';

type HeightRecord = { height_source: string };
export interface CityFaceRange extends HeightRecord {
  first_wall_triangle: number; wall_triangles: number;
  first_roof_triangle: number; roof_triangles: number;
}

const sources = new WeakMap<Object3D, (hit: Intersection) => string | null>();

export function registerCityInstances(object: Object3D, records: HeightRecord[]) {
  sources.set(object, hit => hit.instanceId === undefined ? null : records[hit.instanceId]?.height_source ?? null);
}

export function registerCityFaces(object: Object3D, records: CityFaceRange[], roofs: boolean) {
  const first = roofs ? 'first_roof_triangle' : 'first_wall_triangle';
  const count = roofs ? 'roof_triangles' : 'wall_triangles';
  sources.set(object, hit => {
    const face = hit.faceIndex;
    if (face == null) return null;
    let lo = 0, hi = records.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, record = records[mid];
      if (!Number.isInteger(record[first]) || !Number.isInteger(record[count])) return null;
      if (face < record[first]) hi = mid;
      else if (face >= record[first] + record[count]) lo = mid + 1;
      else return record.height_source;
    }
    return null;
  });
}

export const hitHeightSource = (hit: Intersection) => sources.get(hit.object)?.(hit) ?? null;
