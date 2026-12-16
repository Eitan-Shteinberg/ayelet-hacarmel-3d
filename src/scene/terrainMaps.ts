import * as THREE from 'three';
import type { BoundsEN } from '../lib/geo';
import type { SceneMetadata } from '../types';
import type { SolarPosition3D } from '../lib/solar';
import { SKY_GRADIENT,setSolarUniforms,solarUniforms } from './SolarAtmosphere';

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
  const [, joinS, joinE] = terrain.regional_bounds_local;
  const { seam_normals_xz_10000: join } = terrain.carmel_crest;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), n = -pos.getZ(i);
    const shared = x === joinE ? join[(n-joinS)/terrain.regional_grid_step_m] : undefined;
    const value = shared ? [shared[0]/10000, shared[1]/10000] :
      (x === west || x === east || n === south || n === north) ? rim.get(`${x},${n}`) : undefined;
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
  const sky=solarUniforms();
  const uniforms = {
    ...sky, chartFade:{value:false}, chartRegion:{value:new THREE.Vector4()},chartCrest:{value:new THREE.Vector4()},
    roadImage: sampler(), detailImage: sampler(), joinImage: sampler(),
    roadRect: { value: new THREE.Vector4() }, detailRect: { value: new THREE.Vector4() }, joinRect: { value: new THREE.Vector4() },
    showJoin: { value: false }, joinHasImage: { value: false }, joinNatural: { value: false },
    bareGround: { value: new THREE.Color(0xac9e84) },
    showRoad: { value: false }, showDetail: { value: false }, naturalAlbedo: { value: true },
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      varying vec2 terrainEN; varying float carmelSlope; varying float edgeDistance;
      uniform bool chartFade; uniform vec4 chartRegion,chartCrest;
      float marginIn(vec4 r, vec2 en) {
        vec2 d=min(en-r.xy,r.zw-en); return min(d.x,d.y);
      }
    ` + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec4 terrainWorld = modelMatrix * vec4(position, 1.);
      terrainEN = vec2(terrainWorld.x, -terrainWorld.z);
      edgeDistance=10000.;
      if(chartFade) {
        // The middle rectangle keeps the real shared seam out of the outer fade.
        vec4 bridge=vec4(chartRegion.x,max(chartRegion.y,chartCrest.y),chartCrest.z,min(chartRegion.w,chartCrest.w));
        edgeDistance=max(max(marginIn(chartRegion,terrainEN),marginIn(chartCrest,terrainEN)),marginIn(bridge,terrainEN));
      }
      carmelSlope = smoothstep(100., 285., terrainEN.x) * smoothstep(.015, .18, 1. - normal.y);
      #ifdef USE_BUMPMAP
        vBumpMapUv = terrainWorld.xz / 4.;
      #endif`);
    shader.fragmentShader = `
      ${SKY_GRADIENT}
      varying float edgeDistance;
      uniform bool chartFade;
      varying vec2 terrainEN;
      varying float carmelSlope;
      uniform sampler2D roadImage, detailImage, joinImage;
      uniform vec4 roadRect, detailRect, joinRect;
      uniform bool showRoad, showDetail, naturalAlbedo, showJoin, joinHasImage, joinNatural;
      uniform vec3 bareGround;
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
      float mottle = 1.;
      #ifdef USE_BUMPMAP
        if ((naturalAlbedo || joinNatural) && carmelSlope > 0.) {
          float grain = texture2D(bumpMap, mat2(.8,.6,-.6,.8)*terrainEN/17.).r - .5;
          mottle += .27*grain*carmelSlope*(1.-smoothstep(80., 550., length(vViewPosition)));
          if (naturalAlbedo) diffuseColor.rgb *= mottle;
        }
      #endif
      if (showJoin) {
        vec2 uv = imageUV(joinRect);
        float metersEast = (uv.x - 1.) * joinRect.z;
        if (uv.y >= 0. && uv.y <= 1. && metersEast < 30.) {
          vec3 edge = joinHasImage ? texture2D(joinImage, uv).rgb : bareGround;
          diffuseColor.rgb = mix(edge * (joinNatural ? mottle : 1.), diffuseColor.rgb, smoothstep(0., 30., metersEast));
        }
      }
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
      }`).replace('#include <fog_fragment>', `
      #include <fog_fragment>
      if(chartFade && edgeDistance<620.) {
        float fade=(1.-smoothstep(0.,620.,edgeDistance))*smoothstep(90.,460.,length(vViewPosition));
        vec3 ray=inverseTransformDirection(-vViewPosition,viewMatrix);
        vec3 air=skyGradient(ray);
        #ifdef TONE_MAPPING
          air=toneMapping(air);
        #endif
        gl_FragColor.rgb=mix(gl_FragColor.rgb,linearToOutputTexel(vec4(air,1.)).rgb,fade);
      }`);
  };
  const rect = (v: THREE.Vector4, [x0,n0,x1,n1]: BoundsEN) => v.set(x0, n1, x1-x0, n1-n0);
  return { material, setHorizon(terrain:SceneMetadata['terrain'],solar?:SolarPosition3D) {
    uniforms.chartFade.value=!!solar;
    if(solar){
      uniforms.chartRegion.value.fromArray(terrain.regional_bounds_local);
      uniforms.chartCrest.value.fromArray(terrain.carmel_crest.bounds_local);
      setSolarUniforms(sky,solar);
    }
  }, setJoin(image: THREE.Texture | null | undefined, natural: boolean, bounds: BoundsEN) {
    uniforms.joinImage.value = image ?? null;
    uniforms.showJoin.value = image !== undefined;
    uniforms.joinHasImage.value = !!image;
    uniforms.joinNatural.value = natural;
    rect(uniforms.joinRect.value, bounds);
  }, setOverlays(road: THREE.Texture | null, bounds: BoundsEN, detail: THREE.Texture | null, tile: BoundsEN | null, naturalAlbedo: boolean) {
    uniforms.naturalAlbedo.value = naturalAlbedo;
    uniforms.roadImage.value = road;
    uniforms.showRoad.value = !!road;
    rect(uniforms.roadRect.value, bounds);
    uniforms.detailImage.value = detail;
    uniforms.showDetail.value = !!detail && !!tile;
    if (tile) rect(uniforms.detailRect.value, tile);
  } };
}
