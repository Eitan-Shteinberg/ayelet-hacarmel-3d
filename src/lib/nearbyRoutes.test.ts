import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { decodeNearbyDirectory } from './useNearbyDirectory';
import { decodeNearbyRoutes } from './nearbyRoutes';

const read = (name:string) => JSON.parse(readFileSync(resolve('public','data',`local-wayfinding${name}.json`),'utf8'));
const directory = decodeNearbyDirectory(read(''));

it('rejects an incorrect origin, a synthetic join or a journey injected for a protected site', () => {
  const release = read('-routes');
  expect(() => decodeNearbyRoutes(directory,{...release,origin:0})).toThrow();
  expect(() => decodeNearbyRoutes(directory,{...release,routes:{...release.routes,'police-station':release.routes.matam}})).toThrow();
  const segments:number[] = release.routes.matam[0][6];
  release.segments[segments.at(-1)!][0] += 100;
  expect(() => decodeNearbyRoutes(directory,release)).toThrow();
});

it('keeps partial terrain length separate from total route length', () => {
  const release = read('-routes');
  const hof = decodeNearbyRoutes(directory,release).routes['hof-hacarmel'].drive;
  if (typeof hof === 'string') throw new Error('Missing public reference by Hof HaCarmel stop');
  expect(hof.mesh).toBeGreaterThan(0);
  expect(hof.dsm).toBeGreaterThan(0);
  expect(hof.mesh+hof.dsm).toBeLessThan(hof.metres);
  release.routes['hof-hacarmel'][0][2] = hof.metres;
  expect(() => decodeNearbyRoutes(directory,release)).toThrow();
});
