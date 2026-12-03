import { BufferGeometry, Color, Float32BufferAttribute, MathUtils } from 'three';

type Coord = [number, number, number];
type Ring = [number, number]; // Relative height and horizontal radius
export type Species = 0 | 1 | 2 | 3;
export const SPECIES = ['aleppo-pine', 'cypress', 'olive-oak', 'maquis'] as const;

/** A whole plant, bark and foliage in one indexed, vertex-colored draw. */
export function makeVegetationGeometry(kind: Species) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const palette = [
    ['#384536', '#788151'], ['#283e31', '#63724b'],
    ['#495440', '#9caa85'], ['#474c30', '#93905a'],
  ][kind].map(hex => new Color(hex));
  const bark = new Color(kind === 2 ? '#81705a' : '#705d49');
  const color = new Color();

  function vertex(x: number, y: number, z: number, c: Color) {
    positions.push(x, y, z);
    colors.push(c.r, c.g, c.b);
    return positions.length / 3 - 1;
  }
  function span(lo: number, hi: number, sides: number) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      indices.push(lo+i, hi+i, lo+j, lo+j, hi+i, hi+j);
    }
  }
  function branch(a: Coord, b: Coord, radius: number, tip: number) {
    const start = positions.length / 3;
    for (const [point, width] of [[a, radius], [b, tip]] as const) {
      for (let i = 0; i < 5; i++) {
        const t = i * Math.PI * 2 / 5 + 0.3;
        color.copy(bark).multiplyScalar((0.72 + 0.19 * Math.cos(2*t)) * (point === a ? 0.86 : 1));
        vertex(point[0] + width*Math.cos(t), point[1], point[2] + width*Math.sin(t), color);
      }
    }
    span(start, start+5, 5);
  }

  const rounded: Ring[] = [[0.21, 0.72], [0.51, 1], [0.8, 0.7]];
  const tuft: Ring[] = [[0.28, 0.94], [0.71, 0.8]];
  const umbrella: Ring[] = [[0.16, 0.71], [0.45, 1], [0.79, 0.8]];
  function lobe(cx: number, cz: number, low: number, high: number, rx: number, rz: number,
                sides: number, profile: Ring[], phase: number) {
    function leaf(x: number, y: number, z: number, t: number, noise: number) {
      // Occlusion darkens the interior/underside; exposed tips remain silvery
      // or golden, rather than baking a particular sun azimuth into the mesh.
      const exposure = MathUtils.clamp(0.55*t + 0.22*Math.hypot(x, z) + 0.2*y + 0.10*noise, 0, 1);
      color.copy(palette[0]).lerp(palette[1], exposure).multiplyScalar(0.65 + 0.39*exposure);
      return vertex(x, y, z, color);
    }
    const bottom = leaf(cx, low, cz, 0, 0);
    let prev = -1;
    for (const [t, radius] of profile) {
      const start = positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const angle = 2*Math.PI*i/sides + phase + 0.19*t;
        const ripple = 0.12*Math.sin(3*angle + phase) + 0.075*Math.cos(5*angle + 2.8*t);
        const lift = 0.066*Math.sin(3.1*i + phase + 1.7*t) + 0.04*Math.cos(2*angle);
        const x = cx + rx*((1+ripple)*radius*Math.cos(angle) + 0.09*t);
        const z = cz + rz*((1+ripple)*radius*Math.sin(angle) - 0.06*t);
        leaf(x, low+(high-low)*(t+lift), z, t, Math.sin(2.4*i+phase));
      }
      if (prev === -1) {
        for (let i = 0; i < sides; i++) indices.push(bottom, start+i, start+(i+1)%sides);
      } else {
        span(prev, start, sides);
      }
      prev = start;
    }
    const top = leaf(cx+rx*0.13, high, cz-rz*0.1, 1, 0);
    for (let i = 0; i < sides; i++) indices.push(top, prev+(i+1)%sides, prev+i);
  }

  if (kind === 0) {
    branch([0,-0.05,0], [0.10,0.68,-0.06], 0.084, 0.045);
    branch([0.06,0.36,-0.03], [-0.46,0.64,0.19], 0.052, 0.027);
    branch([0.08,0.45,-0.04], [0.42,0.62,0.17], 0.044, 0.02);
    lobe(-0.02,-0.14, 0.52,1, 0.96,0.8, 9,umbrella,0.2);
    lobe(-0.49,0.22, 0.46,0.82, 0.53,0.54, 6,tuft,1.8);
    lobe(0.5,0.27, 0.47,0.86, 0.52,0.49, 6,tuft,2.4);
  } else if (kind === 1) {
    branch([0,-0.05,0], [0.02,0.29,0.01], 0.14, 0.09);
    lobe(0,0, 0.10,1, 0.94,0.83, 8,[[0.09,0.56],[0.25,1],[0.48,0.83],[0.69,0.58],[0.87,0.29]],1.2);
  } else if (kind === 2) {
    branch([0,-0.05,0], [-0.11,0.38,0.06], 0.112, 0.078);
    branch([-0.11,0.36,0.06], [-0.41,0.68,-0.12], 0.082, 0.036);
    branch([-0.11,0.36,0.06], [0.38,0.65,0.19], 0.072, 0.035);
    lobe(-0.38,-0.05, 0.42,0.92, 0.6,0.69, 7,rounded,0.6);
    lobe(0.36,0.15, 0.39,0.87, 0.61,0.66, 6,tuft,2.5);
    lobe(0.07,-0.29, 0.54,1, 0.58,0.54, 6,tuft,1.8);
  } else {
    lobe(-0.28,0.04, -0.07,0.84, 0.73,0.72, 7,tuft,1.5);
    lobe(0.31,-0.18, -0.06,1, 0.59,0.67, 6,tuft,0.4);
    lobe(0.25,0.40, -0.05,0.66, 0.54,0.47, 5,tuft,2.4);
  }

  // The placement clearance is a hard envelope for every azimuth and every
  // species, including off-axis branches and the broadest umbrella lobe.
  let maxRadius = 0;
  for (let i = 0; i < positions.length; i += 3) maxRadius = Math.max(maxRadius, Math.hypot(positions[i], positions[i+2]));
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] /= maxRadius;
    positions[i+2] /= maxRadius;
  }
  const geo = new BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function plantNoise(x: number, z: number, salt: number) {
  let bits = Math.imul(Math.round(10*x), 73856093) ^ Math.imul(Math.round(10*z), 19349663) ^ salt;
  bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 4294967296;
}
