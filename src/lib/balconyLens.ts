export const BALCONY_LENS = { min: 28, normal: 46, max: 56 } as const;

export function clampBalconyFov(fov: number) {
  return Math.max(BALCONY_LENS.min, Math.min(BALCONY_LENS.max, fov));
}

/** Magnification changes focal length, not viewing direction or the modeled eye. */
export function magnifyBalcony(fov: number, factor: number) {
  return clampBalconyFov(360 / Math.PI * Math.atan(Math.tan(fov * Math.PI / 360) / factor));
}
