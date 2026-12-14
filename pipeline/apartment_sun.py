"""Geometric sun at the deck eye, not irradiance. Local study dates match src/lib/solar.ts."""
from datetime import datetime, timedelta, timezone
from math import asin, atan2, cos, degrees, radians, sin, tan

import numpy as np
from scipy.spatial import cKDTree

from city_sightline_audit import UNIT_BOX, _world, face_intersections


SITE_LAT, SITE_LON = 32.7513, 34.9776
# Asia/Jerusalem on these two dates (the Windows pipeline need not install an IANA database).
MIDNIGHT = {k: datetime(2026, month, 21, tzinfo=timezone(timedelta(hours=offset)))
            for k, month, offset in (("summer", 6, 3), ("winter", 12, 2))}


def solar_angles(season, quarter):
    """SunCalc's low-order solar ephemeris; return geometric altitude and clockwise compass azimuth."""
    instant = MIDNIGHT[season] + timedelta(minutes=15 * quarter)
    days = instant.timestamp() / 86400 + 2440587.5 - 2451545
    anomaly = radians(357.5291 + .98560028 * days)
    centre = 1.9148*sin(anomaly) + .0200*sin(2*anomaly) + .0003*sin(3*anomaly)
    longitude = anomaly + radians(centre + 102.9372 + 180)
    tilt, lat = radians(23.4397), radians(SITE_LAT)
    dec = asin(sin(longitude)*sin(tilt))
    ra = atan2(sin(longitude)*cos(tilt), cos(longitude))
    hour = radians(280.16 + 360.9856235*days + SITE_LON) - ra
    alt = asin(sin(lat)*sin(dec) + cos(lat)*cos(dec)*cos(hour))
    az = atan2(sin(hour), cos(hour)*sin(lat) - tan(dec)*cos(lat))
    return degrees(alt), (degrees(az) + 180) % 360


