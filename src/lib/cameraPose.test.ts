import { describe, expect, it } from 'vitest';
import { decodeCameraPose, encodeCameraPose, type CameraPose } from './cameraPose';
import { DEFAULT_LAYERS, decodeUrlState, encodeUrlState } from './geo';

describe('explicit viewpoint links', () => {
  const pose: CameraPose = {eye:[-21.1152,117.775,81.6314],target:[-21.5325,117.715,81.6722],fov:51.25};
  it('round-trips an explicit map, pin, scene settings and even a balcony-length gaze at millimetre precision', () => {
    const state = {view:'overview', pin:'planned-street-5', category:'street', layers:{...DEFAULT_LAYERS,trees:false},
      project:'both',building:'1B',pace:'walk',section:{id:'sec-4-4', z:42.5}} as const;
    const restored = decodeUrlState(encodeUrlState({...state,pose}));
    expect(restored).toMatchObject(state);
    for (const point of ['eye','target'] as const) {
      expect(Math.hypot(...restored.pose![point].map((n,i) => n-pose[point][i]))).toBeLessThan(.001);
    }
    expect(restored.pose!.fov).toBe(pose.fov);
  });
  it('rejects partial, nonfinite, enormous or degenerate poses without losing legacy preset/plot state', () => {
    for (const raw of ['1,2,3,,5,6,46','Infinity,2,3,4,5,6,46','1e8,2,3,4,5,6,46','1,2,3,1,2,3,46',
      '10001,2,3,10002,2,4,46','0,1401,0,20,1400,0,46','1,2,3,4000,5,6,46','1,2,3,4,5,6,179','1,'.repeat(100)]) {
      expect(decodeCameraPose(raw)).toBeUndefined();
      expect(decodeUrlState(`?plot=31&view=street3_eye&pose=${raw}&pin=not%2Fa%20place`)).toEqual({
        plot:'31',project:'1960',view:'street3_eye',
      });
    }
    expect(encodeCameraPose({...pose,fov:NaN})).toBeUndefined();
    expect(decodeUrlState('?project=1960')).toEqual({project:'1960'});
  });
  it('accepts a bounded orthogonal screen basis without changing seven-field legacy links', () => {
    const level = '12,100,20,12,100,-30,54', rolled = `${level},-0.6,0.8,0`;
    expect(decodeCameraPose(level)?.up).toBeUndefined();
    expect(encodeCameraPose(decodeCameraPose(rolled)!)).toBe(rolled);
    for (const badUp of ['1','0,0,0','0,2,0','0,0,1','Infinity,0,0','1,0,0,0']) {
      expect(decodeCameraPose(`${level},${badUp}`)).toBeUndefined();
    }
    expect(decodeCameraPose('12,100,20,12,100,-3000,54,-0.6,0.8,0')).toBeUndefined();
    expect(decodeCameraPose('12,100,20,12,100,-30,181,-0.6,0.8,0')).toBeUndefined();
  });
  it('recognizes the explicit guide-open bit only with a pin, never for a visit opted out of Nearby', () => {
    expect(decodeUrlState(encodeUrlState({pin:'matam',guideOpen:true}))).toEqual({pin:'matam',guideOpen:true});
    for (const query of ['?guide=1','?pin=bad%2Fid&guide=1','?pin=matam&guide=yes','?pin=matam&guide=0','?pin=matam&guide=1&nearby=0']) {
      expect(decodeUrlState(query).guideOpen).toBeUndefined();
    }
    expect(encodeUrlState({guideOpen:true})).toBe('');
  });
});
