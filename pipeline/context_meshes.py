"""Illustrative neighborhood envelopes in local ITM metres; glTF is X=east, Y=ASL, Z=-north."""
from __future__ import annotations

from collections import defaultdict
import math

import numpy as np
import pymupdf
import shapely
from shapely.geometry import LineString, Point, Polygon, shape
import trimesh
from trimesh.visual import TextureVisuals
from trimesh.visual.material import PBRMaterial


# sRGB fallback tints, roughness, metallic. The viewer layers shared metre-UV maps
# on these opaque glTF materials; no duplicate images in the three GLBs.
FINISHES = {
    "neighbor-plaster": ("#d5d9d8", .86, 0),
    "neighbor-glazing": ("#778a94", .34, .12),
    "terrace-slab": ("#dddcd4", .82, 0),
    "vault-metal": ("#afb9c2", .62, .18),
    "foundation-ashlar": ("#bfc4bf", .91, 0),
    "civic-ashlar": ("#f0e9da", .84, 0),
    "civic-roof": ("#cccac2", .91, 0),
    "civic-glazing": ("#708d96", .32, .12),
    "arcade-storefront": ("#455b62", .38, .08),
    "arcade-pier": ("#e5e2d6", .85, 0),
    "teal-trim": ("#407d7b", .55, .18),
    "retaining-ashlar": ("#f4ede0", .94, 0),
    "limestone-coping": ("#d7cdb9", .87, 0),
}
REGISTRY_8391 = ("https://data.gov.il/api/3/action/datastore_search?"
                 "resource_id=7f467a30-58cd-44b5-86f0-d570cc7d25ad&filters=%7B%22project_id%22%3A8391%7D")
TAKANON = "https://apps.land.gov.il/IturTabotData/takanonim/haifa/3050783.pdf"


