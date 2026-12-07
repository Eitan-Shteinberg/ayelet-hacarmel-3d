import { useEffect } from 'react';
import { create } from 'zustand';
import type { Language } from '../types';
import { useAppStore } from '../store/useAppStore';

type XYZ = [number, number, number];
type Name = Record<Language, string>;
export interface PlanningRecords {
  schema: 1;
  marker: {radius_m: number; metres_per_floor: number};
  statutory: {geometry: 'land_use_cell'; name: Name; plan: string; cell: string; outline_xyz: XYZ[]; other_rings_xyz?:XYZ[][];
    height_m_above_designated_entrance: number|null; max_asl_m?:number; floors_above_designated_entrance: number; partial_top_floor?: boolean;
    reason?:'redevelopment_or_unconfirmed_phase'|'no_standing_footprint_matched';
    table: number; rights_url: string}[];
  stage_a: {geometry: 'registry_point'; name: Name; project_id: number; building_id: number; point_xyz: XYZ;
    floors_above_ground: number; source_url: string}[];
}

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';
const xyz = (v: unknown): v is XYZ => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const name = (v: unknown) => object(v) && typeof v.en === 'string' && typeof v.he === 'string';
const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const link = (v: unknown, host: string) => typeof v === 'string' && v.startsWith(`https://${host}/`);
const ring = (v:unknown, cap:unknown) => Array.isArray(v) && v.length>=3 &&
  v.every(p => xyz(p) && (typeof cap !== 'number' || p[1] <= cap));

export function validPlanningRecords(d: unknown): d is PlanningRecords {
  return object(d) && d.schema === 1 && object(d.marker) && positive(d.marker.radius_m) && positive(d.marker.metres_per_floor) &&
    Array.isArray(d.statutory) && d.statutory.every(p => object(p) && name(p.name) && p.geometry === 'land_use_cell' &&
      ring(p.outline_xyz,p.max_asl_m) && (p.other_rings_xyz===undefined || Array.isArray(p.other_rings_xyz) && p.other_rings_xyz.every(r=>ring(r,p.max_asl_m))) &&
      typeof p.plan === 'string' && !!p.plan.trim() && typeof p.cell === 'string' && !!p.cell.trim() &&
      (positive(p.height_m_above_designated_entrance) || p.height_m_above_designated_entrance===null && positive(p.max_asl_m)) &&
      (p.max_asl_m===undefined || positive(p.max_asl_m)) &&
      positive(p.floors_above_designated_entrance) && (p.partial_top_floor===undefined || typeof p.partial_top_floor === 'boolean') &&
      positive(p.table) && link(p.rights_url,'apps.land.gov.il')) &&
    Array.isArray(d.stage_a) && d.stage_a.every(r => object(r) && name(r.name) && r.geometry === 'registry_point' &&
      xyz(r.point_xyz) && Number.isInteger(r.project_id) && Number.isInteger(r.building_id) &&
      Number.isInteger(r.floors_above_ground) && typeof r.floors_above_ground === 'number' &&
      r.floors_above_ground >= 1 && r.floors_above_ground <= 100 && link(r.source_url,'data.gov.il'));
}

type RecordState = {data: PlanningRecords | null; error: boolean};
export const usePlanningRecords = create<RecordState>(() => ({data: null, error: false}));

export function useFutureSightlineCells() {
  const enabled = useAppStore(s => s.futureSightlineRisk);
  return usePlanningRecords(s => enabled ? s.data?.statutory ?? null : undefined);
}

// The staged scene layer owns the sole request. Measurements and controls only observe it.
export function useLoadPlanningRecords() {
  const data = usePlanningRecords(s => s.data);
  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    usePlanningRecords.setState({error: false});
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      const response = await fetch(`${import.meta.env.BASE_URL}data/approved-nearby.json`, {signal: controller.signal});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw: unknown = await response.json();
      if (!validPlanningRecords(raw)) throw new Error('Invalid nearby planning records');
      if (!controller.signal.aborted) usePlanningRecords.setState({data: raw});
    }).catch(() => { if (!controller.signal.aborted) usePlanningRecords.setState({error: true}); });
    return () => controller.abort();
  }, [data]);
  return data;
}
