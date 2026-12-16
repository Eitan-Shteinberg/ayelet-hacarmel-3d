import { useEffect, useLayoutEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useReducedMotion } from '../lib/devicePreferences';
import { SEA_SURFACE_Y, type Coast } from '../lib/coast';
import { seaHazeRange, type SolarPosition3D } from '../lib/solar';
import { SKY_GRADIENT, setSolarUniforms, solarUniforms } from './SolarAtmosphere';
import {usePageHidden} from './displayQuality';

const OFFSHORE_EXTENT=12000;

const fragmentShader = /* glsl */`
  ${SKY_GRADIENT}
  uniform float uTime;
  uniform bool uScenic;
  uniform vec2 uFogRange;
  uniform vec3 uChart; // western regional boundary, southern and northern chart limits
  varying float vOffshore;
  varying vec3 vWorldPos;

  // Phase is in radians. A balcony pixel may cover metres across a swell
  // but tens of metres along it; filter each heading, not just camera range.
  float filteredCos(float phase) {
    return cos(phase) * (1.0 - smoothstep(0.7, 3.14, fwidth(phase)));
  }
  vec3 waveNormal(vec2 p, float dist) {
    float t = uTime;
    vec2 sea = p + 15.0 * sin(vec2(dot(p, vec2(0.003, 0.006)) + t * 0.09,
                                   dot(p, vec2(0.005, -0.003)) - t * 0.08));
    float a = dot(sea, vec2(0.020, 0.010)) - t * 0.55;
    float b = dot(sea, vec2(0.008, -0.030)) - t * 0.42;
    vec2 slope = vec2(0.042, 0.021) * filteredCos(a) + vec2(0.011, -0.041) * filteredCos(b);
    slope *= 1.0 - smoothstep(5200.0, 11000.0, dist);
    vec2 chop = sea + 3.4 * vec2(sin(b), sin(a));
    float c = dot(chop, vec2(0.11, 0.065)) - t * 1.06;
    float d = dot(chop, vec2(0.037, -0.16)) + t * 0.93;
    float chopRange = 1.0 - smoothstep(2600.0, 7800.0, dist);
    slope += chopRange * (vec2(0.059, 0.035) * filteredCos(c) + vec2(0.010, -0.043) * filteredCos(d));
    vec2 ripple = chop + 0.48 * vec2(sin(c), sin(d));
    float rippleRange = 1.0 - smoothstep(700.0, 3400.0, dist);
    slope += rippleRange * (vec2(0.037, -0.022) * filteredCos(dot(ripple, vec2(0.92, -0.55)) + t * 1.7)
                          + vec2(0.013, 0.041) * filteredCos(dot(ripple, vec2(0.41, 1.28)) - t * 2.2));
    return normalize(vec3(-slope.x, 1.0, -slope.y));
  }

  float foamCrest(float cycles) {
    float footprint = fwidth(cycles);
    float aa = clamp(0.5 * footprint, 0.013, 0.25);
    float offset = abs(fract(cycles + 0.5) - 0.5);
    float crest = 1.0 - smoothstep(0.075 - aa, 0.075 + aa, offset);
    return mix(crest, 0.15, smoothstep(0.22, 0.70, footprint));
  }
  void main() {
    vec3 eye = cameraPosition - vWorldPos;
    float dist = length(eye);
    vec3 V = eye / max(dist, 0.001), N = waveNormal(vWorldPos.xz, dist);
    if(uScenic) {
      // Grazing pixels span many facets; preserve the broad sun path, not long glint stripes.
      float footprint=max(fwidth(vWorldPos.x),fwidth(vWorldPos.z));
      N=normalize(mix(N,vec3(0.,1.,0.),.65*smoothstep(.7,12.,footprint)));
    }
    vec3 R = reflect(-V, N);
    float metres = max(0.0, vOffshore);
    vec3 water = mix(vec3(0.040, 0.37, 0.34), vec3(0.012, 0.071, 0.195), smoothstep(24.0, 220.0, metres));
    water = mix(vec3(0.29, 0.46, 0.32), water, smoothstep(0.0, 39.0, metres));
    float direct = smoothstep(0.0, 0.012, uSun.y);
    water *= mix(1.0, 0.06, uDusk) * (0.72 + 0.28 * max(dot(N, uSun), 0.0) * direct);

    float fresnel = 0.025 + 0.82 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
    // Keep skylight blue outside the sun path; the two directional lobes below carry the gold.
    float upperSky = mix(0.24, mix(0.70, 0.38, pow(sunward(R), 12.0)), uSunset);
    vec3 reflectedSky = mix(skyGradient(R), uTop, upperSky);
    vec3 col = mix(water, reflectedSky * 0.76, fresnel);

    // Unresolved facets give a broad sheen; resolved normals put pin glints
    // inside it. Both point at the same light as the dome and the shadows.
    float aligned = clamp(dot(R, uSun), 0.0, 1.0);
    float sheen = pow(aligned, mix(95.0, 49.0, uSunset));
    vec3 halfSun = V + uSun;
    float facet = clamp(dot(N, halfSun) / max(length(halfSun), 0.0001), 0.0, 1.0);
    float pin = pow(facet, mix(380.0, 580.0, uSunset));
    col += uSunColor * direct * uSunTransmission * (mix(0.11, 0.32, uSunset) * sheen + 1.65 * pin);

    // Interleaved breakers thin from the strand to 55 m offshore. Blend
    // sub-pixel crests to their mean coverage instead of sparkling on/off.
    float z = vWorldPos.z, t = uTime;
    float wash = metres + 3.8 * sin(z * 0.038 - t * 0.19) + 1.4 * sin(z * 0.094 + t * 0.27);
    float rings = foamCrest(wash / 16.0 + t * 0.095) + 0.46 * foamCrest(wash / 26.0 + t * 0.072);
    float lace = 0.55 + 0.24 * filteredCos(z * 0.11 + wash * 0.21) + 0.16 * filteredCos(z * 0.42 - wash * 0.34 + t);
    float foam = (1.0 - smoothstep(5.0, 55.0, metres)) * (0.10 + rings * lace);
    if(uScenic) {
      float sets=sin(z*.017+wash*.035-t*.12)+.58*sin(z*.049-wash*.024+t*.16);
      foam*=mix(.18,.86,smoothstep(-.65,.85,sets));
    }
    vec3 whitewater = mix(uHorizon * 0.75 + vec3(0.28), uHorizon * 0.65, uDusk);
    col = mix(col, whitewater, clamp(foam, 0.0, 0.83));

    float haze = smoothstep(uFogRange.x, uFogRange.y, dist);
    float north = -vWorldPos.z;
    float chartMargin = min(north - uChart.y, uChart.z - north);
    float offshoreMargin = uChart.x - vWorldPos.x;
    float coverage = smoothstep(0.0, 220.0, max(chartMargin, offshoreMargin));
    if(uScenic) {
      float exterior=min(vWorldPos.x+${OFFSHORE_EXTENT}.,chartMargin+${OFFSHORE_EXTENT}.);
      coverage=smoothstep(0.,620.,length(max(vec2(chartMargin,offshoreMargin),vec2(0.))))
              *smoothstep(0.,1200.,exterior);
    }
    col = mix(skyGradient(-V), col, coverage * (1.0 - haze));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function MediterraneanSea({ solar, coast, regionalWest,scenic=false }: {
  solar: SolarPosition3D; coast: Coast; regionalWest: number; scenic?:boolean;
}) {
  const chart = useMemo(() => new THREE.Vector3(regionalWest, coast[0]?.[1] ?? 0, coast.at(-1)?.[1] ?? 0),
    [regionalWest, coast]);
  const geometry = useMemo(() => {
    const positions: number[] = [], depths: number[] = [], indices: number[] = [];
    const addRow = (n: number, shore?: number) => {
      const start = depths.length;
      const xs = shore === undefined ? [-OFFSHORE_EXTENT, chart.x] : [-OFFSHORE_EXTENT, chart.x, shore];
      for (const x of xs) {
        positions.push(x, SEA_SURFACE_Y, -n);
        depths.push(shore === undefined ? 1000 : shore - x);
      }
      return start;
    };
    const stitch = (a: number, b: number, spans: number) => {
      for (let i = 0; i < spans; i++) indices.push(a+i, a+i+1, b+i+1, a+i, b+i+1, b+i);
    };
    if (coast.length >= 2) {
      // Outside the surveyed N/S range only draw offshore background WEST
      // of the regional rectangle. No new coastline, swash, or sightline target.
      let prev = addRow(chart.y - OFFSHORE_EXTENT);
      coast.forEach(([x, n], i) => {
        const row = addRow(n, x);
        stitch(prev, row, i === 0 ? 1 : 2);
        prev = row;
      });
      stitch(prev, addRow(chart.z + OFFSHORE_EXTENT), 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('offshore', new THREE.Float32BufferAttribute(depths, 1));
    return geo;
  }, [chart, coast]);
  const uniforms = useMemo(() => ({
    ...solarUniforms(), uTime: { value: 0 },uScenic:{value:false}, uFogRange: { value: new THREE.Vector2() }, uChart: { value: chart },
  }), [chart]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms, fragmentShader,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */`
      attribute float offshore;
      varying float vOffshore;
      varying vec3 vWorldPos;
      void main() {
        vOffshore = offshore;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
  }), [uniforms]);
  useLayoutEffect(() => {
    uniforms.uScenic.value=scenic;
    setSolarUniforms(uniforms, solar);
    uniforms.uFogRange.value.set(...seaHazeRange(solar.sunsetFactor, solar.visibilityMode));
  }, [uniforms, solar,scenic]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  const reduced = useReducedMotion(), hidden=usePageHidden();
  useFrame((_, delta) => { if (!reduced && (!scenic || !hidden)) uniforms.uTime.value += Math.min(delta, scenic ? .2 : .05); });
  return <mesh name="mediterranean-sea" geometry={geometry} material={material} />;
}