class Batch:
    """One draw call per finish, regardless of the number of plots/facade bays."""
    def __init__(self):
        self.parts = defaultdict(lambda: ([], [], []))
        self.vault_normals = []
        self.spans = defaultdict(dict)
        self.label = ""

    def face(self, finish, pts, uv=None, normals=None):
        p = np.asarray(pts, dtype=np.float64)  # ENH order has positive determinant in Three.js
        if finish == "vault-metal":
            if normals is None:
                flat = np.cross(p[1]-p[0], p[2]-p[0])
                normals = [flat/np.linalg.norm(flat)]*len(p)
            self.vault_normals.extend((x, h, -n) for x, n, h in normals)
        if uv is None:
            normal = np.cross(p[1] - p[0], p[2] - p[0])
            if abs(normal[2]) < .5 * np.linalg.norm(normal):
                edge = p[1, :2] - p[0, :2]
                edge /= np.linalg.norm(edge)
                uv = np.column_stack((p[:, :2] @ edge, p[:, 2]))
            else:
                uv = p[:, :2]
        xyz, coords, faces = self.parts[finish]
        start = len(xyz)
        xyz.extend((x, h, -n) for x, n, h in p)
        coords.extend(uv)
        faces.extend((start, start + i, start + i + 1) for i in range(1, len(p)-1))
        self.spans[finish].setdefault(self.label, [start, start])[1] = len(xyz)

    def wall(self, finish, a, b, low, high, phase=0):
        length = math.dist(a, b)
        self.face(finish, [(*a, low), (*b, low), (*b, high), (*a, high)],
                  [(phase, low), (phase + length, low), (phase + length, high), (phase, high)])

    def caps(self, finish, ring, lo, hi):
        g = Polygon(ring)
        faces = ([ring] if len(ring) == 4 and g.convex_hull.area - g.area < 1e-6 else
                 [list(shapely.orient_polygons(t).exterior.coords)[:-1]
                  for t in shapely.constrained_delaunay_triangles(g).geoms])
        for face in faces:
            self.face(finish, [(*p, lo) for p in face[::-1]])
            self.face(finish, [(*p, hi) for p in face])

    def solid(self, finish, ring, lo, hi):
        phase = 0.
        for a, b in edges(ring):
            self.wall(finish, a, b, lo, hi, phase)
            phase += math.dist(a, b)
        self.caps(finish, ring, lo, hi)

    def scene(self):
        scene = trimesh.Scene()
        for finish, (xyz, uv, faces) in self.parts.items():
            rgb, rough, metal = FINISHES[finish]
            rgb = np.array([int(rgb[i:i+2], 16)/255 for i in (1, 3, 5)])
            linear = np.where(rgb <= .04045, rgb/12.92, ((rgb+.055)/1.055)**2.4)
            mat = PBRMaterial(name=finish, baseColorFactor=[*linear, 1.], alphaMode="OPAQUE",
                              roughnessFactor=rough, metallicFactor=metal)
            # A 7.8 mm grid is finer than the registered source and makes repeated
            # coordinates compressible. Weld per plot, retaining real UV seams.
            xyz = np.rint(np.asarray(xyz)*128)/128
            textured = finish in ("neighbor-plaster", "foundation-ashlar", "terrace-slab", "vault-metal",
                                  "civic-ashlar", "arcade-pier", "retaining-ashlar")
            data = np.column_stack((xyz, np.rint(np.vstack(uv)*128)/128)) if textured else xyz
            if finish == "vault-metal":
                data = np.column_stack((data, self.vault_normals))
            lookup = np.empty(len(data), dtype=np.int32)
            arrays, ranges, offset = [], {}, 0
            for label, (lo, hi) in self.spans[finish].items():
                _, first, inverse = np.unique(data[lo:hi], axis=0, return_index=True, return_inverse=True)
                order = first.argsort()
                arrays.append(data[lo+first[order]])
                lookup[lo:hi] = offset + order.argsort()[inverse]
                ranges[label] = [offset, offset + len(order)]
                offset += len(order)
            data = np.vstack(arrays)
            visual = TextureVisuals(uv=data[:, 3:5] if textured else None, material=mat)
            m = trimesh.Trimesh(data[:, :3], lookup[faces], process=False, visual=visual,
                                vertex_normals=data[:, 5:] if finish == "vault-metal" else None)
            m.metadata["vertex_ranges"] = ranges
            scene.add_geometry(m, geom_name=finish, node_name=finish)
        return scene


def edges(ring):
    return zip(ring, np.roll(ring, -1, axis=0))


def ring_of(poly):
    return np.array(shapely.orient_polygons(poly).exterior.coords[:-1])


def facade(batch, ring, floor, ceiling, finish, glazing, civic=False):
    """Openings are holes in the wall, with real reveals and opaque panes behind them."""
    head, sill = ceiling - .48, floor + (.9 if civic else .72)
    depth = .34 if civic else .30
    phase = 0.
    for a, b in edges(ring):
        length = math.dist(a, b)
        if length < 3.2:
            batch.wall(finish, a, b, floor, ceiling, phase)
        else:
            tangent = (b-a)/length
            inset = np.array([-tangent[1], tangent[0]])*depth
            batch.wall(finish, a, b, floor, sill, phase)
            batch.wall(finish, a, b, head, ceiling, phase)
            bays = max(1, round(length/(5.2 if civic else 6.8)))
            previous = 0.
            for i in range(bays):
                l = (i + .16)*length/bays
                r = (i + .84)*length/bays
                p, q = a+tangent*l, a+tangent*r
                batch.wall(finish, a+tangent*previous, p, sill, head, phase+previous)
                batch.wall(finish, p, p+inset, sill, head)
                batch.wall(glazing, p+inset, q+inset, sill, head)
                batch.wall(finish, q+inset, q, sill, head)
                batch.face(finish, [(*p, sill), (*q, sill), (*(q+inset), sill), (*(p+inset), sill)])
                batch.face(finish, [(*(p+inset), head), (*(q+inset), head), (*q, head), (*p, head)])
                previous = r
            batch.wall(finish, a+tangent*previous, b, sill, head, phase+previous)
        phase += length
    batch.caps(finish, ring, floor, ceiling)


