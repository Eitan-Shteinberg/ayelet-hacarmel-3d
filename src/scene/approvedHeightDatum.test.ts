import {expect,it} from 'vitest';
import {cellGauge, futurePlanCrossings} from '../lib/futureSightline';
import {validPlanningRecords, type PlanningRecords} from '../lib/approvedNearby';

it('never treats a sea-level roof cap as a height above the sloping parcel',()=>{
  const ring:[number,number,number][]=[[0,20,0],[12,28,0],[0,23,16]];
  const heights=(xyz:Float32Array)=>Array.from(xyz).filter((_,i)=>i%3===1);
  expect(heights(cellGauge(ring,null,91.12).top)).toEqual(Array(3).fill(Math.fround(91.12)));
  expect(heights(cellGauge(ring,66,91.12).top)).toEqual([86,Math.fround(91.12),89]);
  expect(()=>cellGauge(ring,null)).toThrow('datum');
  expect(()=>cellGauge(ring,null,24)).toThrow('datum');
});

type Cell = PlanningRecords['statutory'][number];
const sloped:Cell = {geometry:'land_use_cell', plan:'plan-a', cell:'1', name:{he:'א',en:'A'},
  outline_xyz:[[5,0,0],[15,0,0],[15,10,10],[5,10,10]], height_m_above_designated_entrance:8, max_asl_m:15,
  floors_above_designated_entrance:3, table:5, rights_url:'https://apps.land.gov.il/test'};

it('intersects the shared lifted, capped, triangulated sides, not roofs, total height boxes, or infinite rays', () => {
  const at = (y:number, cell:Cell=sloped) => futurePlanCrossings([0,y,5],[20,y,5],[cell]);
  // At z=5 the sloping edge interpolates between ground+.4 = .4..10.4 and top = 8..15.
  expect(at(5.2)).toEqual([]); expect(at(5.5)).toEqual(['plan-a']);
  expect(at(11.4)).toEqual(['plan-a']); expect(at(11.6)).toEqual([]);
  expect(at(14.5,{...sloped,height_m_above_designated_entrance:null})).toEqual(['plan-a']);
  expect(at(7,{...sloped,height_m_above_designated_entrance:.2})).toEqual([]);
  expect(futurePlanCrossings([8,30,5],[8,0,5],[sloped])).toEqual([]);
  expect(futurePlanCrossings([0,8,5],[4,8,5],[sloped])).toEqual([]);
  expect(futurePlanCrossings([4.995,8,5],[5.8,8,5],[sloped])).toEqual([]);
  expect(futurePlanCrossings([4,8,5],[5.005,8,5],[sloped])).toEqual([]);
});

it('keeps each ring separate, merges repeat crossings by plan ID, and rejects impossible secondary-ring datums', () => {
  const separate = sloped.outline_xyz.map(([x,y,z]) => [x,y,z+20] as [number,number,number]);
  const cell = {...sloped,other_rings_xyz:[separate]};
  const other = {...cell,plan:'plan-b'};
  expect(futurePlanCrossings([0,8,25],[20,8,25],[cell,cell,other])).toEqual(['plan-a','plan-b']);
  expect(futurePlanCrossings([0,8,15],[20,8,15],[cell])).toEqual([]);
  const records = {schema:1, marker:{radius_m:3,metres_per_floor:3}, statutory:[cell],stage_a:[]};
  expect(validPlanningRecords(records)).toBe(true);
  expect(validPlanningRecords({...records, statutory:[{...cell, other_rings_xyz:[[[5,16,20], ...separate]]}]})).toBe(false);
});
