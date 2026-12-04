import type { CameraActionType, CameraPresetId, NavigationAction, TravelPace } from '../types';

export const presetPace = (preset: CameraPresetId): TravelPace =>
  preset === 'street3_eye' || preset === 'street5_eye' ? 'walk' : 'fly';

export function horizontalSpeed(pace: TravelPace, altitude: number, range: number) {
  if (pace === 'walk') return 1.8;
  const height = Math.max(0, altitude);
  // A distant orbit target shouldn't turn a street-level flyover into a sprint.
  return Math.min(340, 12 + height * 0.9 + Math.min(range, height * 3) * 0.22);
}

export const NAV_HOLD_MS = 200;
export const NAV_BINDINGS = {
  forward: { key: 'W', axis: 'forward', sign: 1 },
  back: { key: 'S', axis: 'forward', sign: -1 },
  right: { key: 'D', axis: 'strafe', sign: 1 },
  left: { key: 'A', axis: 'strafe', sign: -1 },
  rotateLeft: { key: 'Q', axis: 'yaw', sign: 1 },
  rotateRight: { key: 'E', axis: 'yaw', sign: -1 },
  altitudeUp: { key: 'R', axis: 'lift', sign: 1 },
  altitudeDown: { key: 'F', axis: 'lift', sign: -1 },
} as const satisfies Record<NavigationAction, { key: string; axis: string; sign: -1 | 1 }>;

export const isNavigationAction = (action: CameraActionType): action is NavigationAction => action in NAV_BINDINGS;