def sample_boundary(poly, terrain, spacing=2.):
    ring = ring_of(poly)
    return [terrain.proposed(*p) for a, b in edges(ring)
            for p in np.linspace(a, b, max(1, math.ceil(math.dist(a, b)/spacing)), endpoint=False)]


def residential(cell, cad, terrain, batch):
    poly = shape(cell["geometry_local"])
    origin = np.array(poly.centroid.coords[0])
    rad = math.radians(cell["ew_angle_deg"])
    c, s = math.cos(rad), math.sin(rad)
    frame = np.array([[c, s], [-s, c]])

    def rect(l, r, a, b):
        return np.array([(l, a), (r, a), (r, b), (l, b)]) @ frame + origin

    rights, num = cell["rights"], cell["num"]
    uppers = rights["step_dir"] == "UP"
    filing_envelope = cell["group"] == "shay_hai_2421" or num == "12"
    n = 8 if filing_envelope or uppers else rights["units_per_bldg"]//(1 if num == "2" else 2)
    items = [(np.array(p["ring"]) - origin) @ frame.T for p in cad["union_polys"]]
    if rights["buildings_illustrated"] == 2:
        split = np.median([p[:, 1].mean() for p in items])
        clusters = [[p for p in items if (p[:, 1].mean() <= split) == side] for side in (True, False)]
    else:
        clusters = [items]
    models = []
    for i, cluster in enumerate(clusters):
        batch.label = f"{num}:{i+1}"
        p = np.concatenate(cluster)
        (west, south), (east, north) = p.min(axis=0), p.max(axis=0)
        depth, mid = east-west, (north+south)/2
        bands = [(south, mid-1.6), (mid+1.6, north)] if uppers else [(south, north)]
        ground = terrain.proposed(*(np.array([west, mid]) @ frame + origin))
        # A regular parking floor is counted only in the non-filing UP prototypes.
        datum = ground + .30
        floor0 = datum + (3. if uppers and not filing_envelope else 0.)
        for a, b in bands:
            # Sample the entire skirt, including downhill corners, not only its centre.
            basement = min(sample_boundary(Polygon(rect(west-1.8, east, a, b)), terrain)) - .8
            previous = west-1.76
            for f in range(n):
                t = f/(n-1)
                u0 = west + (.52 if uppers else .40)*t*depth
                u1 = west + ((.48 + .52*t) if uppers else (.55 + .45*t))*depth
                y = floor0 + f*3.1
                batch.solid("foundation-ashlar", rect(previous, u1, a, b), basement, y-.20)
                # Bedding up to the underside of the overlying floor; no daylight at rear steps.
                batch.solid("terrace-slab", rect(previous, u1, a, b), y-.20, y)
                facade(batch, rect(u0, u1, a, b), y, y+3.1, "neighbor-plaster", "neighbor-glazing")
                if f:
                    batch.solid("terrace-slab", rect(u0-1.76, u0, a, b), y-.20, y)
                previous = u1
            eave = floor0 + n*3.1
            # A shallow barrel with a genuine curved crown and closed gables, not a flat top slab.
            us = np.linspace(u0-.12, u1+.12, 11)
            theta = np.linspace(0, math.pi, len(us))
            hs = eave + .12 + 2.0*np.sin(theta)
            slope = 2*math.pi/(us[-1]-us[0])*np.cos(theta)
            normals = np.column_stack((-c*slope, -s*slope, np.ones_like(slope)))
            normals /= np.linalg.norm(normals, axis=1)[:, None]
            for j in range(len(us)-1):
                ring = rect(us[j], us[j+1], a, b)
                heights = [hs[j], hs[j+1], hs[j+1], hs[j]]
                batch.face("vault-metal", [(*pt, h) for pt, h in zip(ring, heights)], ring,
                           normals[[j, j+1, j+1, j]])
                batch.face("vault-metal", [(*pt, eave) for pt in ring[::-1]])
                for k, l in [(0, 1), (2, 3)]:
                    batch.face("vault-metal", [(*ring[k], eave), (*ring[l], eave),
                                               (*ring[l], heights[l]), (*ring[k], heights[k])])
            for k, l in [(1, 2), (3, 0)]:
                ring = rect(us[0], us[-1], a, b)
                batch.wall("vault-metal", ring[k], ring[l], eave, eave+.12)
        models.append({"id": batch.label, "datum_asl_m": round(datum, 3), "first_floor_asl_m": round(floor0, 3),
                       "residential_floors": n, "floors_above_datum": n + int(floor0 > datum),
                       "roof_peak_asl_m": round(eave+2.12, 3)})
    return models


