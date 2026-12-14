import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {BoxGeometry,DoubleSide,Mesh,MeshBasicMaterial} from 'three';
import {expect,it} from 'vitest';
import type {Project1961Data} from '../types';
import {frontageCut} from './frontageCut';

it('keeps Plot 16’s road station, physical sill and deck distinct and never substitutes high-side grade for frontage',()=>{
  const p:Project1961Data=JSON.parse(readFileSync(resolve('public','data','project1961-architecture.json'),'utf8'));
  const plot=p.sheves_scenario!.plots.find(x=>x.plot==='16')!,b=plot.buildings[0],apt=plot.apartments[0];
  const wall=new Mesh(new BoxGeometry(1000,1,1000),new MeshBasicMaterial({side:DoubleSide}));
  wall.position.y=93;const cut=frontageCut(plot,b,apt,()=>90,wall)!;
  expect(cut).toMatchObject({street:5,stationY:90,sillY:94.59,deckY:97.92,wallsChecked:true});
  expect(cut.stationY).not.toBe(b.street_asl_m);
  expect(cut.length).toBeGreaterThan(cut.sillDistance);expect(cut.walls[0][1]).toBe(93.5);
  expect(frontageCut(plot,b,apt,()=>90)?.wallsChecked).toBe(false);
  wall.geometry.dispose();wall.material.dispose();
});