def sun_samples(season):
    """All eligible quarter-hour instants, including outside the displayed half-hour mask."""
    samples = []
    for q in range(96):
        alt, az = solar_angles(season, q)
        if alt <= .5:
            continue
        h, a = radians(alt), radians(az)
        direction = np.array([cos(h)*sin(a), sin(h), -cos(h)*cos(a)])
        bit = 1 << ((q-24)//2) if 24 <= q < 80 and q % 2 == 0 else 0
        samples.append((q, direction, bit))
    return samples


SAMPLES = {s: sun_samples(s) for s in MIDNIGHT}


class SolarIndex:
    """Exact two-sided triangles, clustered in a bounding-volume hierarchy. No horizon bins/LOD.

    Rays from different decks at the same study instant are parallel. Traverse them in bounded
    packets, retaining every overlapping box down to its actual triangles. The KD order only
    groups faces: bounds enclose all three vertices, not just the centroid (even for terrain).
    """

    LEAF = 12
    PACKET = 64

    def __init__(self, triangles, owners=None):
        triangles = np.asarray(triangles, dtype=np.float64)
        order = cKDTree(triangles.mean(axis=1), leafsize=self.LEAF).indices
        tri = triangles[order]
        self.owners = None if owners is None else np.asarray(owners)[order]
        self.a = tri[:, 0].copy()
        self.e1, self.e2 = tri[:, 1] - self.a, tri[:, 2] - self.a
        starts = np.arange(0, len(tri), self.LEAF)
        lo = np.minimum.reduceat(tri.min(axis=1), starts, axis=0)
        hi = np.maximum.reduceat(tri.max(axis=1), starts, axis=0)
        levels = [(lo, hi)]
        while len(lo) > 1:
            starts = np.arange(0, len(lo), 2)
            lo, hi = np.minimum.reduceat(lo, starts, axis=0), np.maximum.reduceat(hi, starts, axis=0)
            levels.append((lo, hi))
        self.levels = levels[::-1]

    def _packet(self, origins, direction):
        ray = np.arange(len(origins))
        node = np.zeros(len(ray), dtype=np.intp)
        blocked = np.zeros(len(ray), dtype=bool)
        for depth, (lo, hi) in enumerate(self.levels):
            if depth:
                # Each parent has two consecutive children, except the rightmost odd one.
                right = node*2+1
                has_right = right < len(lo)
                node = np.r_[right-1, right[has_right]]
                ray = np.r_[ray, ray[has_right]]
            enter, exit_ = np.full(len(ray), .01), np.full(len(ray), np.inf)
            for axis, d in enumerate(direction):
                x = origins[ray, axis]
                if abs(d) < 1e-14:
                    exit_[(x < lo[node, axis]) | (x > hi[node, axis])] = -1
                else:
                    low, high = ((lo, hi) if d > 0 else (hi, lo))
                    np.maximum(enter, (low[node, axis]-x)/d, out=enter)
                    np.minimum(exit_, (high[node, axis]-x)/d, out=exit_)
            keep = enter <= exit_
            if not keep.any():
                return blocked
            node, ray = node[keep], ray[keep]
        face = (node[:, None]*self.LEAF + np.arange(self.LEAF)).ravel()
        ray = np.repeat(ray, self.LEAF)
        valid = face < len(self.a)
        face, ray = face[valid], ray[valid]
        _, hit = face_intersections(direction, origins[ray]-self.a[face], self.e1[face], self.e2[face], np.inf)
        blocked[ray[hit]] = True
        return blocked

    def blocked(self, origins, direction):
        origins = np.asarray(origins, dtype=float)
        return np.concatenate([self._packet(origins[i:i+self.PACKET], direction)
                               for i in range(0, len(origins), self.PACKET)])


def pergola_beams(v):
    """Local boxes from the renderer's pergolaBeams; cross-language fixture checks all dimensions."""
    if v["kind"] != "unit_slab" or not v.get("has_pergola") or "balcony_u0" not in v or "balcony_u1" not in v:
        return []
    du, dv, vc = v["balcony_u1"]-v["balcony_u0"], v["v1"]-v["v0"], (v["v1"]+v["v0"])/2
    if du <= .5:
        return []
    u, y = v["u0"], v["y1"] if v.get("y1") is not None else v["y0"]+3
    return [(u-du*.72, y-.1, vc, .14, .16, dv*.86),
            *((u-du*.36, y-.1, vc+sf*dv, du*.74, .16, .14) for sf in (-.43, .43)),
            *((u-du*lf, y-.08, vc, .1, .1, dv*.84) for lf in (.16, .34, .52, .68))]


def pergola_triangles(groups):
    world = []
    for plots in groups.values():
        for plot in plots:
            for b in plot["buildings"]:
                boxes = [UNIT_BOX*np.maximum([w,h,d], .02)+[u,y,-v] for vol in b["volumes"]
                         for u,y,v,w,h,d in pergola_beams(vol)]
                if boxes:
                    cx, cn = b["center_local"]
                    world.append(_world(np.concatenate(boxes), [cx,0,-cn], b["angle_rad"]))
    return np.concatenate(world) if world else np.empty((0,3,3))


def solar_exposure(index, eyes, samples, beams=None):
    """Both alternatives cast the same ray from the same eye. A beam can remove light, never add it."""
    eyes = np.asarray(eyes)
    baseline = np.zeros((len(eyes), 96), dtype=bool)
    with_beams = baseline.copy()
    for q, direction, _ in samples:
        lit = baseline[:, q] = ~index.blocked(eyes, direction)
        if beams is not None and lit.any():
            with_beams[lit, q] = ~beams.blocked(eyes[lit], direction)
        else:
            with_beams[:, q] = lit
    return baseline, with_beams


def legacy_solar(exposure):
    return exposure.sum(axis=1), exposure[:, 24:80:2].astype(np.int32) @ (1 << np.arange(28))


def sunlight(index, eyes, samples):
    return legacy_solar(solar_exposure(index, eyes, samples)[0])