def civic_outline(layout_pdf, fit, parcel):
    """Recover 4_1's light-gray fill. One PDF drawing can contain *multiple*
    closed triangles; connecting their subpaths drops alternating half-trapezoids."""
    sc = fit["scale_m_per_pt"]
    a = math.radians(fit["rotation_deg"])
    c, s = sc*math.cos(a), sc*math.sin(a)

    def xy(pt):
        x, y = pt
        return fit["tx_m"] + c*x + s*y, fit["ty_m"] + s*x - c*y

    polys = []
    with pymupdf.open(layout_pdf) as doc:
        for path in doc[0].get_cdrawings():
            if tuple(round(v, 2) for v in (path.get("fill") or ())) != (.73, .73, .73):
                continue
            x0, y0, x1, y1 = path["rect"]
            if not parcel.covers(Point(xy(((x0+x1)/2, (y0+y1)/2)))):
                continue
            pts = []
            for op, *args in path["items"]:
                if op != "l":
                    continue
                start, end = args
                if not pts or start != pts[-1]:
                    if len(pts) >= 3:
                        polys.append(Polygon(list(map(xy, pts))))
                    pts = [start]
                pts.append(end)
                if end == pts[0] and len(pts) >= 4:
                    polys.append(Polygon(list(map(xy, pts))))
                    pts = []
            if len(pts) >= 3:
                polys.append(Polygon(list(map(xy, pts))))
    g = shapely.union_all(polys, grid_size=.005)
    # Close sub-lineweight gaps; simplify the sampled curves without convexifying the plaza.
    g = g.buffer(.06, join_style="mitre").buffer(-.06, join_style="mitre").simplify(.22)
    if not isinstance(g, Polygon) or g.interiors or g.area < 1000:
        raise ValueError("Could not recover contiguous 801 CAD outline")
    return g


