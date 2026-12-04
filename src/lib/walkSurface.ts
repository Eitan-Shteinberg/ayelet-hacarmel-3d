import { Vector3 } from 'three';
import type { TerrainElevationIndex } from './terrainCollision';

/** The final clearance guard clips this downward allowance to the new footprint's floor.
 * Cap descent at steps/seams; continue following after a drop only from our last eye. */
export class WalkSurface {
  private readonly lastEye = new Vector3();
  private surface: TerrainElevationIndex | null = null;
  private settling = false;

  descent(index: TerrainElevationIndex, eye: Vector3, pivot: Vector3, radius: number, dt: number, moving: boolean) {
    const continued = index === this.surface && this.lastEye.distanceToSquared(eye) < 1e-10;
    const grounded = moving ? continued || eye.y <= index.cameraFloor(eye, pivot, radius) + .02 : continued && this.settling;
    return index.ready && grounded ? -6 * dt : 0;
  }

  finish(index: TerrainElevationIndex, eye: Vector3, requested: number, applied: number) {
    this.surface = requested ? index : null;
    if (requested) this.lastEye.copy(eye);
    this.settling = requested < 0 && applied <= requested + 1e-8;
  }
}
