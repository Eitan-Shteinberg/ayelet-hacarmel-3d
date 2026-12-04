import { useEffect, useLayoutEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { SolarPosition3D } from '../lib/solar';

export function solarUniforms() {
  return {
    uSun: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() },
    uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
    uDusk: { value: 0 }, uSunset: { value: 0 }, uTurbidity: { value: 0 },
    uRayleigh: { value: 0 }, uMie: { value: 0 }, uG: { value: 0 },
    uSunTransmission: { value: 1 },
  };
}

export function setSolarUniforms(u: ReturnType<typeof solarUniforms>, s: SolarPosition3D) {
  u.uSun.value.fromArray(s.direction);
  u.uSunColor.value.set(s.sunColor);
  u.uTop.value.set(s.skyTopColor);
  u.uHorizon.value.set(s.skyHorizonColor);
  u.uDusk.value = s.duskFactor;
  u.uSunset.value = s.sunsetFactor;
  u.uTurbidity.value = s.turbidity;
  u.uRayleigh.value = s.rayleigh;
  u.uMie.value = s.mieCoefficient;
  u.uG.value = s.mieDirectionalG;
  u.uSunTransmission.value = s.sunTransmission;
}

// Used for both the dome and the water reflection. The horizon opposite the
// setting sun picks up the blue of the upper sky, not a 360° orange band.
export const SKY_GRADIENT = /* glsl */`
  uniform vec3 uSun, uSunColor, uTop, uHorizon;
  uniform float uDusk, uSunset, uTurbidity, uRayleigh, uMie, uG, uSunTransmission;
  float sunward(vec3 ray) {
    return clamp(0.5 + 0.5 * dot(ray.xz, uSun.xz) / max(length(ray.xz) * length(uSun.xz), 0.001), 0.0, 1.0);
  }
  vec3 skyGradient(vec3 ray) {
    float warmSector = smoothstep(0.35, 1.0, sunward(ray));
    vec3 horizon = mix(uHorizon, uTop, 0.78 * uSunset * (1.0 - warmSector));
    float falloff = (4.8 + 0.5 * uRayleigh) / (1.0 + 0.09 * uTurbidity);
    return mix(horizon, uTop, 1.0 - exp(-max(ray.y, 0.0) * falloff));
  }
`;

const fragmentShader = /* glsl */`
  ${SKY_GRADIENT}
  varying vec3 vRay;
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec3 ray = normalize(vRay);
    vec3 sky = skyGradient(ray);
    float separation = length(ray - uSun);
    float aa = clamp(fwidth(separation), 0.00015, 0.004);
    float disc = 1.0 - smoothstep(0.00465 - aa, 0.00465 + aa, separation);
    // Normalized forward Mie lobe; the solar limb, not a second sun sprite,
    // rolls behind the horizon. Diffuse twilight survives without a direct sun.
    float g = clamp(uG, 0.1, 0.95);
    float axis = (1.0 - g) * (1.0 - g);
    float mie = pow(axis / (axis + g * separation * separation), 1.5);
    float above = smoothstep(-0.00465, 0.003, uSun.y) * smoothstep(-0.0005, 0.001, ray.y);
    sky += above * uSunColor * (disc * uSunTransmission * mix(7.5, 3.2, uSunset) + mie * clamp(65.0 * uMie, 0.08, 1.2));

    if (ray.y > 0.015) {
      vec2 sheet = mat2(0.86, 0.51, -0.51, 0.86) * ray.xz / (ray.y + 0.20);
      vec2 p = sheet * vec2(1.65, 7.8);
      p.y += 2.0 * noise(sheet * 1.3);
      float fibres = 0.66 * noise(p) + 0.34 * noise(p * 2.18 + 7.3);
      float veil = 0.27 * smoothstep(0.48, 0.79, fibres) * smoothstep(0.015, 0.13, ray.y);
      vec3 cloud = mix(uHorizon + vec3(0.26) * (1.0 - uDusk), uSunColor,
                       uSunset * (0.25 + 0.55 * sunward(ray)));
      sky = mix(sky, cloud, veil);
    }
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function SolarAtmosphere({ solar }: { solar: SolarPosition3D }) {
  const gl = useThree(state => state.gl);
  const uniforms = useMemo(solarUniforms, []);
  const material = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms, fragmentShader,
    vertexShader: /* glsl */`
      varying vec3 vRay;
      void main() {
        vRay = position;
        // Ignore camera translation and place all fragments at the far depth.
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
  }), [uniforms]);
  useLayoutEffect(() => {
    setSolarUniforms(uniforms, solar);
    gl.toneMappingExposure = solar.exposure;
  }, [uniforms, solar, gl]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh name="solar-atmosphere" material={material} frustumCulled={false} renderOrder={1000}>
      <boxGeometry />
    </mesh>
  );
}
