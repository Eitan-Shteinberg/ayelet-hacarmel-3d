import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { SEA_SURFACE_Y, type Coast } from '../lib/coast';

interface MediterraneanSeaProps {
  sunDirection: [number, number, number];
  sunColor: string;
  skyHorizonColor: string;
  coast: Coast;
}

export function MediterraneanSea({
  sunDirection,
  sunColor,
  skyHorizonColor,
  coast,
}: MediterraneanSeaProps) {
  const geometry = useMemo(() => {
    const positions: number[] = [], depths: number[] = [], indices: number[] = [];
    for (const [x, n] of coast) {
      const i = depths.length;
      positions.push(-12000, SEA_SURFACE_Y, -n, x, SEA_SURFACE_Y, -n);
      depths.push(x + 12000, 0);
      if (i > 0) indices.push(i-2, i-1, i+1, i-2, i+1, i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('offshore', new THREE.Float32BufferAttribute(depths, 1));
    return geo;
  }, [coast]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(...sunDirection).normalize() },
        uSunColor: { value: new THREE.Color(sunColor) },
        uSkyColor: { value: new THREE.Color(skyHorizonColor) },
      },
      vertexShader: `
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
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        varying float vOffshore;
        varying vec3 vWorldPos;

        // Fast smooth multi-directional wave height derivative for Mediterranean ripples
        vec3 waveNormal(vec2 p, float t) {
          float w1 = sin(p.x * 0.042 + p.y * 0.018 + t * 0.85);
          float w2 = sin(p.x * 0.025 - p.y * 0.055 + t * 0.65);
          float w3 = cos(p.x * 0.095 + p.y * 0.072 - t * 1.15) * 0.5;
          float dx = cos(p.x * 0.042 + p.y * 0.018 + t * 0.85) * 0.035
                   + cos(p.x * 0.025 - p.y * 0.055 + t * 0.65) * 0.022
                   - sin(p.x * 0.095 + p.y * 0.072 - t * 1.15) * 0.028;
          float dz = cos(p.x * 0.042 + p.y * 0.018 + t * 0.85) * 0.016
                   - cos(p.x * 0.025 - p.y * 0.055 + t * 0.65) * 0.036
                   - sin(p.x * 0.095 + p.y * 0.072 - t * 1.15) * 0.020;
          return normalize(vec3(-dx * 1.4, 1.0, -dz * 1.4));
        }

        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 N = waveNormal(vWorldPos.xz, uTime);

          float coastT = 1.0 - smoothstep(0.0, 700.0, vOffshore);
          vec3 deepBlue = vec3(0.055, 0.225, 0.395);
          vec3 shallowTurquoise = vec3(0.11, 0.45, 0.56);
          vec3 waterBase = mix(deepBlue, shallowTurquoise, coastT * 0.85);

          // Fresnel sky reflection
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.06 + 0.88 * pow(1.0 - ndv, 4.0);
          vec3 skyRefl = mix(uSkyColor * 0.88, vec3(0.45, 0.72, 0.96), 0.35);

          // Diffuse sun illumination
          float ndl = clamp(dot(N, normalize(uSunDir)), 0.15, 1.0);
          vec3 col = mix(waterBase * (0.55 + 0.55 * ndl), skyRefl, fresnel);

          // Sparkling sun specular glitter path on the Mediterranean
          vec3 H = normalize(normalize(uSunDir) + V);
          float specBroad = pow(max(dot(N, H), 0.0), 48.0) * 0.35;
          float specSharp = pow(max(dot(N, H), 0.0), 320.0) * 1.45;
          col += uSunColor * (specBroad + specSharp);

          // Gentle coastal foam whisper right along shoreline
          float foamBand = (1.0 - smoothstep(0.0, 6.0, vOffshore)) * (0.45 + 0.55 * sin(vWorldPos.z * 0.04 + uTime * 1.1));
          col = mix(col, vec3(0.92, 0.96, 0.98), clamp(foamBand * 0.32, 0.0, 0.35));

          // Soft atmospheric horizon haze blend in distance
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = smoothstep(2200.0, 10500.0, dist);
          col = mix(col, uSkyColor, fogFactor * 0.82);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => {
    material.uniforms.uSunDir.value.set(...sunDirection).normalize();
    material.uniforms.uSunColor.value.set(sunColor);
    material.uniforms.uSkyColor.value.set(skyHorizonColor);
  }, [material, sunDirection, sunColor, skyHorizonColor]);

  useEffect(() => () => material.dispose(), [material]);

  useFrame((_, delta) => {
    material.uniforms.uTime.value += Math.min(delta, 0.05);
  });

  return (
    <mesh
      name="mediterranean-sea"
      geometry={geometry}
      material={material}
    />
  );
}
