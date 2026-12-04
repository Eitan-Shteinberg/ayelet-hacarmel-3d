import type { CameraActionType, NavigationAction } from '../types';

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
