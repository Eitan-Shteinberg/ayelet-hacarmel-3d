"""Local ITM traces digitized from the 1:2000 key plan on 4_3.pdf.

The blue-line registration is approximate (~1 m median boundary residual).
N = intercept + slope * E. Elevations are the printed road levels, not
surveyed intersection coordinates or a longitudinal engineering profile.
"""
from shapely.geometry import LineString, shape

TRACES = {3: (136.3, -0.0020), 4: (52.6, -0.0412),
          5: (-49.2, -0.0363), 6: (-246.7, -0.1334)}
ROAD_LEVELS = {
    "501": {3: 84.50, 4: 89.30, 5: 93.60},  # Street 5
    "502": {3: 111.30, 4: 105.30, 5: 100.80, 6: 94.85},  # Street 3
}


def section_line(section):
    n, slope = TRACES[section]
    return LineString([(x, n + slope * x) for x in (-140, 170)])


def road_controls(cells):
    parcels = {c["num"]: shape(c["geometry_local"]) for c in cells if c["num"] in ROAD_LEVELS}
    out = []
    for cell, levels in ROAD_LEVELS.items():
        for section, level in levels.items():
            crossing = section_line(section).intersection(parcels[cell])
            if crossing.geom_type != "LineString" or not 10 < crossing.length < 25:
                raise ValueError(f"Ambiguous road crossing: section {section}, XPLAN cell {cell}")
            point = crossing.interpolate(0.5, normalized=True)
            out.append(dict(cell=cell, section=section, x=round(point.x, 2),
                            n=round(point.y, 2), elevation_m=level))
    return out
