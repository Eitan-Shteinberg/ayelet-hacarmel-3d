import { MathUtils, PerspectiveCamera, Vector3 } from 'three';

type Copy = { en: string; he: string };
export interface PhotoReference {
  id: 'east' | 'west';
  title: string; image: string; original: string; source: string; author: string; license: string; licenseUrl: string;
  taken: string; utcOffset: string; width: number; height: number; originalSha256: string;
  station: { east: number; north: number; lat: number; lon: number; source: string };
  camera: { model: string; focalMm: number; sensorWidthMm: number; sensorHeightMm: number; opticsSource: string;
    eyeASL: number; heading: number; pitch: number; roll: number; verticalFov: number };
  controls: { name: string; url: string }[];
  caption: Copy; registration: Copy; limitations: Copy;
}

/** Match the entire uncropped photograph, not the device's aspect or the orbit camera. */
export function referenceCamera(photo: PhotoReference, groundASL: number) {
  const { station, camera:c } = photo;
  if (![station.east,station.north,groundASL,c.eyeASL,c.heading,c.pitch,c.roll,c.verticalFov,photo.width,photo.height].every(Number.isFinite)
    || c.verticalFov <= 0 || c.verticalFov >= 150 || photo.width <= 0 || photo.height <= 0) {
    throw new RangeError('Invalid photo registration');
  }
  if (groundASL >= c.eyeASL) return null; // Never silently move a registered viewpoint to clear the mesh.
  const camera = new PerspectiveCamera(c.verticalFov,photo.width/photo.height,.35,25000);
  const az = MathUtils.degToRad(c.heading), alt = MathUtils.degToRad(c.pitch);
  camera.position.set(station.east,c.eyeASL,-station.north);
  const direction = new Vector3(Math.sin(az)*Math.cos(alt),Math.sin(alt),-Math.cos(az)*Math.cos(alt));
  camera.lookAt(direction.add(camera.position));
  camera.rotateZ(MathUtils.degToRad(c.roll));
  camera.updateMatrixWorld();
  return camera;
}

export function photoViewport(
  rect: Pick<DOMRect,'left'|'bottom'|'width'|'height'>, canvas: { left:number; top:number; height:number },
) {
  return {x:rect.left-canvas.left,y:canvas.top+canvas.height-rect.bottom,width:rect.width,height:rect.height};
}
