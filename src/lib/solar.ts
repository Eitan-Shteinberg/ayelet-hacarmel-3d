import SunCalc from 'suncalc';
import type { SeasonId } from '../types';

export const SITE_LAT = 32.7513;
export const SITE_LON = 34.9776;

export interface SolarPosition3D {
  /** Unit vector pointing FROM scene origin TOWARD the sun in Three.js Y-up coords (+X=East, -Z=North, +Y=Up) */
  direction: [number, number, number];
  /** Sun light position scaled to radius R */
  position: [number, number, number];
  altitudeDeg: number;
  azimuthCompassDeg: number; // 0=N, 90=E, 180=S, 270=W
  isDaylight: boolean;
  sunColor: string;
  sunIntensity: number;
  ambientIntensity: number;
  skyTopColor: string;
  skyHorizonColor: string;
}

const SEASON_DATES: Record<SeasonId, { month: number; day: number; utcOffsetHours: number }> = {
  summer: { month: 5, day: 21, utcOffsetHours: 3 },  // June 21 IDT (UTC+3)
  equinox: { month: 2, day: 21, utcOffsetHours: 2 }, // March 21 IST (UTC+2)
  winter: { month: 11, day: 21, utcOffsetHours: 2 }, // Dec 21 IST (UTC+2)
};

export function computeSolarPosition(
  season: SeasonId,
  localHour: number,
  radius = 850
): SolarPosition3D {
  const cfg = SEASON_DATES[season];
  const wholeH = Math.floor(localHour);
  const mins = Math.round((localHour - wholeH) * 60);
  // Construct UTC Date corresponding to Israel local time
  const utcDate = new Date(Date.UTC(2026, cfg.month, cfg.day, wholeH - cfg.utcOffsetHours, mins, 0));
  const pos = SunCalc.getPosition(utcDate, SITE_LAT, SITE_LON);

  const altRad = pos.altitude;
  // SunCalc azimuth is measured from South toward West (+pi/2 = West, 0 = South, -pi/2 = East)
  // Convert to compass azimuth from North clockwise: 0=N, 90=E, 180=S, 270=W
  const compassRad = pos.azimuth + Math.PI;
  const compassDeg = ((compassRad * 180) / Math.PI + 360) % 360;
  const altDeg = (altRad * 180) / Math.PI;

  // Three.js axes: +X = East, -Z = North, +Y = Up
  const cosAlt = Math.cos(Math.max(altRad, 0.03));
  const dx = cosAlt * Math.sin(compassRad); // East component
  const dz = -cosAlt * Math.cos(compassRad); // North is -Z
  const dy = Math.sin(Math.max(altRad, 0.03));

  const isDaylight = altDeg > 0.5;
  // Smooth golden-hour warmth near sunrise/sunset
  const warmT = Math.min(1, Math.max(0, (altDeg - 2) / 22));
  const sunIntensity = isDaylight ? 0.65 + 1.45 * Math.pow(warmT, 0.6) : 0.15;
  const ambientIntensity = isDaylight ? 0.42 + 0.32 * warmT : 0.22;

  const sunColor = !isDaylight
    ? '#8ea4d2'
    : warmT < 0.35
      ? '#ffb36b'
      : warmT < 0.7
        ? '#ffe4b8'
        : '#fff8ec';

  const skyTopColor = !isDaylight ? '#101c38' : warmT < 0.35 ? '#3b5888' : '#3a7bd5';
  const skyHorizonColor = !isDaylight ? '#243456' : warmT < 0.35 ? '#f5b07e' : '#cfe5f7';

  return {
    direction: [dx, dy, dz],
    position: [dx * radius, dy * radius, dz * radius],
    altitudeDeg: Math.round(altDeg * 10) / 10,
    azimuthCompassDeg: Math.round(compassDeg * 10) / 10,
    isDaylight,
    sunColor,
    sunIntensity,
    ambientIntensity,
    skyTopColor,
    skyHorizonColor,
  };
}

export function formatHour(hour: number): string {
  const h = Math.floor(hour);
  const m = Math.round((hour - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
