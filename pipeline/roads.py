"""Illustrative road surfacing inside the mapped XPLAN corridors, in local metres."""
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial import Voronoi
from shapely import contains_xy
from shapely.affinity import affine_transform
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
APPROACH_BEARINGS = [(87, 154, 264), (0, 90, 177), (103, 275), (85, 173, 260)]


def crosswalk_layout(asphalt):
    """Illustrative zebra crossings, clipped to real carriageway edges.

    Bearings are from local east toward north. The south junction's short
    unconnected spur has no continuing approach or pedestrian destination.
    """
    stations = []
    for i, ((x, n, outer, _), bearings) in enumerate(zip(ROUNDABOUTS_LOCAL, APPROACH_BEARINGS)):
        for deg in bearings:
            if i == 3 and deg == 260:
                continue
            a = np.radians(deg)
            stations.append((f"junction-{i+1}-{deg}", x+(outer+9)*np.cos(a), n+(outer+9)*np.sin(a), a))
    stations += [("civic-801", -47, 133, np.radians(103)), ("civic-201", 23, -72, np.radians(87))]
    result = []
    for label, x, n, angle in stations:
        forward = np.array([np.cos(angle), np.sin(angle)])
        side = np.array([-forward[1], forward[0]])
        at = np.array([x, n])
        segment = LineString([at-18*side, at+18*side]).intersection(asphalt.buffer(-0.30))
        spans = [s for s in lines(segment) if s.distance(Point(at)) < 1 and 4.5 <= s.length < 24]
        if len(spans) != 1:
            raise ValueError(f"{label}: ambiguous or missing carriageway")
        center = np.array(spans[0].interpolate(.5, normalized=True).coords[0])
        half = spans[0].length/2

        def rectangle(across, width, length):
            c, s, f = center+across*side, side*(width/2), forward*(length/2)
            return Polygon([c-s-f, c+s-f, c+s+f, c-s+f])

        count = int((2*half-0.8)/1.0)
        bars = [rectangle(j-(count-1)/2, 0.5, 3.0).intersection(asphalt) for j in range(count)]
        result.append((label, rectangle(0, 2*half+5.4, 3.8), bars))
    return result


def parking_bays(parcels):
    """Two rows of illustrative 2.5 × 5 m spaces with the center aisle left free."""
    for lot in parcels:
        edge = np.diff(np.asarray(lot.minimum_rotated_rectangle.exterior.coords), axis=0)
        long = edge[np.argmax(np.linalg.norm(edge, axis=1))]
        ux, uy = long/np.linalg.norm(long)
        cx, cy = lot.centroid.coords[0]
        local = affine_transform(lot, [ux, uy, -uy, ux, -cx*ux-cy*uy, cx*uy-cy*ux])
        left, bottom, right, top = local.bounds
        inside = local.buffer(-0.45)
        for u in np.arange(left+2.5, right-1, 2.5):
            for v0, v1 in ((bottom+0.6, bottom+5.6), (top-5.6, top-0.6)):
                mark = LineString([(u,v0), (u,v1)])
                if inside.covers(mark):
                    yield affine_transform(mark, [ux, -uy, uy, ux, cx, cy])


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


def _paint_site_crossing(image, stripes, to_px):
    # At 3 pixels/metre PIL's inclusive integer polygon edges can completely
    # fill the gaps between 0.5 m stripes. Supersample only this small marking.
    rings = [np.asarray(to_px(p.exterior.coords)) for p in stripes]
    points = np.concatenate(rings)
    lo = np.floor(points.min(axis=0)).astype(int) - 1
    size = np.ceil(points.max(axis=0)).astype(int) + 2 - lo
    mask = Image.new("L", tuple(size * 4))
    brush = ImageDraw.Draw(mask)
    for ring in rings:
        brush.polygon([tuple(pt) for pt in ((ring - lo + 0.5)*4 - 0.5)], fill=255)
    image.paste((225, 222, 204), (*lo, *(lo+size)), mask.resize(tuple(size), Image.Resampling.BOX))


def paint_roads(image, surfaces, to_px, grain=None, *, parking=(), detailed=False):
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
    for lot in parking:
        draw.polygon(to_px(lot.exterior.coords), fill=(91, 94, 97))
    if grain is not None or detailed:  # Sub-metre lines are not resolvable on the regional texture.
        crosswalks = crosswalk_layout(asphalt)
        for poly in getattr(asphalt, "geoms", [asphalt]):
            draw.line(to_px(poly.exterior.coords), fill=(187, 186, 174), width=1)
        for dash in center_dashes(asphalt, unary_union([clear, *(band.buffer(1) for _, band, _ in crosswalks)])):
            draw.line(to_px(dash.coords), fill=(186, 184, 168), width=1)
        for _, _, stripes in crosswalks:
            if grain is not None:
                _paint_site_crossing(image, stripes, to_px)
            else:  # The stand-alone overlay is already drawn at double resolution.
                for stripe in stripes:
                    draw.polygon(to_px(stripe.exterior.coords), fill=(225, 222, 204))
        for line in parking_bays(parking):
            draw.line(to_px(line.coords), fill=(212, 211, 194), width=1)
    for rx, rn, _, island in ROUNDABOUTS_LOCAL:
        for radius, color in ((island + CURB, (214, 206, 190)), (island, (96, 140, 74))):
            draw.polygon(to_px(Point(rx, rn).buffer(radius, quad_segs=12).exterior.coords), fill=color)


def aerial_road_overlay(path, surfaces, parking):
    # One world-referenced mask for both meshes, including roads beyond the site cutout.
    xmin, ymin, xmax, ymax = unary_union([surfaces[0], *parking]).bounds
    step = 0.3
    x0, n0 = np.floor(np.array([xmin, ymin])/step-2)*step
    w, h = np.ceil((np.array([xmax, ymax])-[x0, n0])/step+2).astype(int)
    n1 = n0+h*step
    to_px = lambda coords: [((x-x0)*2/step-.5, (n1-n)*2/step-.5) for x, n in coords]
    img = Image.new("RGBA", (2*w, 2*h))
    paint_roads(img, surfaces, to_px, parking=parking, detailed=True)
    img.resize((w, h), Image.Resampling.BOX).save(path, format="WEBP", lossless=True, method=6)
    return {"bounds_local": [round(x0, 2), round(n0, 2), round(x0+w*step, 2), round(n1, 2)],
            "pixel_size_m": step, "size_px": [int(w), int(h)]}
