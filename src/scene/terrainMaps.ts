import * as THREE from 'three';
import type { BoundsEN } from '../lib/geo';

export function terrainSurface() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide, bumpScale: 0.035 });
  const sampler = () => ({ value: null as THREE.Texture | null });
  const uniforms = {
    roadImage: sampler(), detailImage: sampler(),
    roadRect: { value: new THREE.Vector4() }, detailRect: { value: new THREE.Vector4() },
    showRoad: { value: false }, showDetail: { value: false },
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec2 terrainEN;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec4 terrainWorld = modelMatrix * vec4(position, 1.);
      terrainEN = vec2(terrainWorld.x, -terrainWorld.z);
      #ifdef USE_BUMPMAP
        vBumpMapUv = terrainWorld.xz / 4.;
      #endif`);
    shader.fragmentShader = `
      varying vec2 terrainEN;
      uniform sampler2D roadImage, detailImage;
      uniform vec4 roadRect, detailRect;
      uniform bool showRoad, showDetail;
      vec2 imageUV(vec4 rect) {
        return vec2((terrainEN.x - rect.x) / rect.z, (rect.y - terrainEN.y) / rect.w);
      }
      bool insideImage(vec2 uv) { return all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.))); }
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      if (showDetail) {
        vec2 uv = imageUV(detailRect);
        if (insideImage(uv)) {
          vec2 edge = min(uv, 1.-uv);
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(detailImage, uv).rgb, smoothstep(0., .035, min(edge.x, edge.y)));
        }
      }
      if (showRoad) {
        vec2 uv = imageUV(roadRect);
        if (insideImage(uv)) {
          vec4 paving = texture2D(roadImage, uv);
          diffuseColor.rgb = mix(diffuseColor.rgb, paving.rgb, paving.a);
        }
      }`);
  };
  const rect = (v: THREE.Vector4, [x0,n0,x1,n1]: BoundsEN) => v.set(x0, n1, x1-x0, n1-n0);
  return { material, setOverlays(road: THREE.Texture | null, bounds: BoundsEN, detail: THREE.Texture | null, tile: BoundsEN | null) {
    uniforms.roadImage.value = road;
    uniforms.showRoad.value = !!road;
    rect(uniforms.roadRect.value, bounds);
    uniforms.detailImage.value = detail;
    uniforms.showDetail.value = !!detail && !!tile;
    if (tile) rect(uniforms.detailRect.value, tile);
  } };
}
