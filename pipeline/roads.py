"""Illustrative road surfacing inside the mapped XPLAN corridors, in local metres."""
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial import Voronoi
from shapely import contains_xy
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import linemerge, substring, unary_union


ROUNDABOUTS_LOCAL = [
    (18.1, -117.6, 13.5, 7.5),
    (-125.5, 176.9, 13.0, 7.5),
    (30.8, 218.4, 13.0, 7.5),
    (-4.6, -417.6, 17.0, 9.5),
]
SIDEWALK = 2.4
CURB = 0.35


def lines(geom):
    if geom.is_empty:
        return []
    if geom.geom_type in ("LineString", "LinearRing"):
        return [geom]
    return [line for part in getattr(geom, "geoms", []) for line in lines(part)]


def road_surfaces(parcels):
    """Replace only the immediate junction interiors; preserve the approach widths."""
    corridor = unary_union(parcels).buffer(0.65).buffer(-0.65)
    planted, clear = [], []
    for x, n, outer, island in ROUNDABOUTS_LOCAL:
        center = Point(x, n)
        patch = center.buffer(outer + 8, quad_segs=72)
        arcs = lines(patch.boundary.intersection(corridor))
        if len(arcs) > 1:
            arcs = lines(linemerge(arcs))
        approaches = []
        for arc in arcs:
            a, b = np.array(arc.coords)[[0, -1]]
            if np.linalg.norm(a-b) < 3:
                continue
            # Preserve the parcel mouth at the cut. Run its two sides into
            # the circle and round the re-entrant curb corners below.
            shift = np.array(center.coords[0]) - (a+b)/2
            inner = shift * 0.73
            approaches.append(Polygon([*arc.coords, b+inner, a+inner]))
        if len(approaches) < 2:
            raise ValueError(f"No connected approaches at roundabout {x, n}")
        local = unary_union([center.buffer(outer + SIDEWALK, quad_segs=72), *approaches])
        joined = unary_union([corridor.difference(patch), local])
        neighborhood = patch.buffer(4)
        fillet = joined.intersection(neighborhood.buffer(5)).buffer(2.5).buffer(-2.5)
        corridor = joined.union(fillet.intersection(neighborhood))
        planted.append(center.buffer(island + CURB, quad_segs=48))
        clear.append(center.buffer(outer + 5))
    pavement = corridor.buffer(-SIDEWALK)
    return corridor, pavement.difference(unary_union(planted)), unary_union(clear)


def center_dashes(asphalt, exclusion):
    """Medial segments between opposing curb samples; avoid junction and island markings."""
    samples = []
    for ring in lines(asphalt.boundary):
        samples.extend(ring.interpolate(d).coords[0] for d in np.arange(0, ring.length, 2.5))
    points = np.unique(np.round(samples, 4), axis=0)
    vor = Voronoi(points)
    candidates = [(ij, ab) for ij, ab in zip(vor.ridge_vertices, vor.ridge_points)
                  if len(ij) == 2 and min(ij) >= 0]
    ends = vor.vertices[np.array([ij for ij, _ in candidates])]
    mid = ends.mean(axis=1)
    a, b = (points[np.array([ab[j] for _, ab in candidates])] - mid for j in (0, 1))
    radii = np.linalg.norm(a, axis=1)
    good = ((np.sum(a*b, axis=1) < -0.85*radii**2) & (radii > 3.2) & (radii < 10)
            & contains_xy(asphalt, mid[:, 0], mid[:, 1]))
    skeleton = linemerge([LineString(segment) for segment in ends[good]])
    for line in lines(skeleton.difference(exclusion)):
        if line.length > 10:
            for d in np.arange(1, line.length-2, 8):
                yield substring(line, d, min(d+2.7, line.length))


def paint_roads(image, surfaces, to_px, grain=None):
    corridor, asphalt, clear = surfaces
    for surface, base in ((corridor, (177, 174, 163)), (asphalt, (70, 72, 72))):
        mask = Image.new("L", image.size)
        brush = ImageDraw.Draw(mask)
        for poly in getattr(surface, "geoms", [surface]):
            brush.polygon(to_px(poly.exterior.coords), fill=255)
            for hole in poly.interiors:
                brush.polygon(to_px(hole.coords), fill=0)
        color = base if grain is None else Image.fromarray(
            (grain[:, :, None] + np.array(base, dtype=np.int16)).clip(0, 255).astype(np.uint8))
        image.paste(color, (0, 0, *image.size), mask)
    draw = ImageDraw.Draw(image, "RGBA")
    if grain is not None:  # Sub-metre lines are not resolvable on the regional texture.
        for poly in getattr(asphalt, "geoms", [asphalt]):
            draw.line(to_px(poly.exterior.coords), fill=(222, 220, 205, 200), width=1)
        for dash in center_dashes(asphalt, clear):
            draw.line(to_px(dash.coords), fill=(227, 223, 201, 185), width=1)
    for rx, rn, _, island in ROUNDABOUTS_LOCAL:
        for radius, color in ((island + CURB, (214, 206, 190)), (island, (96, 140, 74))):
            draw.polygon(to_px(Point(rx, rn).buffer(radius, quad_segs=12).exterior.coords), fill=color)