def civic(cell, footprint, terrain, batch):
    num = cell["num"]
    batch.label = num
    ring = ring_of(footprint)
    grades = sample_boundary(footprint, terrain)
    if num == "801":
        # The inside of the boomerang faces the entrance court. Recess just that
        # frontage: §4.3.2 allows an arcade OR cover, at least 3 m deep here.
        pockets = footprint.convex_hull.difference(footprint)
        court = max(shapely.get_parts(pockets), key=lambda p: p.area)
        front = shapely.line_merge(shapely.union_all([LineString([a, b]) for a, b in edges(ring)
                                                     if court.distance(Point((a+b)/2)) < .01]))
        if front.geom_type != "LineString":
            raise ValueError("Expected a continuous inner frontage at plot 801")
        # A symmetric buffer clipped to the footprint also handles either line winding.
        back = footprint.difference(front.buffer(3., cap_style="flat", join_style="mitre"))
        if back.geom_type != "Polygon":
            raise ValueError("Arcade interrupts the commercial floor plate")
        stations = []
        for a, b in zip(np.array(front.coords)[:-1], np.array(front.coords)[1:]):
            length = math.dist(a, b)
            t = (b-a)/length
            inward = np.array([-t[1], t[0]])
            if not footprint.covers(Point((a+b)/2+inward*.4)):
                inward *= -1
            bays = max(1, math.ceil(length/5.5))
            for f in (np.arange(bays)+.5)/bays:
                p = a+(b-a)*f + inward*.45
                corners = np.array([p-.24*t-.26*inward, p+.24*t-.26*inward,
                                    p+.24*t+.26*inward, p-.24*t+.26*inward])
                stations.append(ring_of(Polygon(corners)))
        datum = min(grades)
        soffit = max(terrain.proposed(p.x, p.y)
                     for p in [front.interpolate(s) for s in np.linspace(0, front.length, 60)]) + 3.35
        store = ring_of(back)
        batch.caps("arcade-storefront", store, datum-.75, soffit)
        for a, b in edges(store):
            mid = (a+b)/2
            arcade_side = abs(front.distance(Point(mid))-3.) < .06
            batch.wall("arcade-storefront" if arcade_side else "civic-ashlar", a, b, datum-.75, soffit)
            if arcade_side:
                # Shallow bronze/teal storefront frames behind the outer row of stone piers.
                length = math.dist(a, b)
                tangent = (b-a)/length
                offset = np.array([tangent[1], -tangent[0]])*.035
                for f in np.linspace(0, 1, math.ceil(length/3.2)+1)[1:-1]:
                    p = a+(b-a)*f
                    batch.wall("teal-trim", p-.04*tangent+offset, p+.04*tangent+offset, datum-.70, soffit)
        for pier in stations:
            batch.solid("arcade-pier", pier, min(terrain.proposed(*p) for p in pier)-.50, soffit)
        batch.solid("civic-ashlar", ring, soffit, soffit+.36)
        batch.solid("teal-trim", ring, soffit+.36, soffit+.51)
        floor = soffit+.51
        for _ in range(2):
            facade(batch, ring, floor, floor+3.2, "civic-ashlar", "civic-glazing", civic=True)
            floor += 3.2
        extra = {"arcade_depth_m": 3., "pier_count": len(stations), "soffit_asl_m": round(soffit, 3),
                 "frontage_en": np.round(front.coords, 3).tolist(),
                 "basis": "Takanon §4.3.2: cover ≥3 m toward entrance square. Frontage, piers, bays and levels illustrative."}
    else:
        datum = float(np.median(grades)) + .15
        batch.solid("foundation-ashlar", ring, min(grades)-.60, datum)
        floor = datum
        for _ in range(3):
            facade(batch, ring, floor, floor+3.3, "civic-ashlar", "civic-glazing", civic=True)
            floor += 3.3
        extra = {"basis": "Guiding CAD wedge; kindergarten is one allowed use (§4.4.1), not a final program."}
    cap = ring_of(footprint.buffer(.12, join_style="mitre"))
    for a, b in edges(cap):
        batch.wall("teal-trim", a, b, floor, floor+.16)
    batch.caps("civic-roof", cap, floor, floor+.16)
    return dict(extra, datum_asl_m=round(datum, 3), roof_peak_asl_m=round(floor+.16, 3),
                footprint_m2=round(footprint.area, 1), source_url=TAKANON)


