import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import type {Project1961Data} from '../types';
import {seaClass,WATER_DEPTHS} from './apartmentViews';
import {decodeDeckIndex} from './decodeDeckIndex';

const read=(name:string)=>JSON.parse(readFileSync(resolve('public','data',name+'.json'),'utf8'));
const projects:Project1961Data[]=['1960','1961'].map(p=>read(`project${p}-architecture`));
const asset=read('apartment-views'), cohort='1961_alternate', north='sh-p16-f06-n';

it('preserves the reviewed seven bearings, separate 49-bearing spans and actual quarter hours',()=>{
  const views=decodeDeckIndex(asset,projects)[cohort];
  const n=views.get(north)!, s=views.get('sh-p16-f06-s')!;
  expect(WATER_DEPTHS.map(d=>n.water[d].sevenClear)).toEqual([0,6,6]);
  expect(WATER_DEPTHS.map(d=>s.water[d].sevenClear)).toEqual([1,5,5]);
  expect(n.water[500].kinds.filter((_,i)=>i%8===0)).toEqual([0,0,0,0,0,1,0]);
  expect(n.water[500]).toMatchObject({denseClear:34,complete:true,spanDeg:8});
  expect(n.water[500].spanEndDeg!-n.water[500].spanStartDeg!).toBe(8);
  expect(n.verticalDeg).toBe(.370);
  expect([seaClass(n),seaClass(s)]).toEqual(['blocked','glimpse']);
  expect([n.solar.summer.baselineHours,n.solar.summer.beamsHours,n.solar.winter.baselineHours,n.solar.winter.beamsHours])
    .toEqual([6.5,5.75,4.5,4]);
  for(const season of Object.values(n.solar)){
    expect(season.baseline.length).toBe(96);
    expect(season.beams.length).toBe(96);
    expect(season.beams.every((lit,q)=>!lit||season.baseline[q])).toBe(true);
    expect(season.baseline.some((lit,q)=>q%2===1&&lit!==season.baseline[q-1])).toBe(true);
  }
});

it('does not turn isolated or incompletely sampled water into a continuous band',()=>{
  const copy=structuredClone(asset), row=copy.cohorts[cohort][north];
  const isolated=Array.from({length:49},(_,i)=>i===8||i===18?'0':'1').join('');
  const incomplete='000040000'+'1'.repeat(40);
  row[14]=row[14].slice(0,49)+isolated+incomplete;
  row[15]=null;
  const view=decodeDeckIndex(copy,projects)[cohort].get(north)!;
  expect(view.water[250]).toMatchObject({sevenClear:1,denseClear:2,spanDeg:0,spanStartDeg:null,spanEndDeg:null});
  expect(view.water[500]).toMatchObject({complete:false,denseClear:8,spanDeg:null,spanStartDeg:null,spanEndDeg:null});
  expect(view.verticalDeg).toBeNull();
});

it('rejects altered nearshore classes, broken runs and invented solar samples instead of showing zero',()=>{
  for(const [field,value] of [[14,'0'.repeat(147)],[15,[50,24,0,0]],[16,'f'.repeat(24)],
    [18,'f'.repeat(24)],[19,'bad mask']] as const){
    const copy=structuredClone(asset);
    copy.cohorts[cohort][north][field]=value;
    expect(()=>decodeDeckIndex(copy,projects)).toThrow();
  }
});
