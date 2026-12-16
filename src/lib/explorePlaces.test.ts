import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { canJumpToPlace, explorePlaces, mapBearing, mapDistance, searchExplorePlaces } from './explorePlaces';
import { SCENIC_STOPS } from './scenicStops';
import { decodeNearbyDirectory } from './useNearbyDirectory';
import type { Project1961Data } from '../types';

const read = (file: string) => JSON.parse(readFileSync(join('public','data',`${file}.json`),'utf8'));
const directory = decodeNearbyDirectory(read('local-wayfinding'));
const projects: Project1961Data[] = ['project1961-architecture','project1960-architecture'].map(read);
const places = explorePlaces(directory,{...projects[0],plots:projects.flatMap(p => p.plots)});
const search = (query: string) => searchExplorePlaces(places,query);

it('finds local transliterations, punctuation, bilingual aliases and illustrated building IDs without a network search', () => {
  for (const [q,id] of [
    ['Ha-Brosh Street','street-habrosh'], ['רחוב הבְּרוֹשׁ','street-habrosh'], ['ha alon','street-haalon'],
    ['Dolphin','street-dolfin'], ['ספריה','municipal-library'], ['Town Hall','city-hall'], ['road 4','street-route-4'],
    ['Plot 16','plot-16'], ['מגרש16','plot-16'], ['Building 1A','building-1A'], ['בניין 1א','building-1A'],
    ['Building 33B','building-33B'], ['כתף הרכס','stop-ridge'], ['Sami Ofer','sammy-ofer'],
  ]) expect(search(q).map(p=>p.id),q).toContain(id);
  expect(search('Plot 16')[0].id).toBe('plot-16');
  expect(search('no such cypress avenue')).toEqual([]);
  expect(new Set(places.map(p=>p.id)).size).toBe(places.length);
  expect(places.filter(p=>p.kind==='plot')).toHaveLength(17);
  expect(places.find(p=>p.id==='building-1A')?.point).not.toEqual(places.find(p=>p.id==='building-1B')?.point);
});

it('keeps reference-only markers searchable without advertising an approach; safe cuts still need engine validation', () => {
  for (const [id, restriction] of [['matam','offmap'],['hof-hacarmel','offmap'],['entrance-north','edge'],
    ['hahotrim-school','orientation'],['academics-building','orientation'],['police-station','orientation']]) {
    const p = places.find(p=>p.id===id)!;
    expect(p.restriction).toBe(restriction);
    expect(p.inModel).toBe(restriction!=='offmap'); expect(canJumpToPlace(p)).toBe(false);
  }
  const library = places.find(p=>p.id==='municipal-library')!;
  const original = directory.places.find(p=>p.id===library.id)!;
  expect(library.point).toEqual([original.pos_local[0],original.y_asl_m,-original.pos_local[1]]);
  expect(canJumpToPlace(library)).toBe(true);
  expect(explorePlaces(null).map(p=>p.point)).toEqual(SCENIC_STOPS.map(s=>s.point));
  expect(mapDistance([0,200,0],[300,4,400])).toBe(500);
  expect(mapBearing([0,0,0],[-100,0,0])).toBe(270);
});
