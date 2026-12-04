/** A single viewpoint in scene metres (east, ASL, south), with vertical FOV in degrees. */
export interface CameraPose {
  eye: [number, number, number];
  target: [number, number, number];
  fov: number;
  /** World-space screen up, only needed for a rolled/custom orbit basis. */
  up?: [number, number, number];
}

// Covers the regional terrain, the Carmel crest and an orbit outside their edges.
const WORLD_LIMIT = 10000;
// Includes the telephoto western reference, without accepting singular projections.
export const POSE_FOV = { min: 5, max: 100 } as const;
const point = (p: unknown): p is CameraPose['eye'] => Array.isArray(p) && p.length === 3 &&
  p.every(Number.isFinite) && Math.abs(p[0]) <= WORLD_LIMIT && Math.abs(p[2]) <= WORLD_LIMIT &&
  p[1] >= -1700 && p[1] <= 3100;

export function validCameraPose(p: CameraPose) {
  if (!point(p.eye) || !point(p.target) || !Number.isFinite(p.fov) || p.fov < POSE_FOV.min ||
      p.fov > POSE_FOV.max || p.eye[1] < -1 || p.eye[1] > 1400) return false;
  const distance = Math.hypot(...p.eye.map((v, i) => v - p.target[i]));
  if (distance < 0.1 || distance > 1650.05) return false;
  if (p.up === undefined) return true;
  if (!Array.isArray(p.up) || p.up.length !== 3 || !p.up.every(Number.isFinite) ||
      Math.abs(Math.hypot(...p.up) - 1) > .001) return false;
  const alongGaze = p.up.reduce((sum,v,i) => sum + v*(p.target[i]-p.eye[i]),0);
  // The two millimetre-rounded endpoints can perturb a very short balcony gaze.
  return Math.abs(alongGaze) <= .002 + distance*.001;
}

export function encodeCameraPose(p: CameraPose): string | undefined {
  if (!validCameraPose(p)) return;
  // Millimetres retain heading even for the half-metre balcony pivot.
  const fields = [...p.eye, ...p.target, p.fov].map(v => Number(v.toFixed(3)));
  if (p.up) fields.push(...p.up.map(v => Number(v.toFixed(4))));
  return fields.join(',');
}

export function decodeCameraPose(raw: string | null): CameraPose | undefined {
  if (!raw || raw.length > 125) return;
  const fields = raw.split(',');
  if ((fields.length !== 7 && fields.length !== 10) || !fields.every(v => /^-?\d{1,5}(?:\.\d{1,4})?$/.test(v))) return;
  const [x,y,z,tx,ty,tz,fov,ux,uy,uz] = fields.map(Number);
  const pose: CameraPose = { eye:[x,y,z], target:[tx,ty,tz], fov };
  if (fields.length === 10) pose.up = [ux,uy,uz];
  return validCameraPose(pose) ? pose : undefined;
}

interface PoseControls {
  read(): CameraPose | null;
  apply(pose: CameraPose): boolean;
}
let live: PoseControls | null = null;

export function registerCameraPose(controls: PoseControls) {
  live = controls;
  return () => { if (live === controls) live = null; };
}

/** Snapshot or align only on an explicit action; never record a trail of camera motion. */
export function readCameraPose(): CameraPose | null {
  const p = live?.read();
  return p && validCameraPose(p) ? p : null;
}
export function applyCameraPose(p: CameraPose): boolean {
  return validCameraPose(p) && !!live?.apply(p);
}
