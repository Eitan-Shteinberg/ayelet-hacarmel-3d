import { useMemo } from 'react';
import { DoubleSide, type Plane } from 'three';
import { useLoadPlanningRecords, type PlanningRecords } from '../lib/approvedNearby';

const noRaycast = () => {};
type XYZ = [number, number, number];

export function markerGauge(floors: number, step: number, radius: number) {
  const h = floors * step;
  const points: XYZ[] = [[0, 0, 0], [0, h, 0]];
  for (let level = 1; level <= floors; level++) {
    const r = level === floors ? radius : radius * .48;
    points.push([-r, level * step, 0], [r, level * step, 0], [0, level * step, -r], [0, level * step, r]);
  }
  return new Float32Array(points.flat());
}

function Strokes({positions}: {positions: Float32Array}) {
  return <bufferGeometry>
    <bufferAttribute attach="attributes-position" args={[positions, 3]} />
  </bufferGeometry>;
}

export function cellGauge(outline:XYZ[],height:number|null,absoluteCap?:number) {
  const sides:number[]=[], top=outline.map(([x,y,z])=>{
    const topY=height===null?absoluteCap:Math.min(y+height,absoluteCap??Infinity);
    if(topY===undefined || !Number.isFinite(topY) || topY<y)throw new Error('Invalid plan height datum');
    return [x,topY,z];
  });
  // Lift the rim off terrain to prevent z-fighting, not the published ASL cap.
  const base=outline.map(([x,y,z],i)=>[x,Math.min(y+.4,top[i][1]),z]);
  base.forEach((a,i)=>{
    const j=(i+1)%base.length, b=base[j];
    sides.push(...a,...b,...top[j],...a,...top[j],...top[i]);
  });
  return {base:new Float32Array(base.flat()),top:new Float32Array(top.flat()),sides:new Float32Array(sides)};
}

function CellOutline({cell, planes}: {cell: PlanningRecords['statutory'][number]; planes: Plane[]}) {
  const cages=useMemo(()=>[cell.outline_xyz,...(cell.other_rings_xyz??[])].map(
    ring=>cellGauge(ring,cell.height_m_above_designated_entrance,cell.max_asl_m)),[cell]);
  return <group name={`xplan-${cell.plan}-cell-${cell.cell}`}>
    {cages.map((cage,ring)=><group key={ring}><mesh raycast={noRaycast} userData={{sightlineOccluder:false}}>
      <Strokes positions={cage.sides}/>
      <meshBasicMaterial color="#67e8f9" transparent opacity={.075} depthWrite={false} side={DoubleSide} clippingPlanes={planes} toneMapped={false}/>
    </mesh>
    {[cage.base,cage.top].map((positions,i)=><lineLoop key={i} raycast={noRaycast}>
      <Strokes positions={positions} />
      <lineBasicMaterial color="#67e8f9" clippingPlanes={planes} transparent opacity={i ? .72 : .95} depthWrite={false} toneMapped={false} />
    </lineLoop>)}</group>)}
  </group>;
}

function StageAGauge({site, marker, planes}: {site: PlanningRecords['stage_a'][number]; marker: PlanningRecords['marker']; planes: Plane[]}) {
  const positions = useMemo(() => markerGauge(site.floors_above_ground, marker.metres_per_floor, marker.radius_m), [site, marker]);
  return <lineSegments name={`si5281-stage-a-${site.project_id}-${site.building_id}`} position={site.point_xyz} raycast={noRaycast}>
    <Strokes positions={positions} />
    <lineBasicMaterial color="#fbbf24" clippingPlanes={planes} transparent depthWrite={false} toneMapped={false} />
  </lineSegments>;
}

export default function ApprovedNearbyLayer({clippingPlanes}: {clippingPlanes: Plane[]}) {
  const data = useLoadPlanningRecords();
  if (!data) return null;
  return <group name="nearby-planning-annotations">
    {data.statutory.map(cell => <CellOutline key={`${cell.plan}/${cell.cell}`} cell={cell} planes={clippingPlanes} />)}
    {data.stage_a.map(site => <StageAGauge key={site.building_id} site={site} marker={data.marker} planes={clippingPlanes} />)}
  </group>;
}
