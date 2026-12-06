import {expect,it} from 'vitest';
import {cellGauge} from './ApprovedNearbyLayer';

it('never treats a sea-level roof cap as a height above the sloping parcel',()=>{
  const ring:[number,number,number][]=[[0,20,0],[12,28,0],[0,23,16]];
  const heights=(xyz:Float32Array)=>Array.from(xyz).filter((_,i)=>i%3===1);
  expect(heights(cellGauge(ring,null,91.12).top)).toEqual(Array(3).fill(Math.fround(91.12)));
  expect(heights(cellGauge(ring,66,91.12).top)).toEqual([86,Math.fround(91.12),89]);
  expect(()=>cellGauge(ring,null)).toThrow('datum');
  expect(()=>cellGauge(ring,null,24)).toThrow('datum');
});