def build_context(cells, cad_plots, terrain, layout_pdf, fit):
    planned, public, summaries = Batch(), Batch(), []
    for cell in cells:
        num, group = cell["num"], cell["group"]
        if group not in ("shay_hai_2421", "shay_hai_2477", "other_residential", "commercial_public", "public_institution"):
            continue
        parcel = shape(cell["geometry_local"])
        cad = cad_plots[num]
        if num in ("201", "801"):
            foot = (civic_outline(layout_pdf, fit, parcel) if num == "801" else
                    shapely.union_all([Polygon(x["ring"]) for x in cad["union_polys"]]))
            info = civic(cell, foot, terrain, public)
            center = foot.centroid
            peak = info["roof_peak_asl_m"]
            extra = {"civic_model": info, "units": 0, "max_floors": 5, "max_height_m": 22 if num == "801" else 20,
                     "prototype": "Civic/Commercial (CAD)" if num == "801" else "Kindergarten/Civic (CAD)"}
        else:
            models = residential(cell, cad, terrain, planned)
            peak = max(m["roof_peak_asl_m"] for m in models)
            center = parcel.centroid
            extra = {k: cell["rights"][k] for k in ("units", "max_floors", "max_height_m", "prototype")}
            extra.update(building_models=models, model_basis="Illustrative plot envelopes; units are 2019 statutory rights.")
        summaries.append(dict(extra, plot=num, group=group, mavat_name=cell["mavat_name"], area_m2=cell["area_m2"],
                              centroid_3js=[round(center.x, 2), round(peak, 2), round(-center.y, 2)],
                              ground_z_m=round(terrain.proposed(center.x, center.y), 2), roof_peak_asl_m=round(peak, 3)))
    return {"buildings-planned-other.glb": planned.scene(), "buildings-public.glb": public.scene()}, summaries


def build_walls(cells, terrain):
    batch = Batch()
    boundaries = [shape(c["geometry_local"]).boundary for c in cells if c["group"] in
                  ("lottery_1961", "lottery_1960", "public_institution", "commercial_public")]
    lines = shapely.get_parts(shapely.line_merge(shapely.union_all(boundaries, grid_size=.05)))
    for line in lines:
        phase = 0.
        pts = np.array(line.simplify(.80).coords)
        for a, b in zip(pts[:-1], pts[1:]):
            length = math.dist(a, b)
            if length < .8:
                continue
            t = (b-a)/length
            normal = np.array([-t[1], t[0]])
            distances = np.linspace(0, length, math.ceil(length/3.)+1)
            sections = []
            for s in distances:
                p = a+t*s
                z = [terrain.proposed(*(p+normal*d)) for d in (-2.5, -.34, 0., .34, 2.5)]
                sections.append((p, min(z)-.50, max(z)+.22, abs(z[-1]-z[0])))
            active = [max(l[3], r[3]) >= .9 for l, r in zip(sections[:-1], sections[1:])]
            for i, keep in enumerate(active):
                if not keep:
                    continue
                p, lo, hi, _ = sections[i]
                q, lo1, hi1, _ = sections[i+1]
                for finish, half, h0, h1, top0, top1 in (
                    ("retaining-ashlar", .34, lo, lo1, hi, hi1),
                    ("limestone-coping", .39, hi, hi1, hi+.14, hi1+.14),
                ):
                    l, r, rr, ll = p-half*normal, q-half*normal, q+half*normal, p+half*normal
                    s0, s1 = phase+distances[i], phase+distances[i+1]
                    batch.face(finish, [(*l, h0), (*r, h1), (*r, top1), (*l, top0)],
                               [(s0, h0), (s1, h1), (s1, top1), (s0, top0)])
                    batch.face(finish, [(*rr, h1), (*ll, h0), (*ll, top0), (*rr, top1)],
                               [(s1, h1), (s0, h0), (s0, top0), (s1, top1)])
                    batch.face(finish, [(*l, top0), (*r, top1), (*rr, top1), (*ll, top0)], [l,r,rr,ll])
                    batch.face(finish, [(*ll, h0), (*rr, h1), (*r, h1), (*l, h0)], [ll,rr,r,l])
                    if i == 0 or not active[i-1]:
                        batch.wall(finish, ll, l, h0, top0)
                    if i == len(active)-1 or not active[i+1]:
                        batch.wall(finish, r, rr, h1, top1)
            phase += length
    return batch.scene()
