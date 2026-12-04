import { useMemo } from 'react';
import { Vector3 } from 'three';
import { planned_surfaces } from '../../public/data/local-wayfinding-geometry.json';
import { useAppStore } from '../store/useAppStore';
import type { Building1961, Plot1961, Project1961Data } from '../types';
import { frontagePreset, type StreetPreset } from './navigation';
import type { TerrainElevationIndex } from './terrainCollision';

type Frontage = { preset: StreetPreset; x: number; z: number; subject: Vector3 };

function inside(ring: number[][], x: number, n: number) {
  let odd = false;
  for (let i = 1; i < ring.length; i++) {
    const [a,b] = ring[i-1], [c,d] = ring[i];
    if ((b > n) !== (d > n) && x < a+(c-a)*(n-b)/(d-b)) odd = !odd;
  }
  return odd;
}

export function streetBuilding(plot: Plot1961 | undefined, code: string | null, aptId: string | null) {
  const aptBuilding = aptId && plot?.apartments.find(a => a.id === aptId)?.building;
  return plot?.buildings.find(b => b.code === code) ?? plot?.buildings.find(b => b.code === aptBuilding) ?? plot?.buildings[0];
}

/** Viewing station on an XPLAN road cell, not a garage approach or evidence of access. */
export function streetFrontage(plot: Plot1961 | undefined, building?: Building1961): Frontage | null {
  const preset = frontagePreset(plot?.plot ?? null);
  if (!building || !preset) return null;
  // Twins share a plot-local transform origin; their occupied volumes do not.
  const slabs = building.volumes.filter(v => v.kind === 'unit_slab');
  if (!slabs.length) return null;
  const u = (Math.min(...slabs.map(v => v.u0)) + Math.max(...slabs.map(v => v.u1)))/2;
  const v = (Math.min(...slabs.map(v => v.v0)) + Math.max(...slabs.map(v => v.v1)))/2;
  const c = Math.cos(building.angle_rad), s = Math.sin(building.angle_rad);
  const x = building.center_local[0]+u*c-v*s, n = building.center_local[1]+u*s+v*c;
  const subject = new Vector3(x, building.datum_00_asl_m + .4*(building.roof_peak_asl_m-building.datum_00_asl_m), -n);
  let nearest: Frontage | null = null, best = Infinity;
  for (const ring of planned_surfaces[preset === 'street3_eye' ? 'planned-street-3' : 'planned-street-5']) {
    for (let i = 1; i < ring.length; i++) {
      const [a,b] = ring[i-1], dx = ring[i][0]-a, dn = ring[i][1]-b;
      const t = Math.max(0, Math.min(1, ((x-a)*dx+(n-b)*dn)/(dx*dx+dn*dn || 1)));
      const ex = a+t*dx-x, en = b+t*dn-n, distance = Math.hypot(ex,en);
      if (!distance || distance >= best) continue;
      // Step off the parcel edge onto the modeled road, not beyond its far curb at a bend.
      const k = 1+3/distance, xe = x+ex*k, ne = n+en*k;
      if (inside(ring, xe, ne)) { best = distance; nearest = { preset, x: xe, z: -ne, subject }; }
    }
  }
  return nearest;
}

export function useStreetFrontage(project: Project1961Data | null) {
  const plot = useAppStore(s => project?.plots.find(p => p.plot === s.selectedPlot));
  const building = useAppStore(s => streetBuilding(plot, s.selectedBuildingCode, s.selectedAptId));
  return useMemo(() => streetFrontage(plot, building), [plot, building]);
}

export function streetPose(frontage: Frontage, terrain: TerrainElevationIndex, nearRadius: number) {
  const eye = new Vector3(frontage.x, 0, frontage.z), target = frontage.subject.clone();
  eye.y = terrain.cameraFloor(eye, target, nearRadius);
  // OrbitControls limits upward pitch to 27°. Aim into the lower occupied floors on steep banks.
  target.y = Math.min(target.y, eye.y + Math.tan(Math.PI/7) * Math.hypot(target.x-eye.x,target.z-eye.z));
  return { pos: eye.toArray(), target: target.toArray() };
}
