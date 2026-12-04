import * as THREE from 'three';
import type { BoundsEN } from '../lib/geo';
import type { SceneMetadata } from '../types';

/** Never replace the bundled proposed paving with a bare photograph. */
export function terrainMaps(baked: THREE.Texture | null, photo: THREE.Texture | null, needsRoads: boolean,
  roads: THREE.Texture | null, detail: THREE.Texture | null) {
  if (!photo || (needsRoads && !roads)) return { color: baked, roads: null, detail: null };
  return { color: photo, roads: needsRoads ? roads : null, detail };
}

/** Independent tile loads must use the same normal on either side of the join. */
export function setTerrainNormals(geometry: THREE.BufferGeometry, terrain: SceneMetadata['terrain']) {
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal'), pos = geometry.getAttribute('position');
  const [west, south, east, north] = terrain.site_bounds_local;
  const rim = new Map(terrain.rim_normals_xz_1000.map(([x, n, dx, dz]) => [`${x},${n}`, [dx/1000, dz/1000]]));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), n = -pos.getZ(i);
    if (x !== west && x !== east && n !== south && n !== north) continue;
    const value = rim.get(`${x},${n}`);
    if (value) {
      const [dx, dz] = value;
      normal.setXYZ(i, dx, Math.sqrt(Math.max(0, 1-dx*dx-dz*dz)), dz);
    }
  }
  normal.needsUpdate = true;
}

export function terrainSurface() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide, bumpScale: 0.035 });
  const sampler = () => ({ value: null as THREE.Texture | null });
  const uniforms = {
    roadImage: sampler(), detailImage: sampler(),
    roadRect: { value: new THREE.Vector4() }, detailRect: { value: new THREE.Vector4() },
    showRoad: { value: false }, showDetail: { value: false }, naturalAlbedo: { value: true },
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec2 terrainEN; varying float carmelSlope;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec4 terrainWorld = modelMatrix * vec4(position, 1.);
      terrainEN = vec2(terrainWorld.x, -terrainWorld.z);
      carmelSlope = smoothstep(100., 285., terrainEN.x) * smoothstep(.015, .18, 1. - normal.y);
      #ifdef USE_BUMPMAP
        vBumpMapUv = terrainWorld.xz / 4.;
      #endif`);
    shader.fragmentShader = `
      varying vec2 terrainEN;
      varying float carmelSlope;
      uniform sampler2D roadImage, detailImage;
      uniform vec4 roadRect, detailRect;
      uniform bool showRoad, showDetail, naturalAlbedo;
      vec2 imageUV(vec4 rect) {
        return vec2((terrainEN.x - rect.x) / rect.z, (rect.y - terrainEN.y) / rect.w);
      }
      bool insideImage(vec2 uv) { return all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.))); }
    ` + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #ifdef USE_BUMPMAP
        normal = perturbNormalArb(-vViewPosition, normal, dHdxy_fwd() * (1. + .8*carmelSlope), faceDirection);
      #else
        #include <normal_fragment_maps>
      #endif`).replace('#include <map_fragment>', `
      #include <map_fragment>
      #ifdef USE_BUMPMAP
        if (naturalAlbedo && carmelSlope > 0.) {
          float grain = texture2D(bumpMap, mat2(.8,.6,-.6,.8)*terrainEN/17.).r - .5;
          diffuseColor.rgb *= 1. + .27*grain*carmelSlope*(1.-smoothstep(80., 550., length(vViewPosition)));
        }
      #endif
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
  return { material, setOverlays(road: THREE.Texture | null, bounds: BoundsEN, detail: THREE.Texture | null, tile: BoundsEN | null, naturalAlbedo: boolean) {
    uniforms.naturalAlbedo.value = naturalAlbedo;
    uniforms.roadImage.value = road;
    uniforms.showRoad.value = !!road;
    rect(uniforms.roadRect.value, bounds);
    uniforms.detailImage.value = detail;
    uniforms.showDetail.value = !!detail && !!tile;
    if (tile) rect(uniforms.detailRect.value, tile);
  } };
}
