"""Compact city massing. Three.js axes: x east, y up, z south."""
from __future__ import annotations

from collections import Counter
import math

import numpy as np
from shapely import constrained_delaunay_triangles, get_parts
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.geometry.polygon import orient
from shapely.ops import split, unary_union
import trimesh


class IndexedPart:
    def __init__(self):
        self.vertices, self.attributes, self.faces, self.lookup = [], [], [], {}

    def vertex(self, point, attr):
        key = (*point, *attr)
        if key not in self.lookup:
            self.lookup[key] = len(self.vertices)
            self.vertices.append(point)
            self.attributes.append(attr)
        return self.lookup[key]

    def walls(self, poly, lo, hi, color=None, tint=(255, 255, 255, 255)):
        for ring in [poly.exterior, *poly.interiors]:
            u = 0.0
            coords = list(ring.coords)
            for (x, n), (xx, nn) in zip(coords, coords[1:]):
                u1 = u + math.hypot(xx - x, nn - n)
                a, b, c, d = [
                    self.vertex((e, y, -north), color if color else (s / 12.8, (hi - y) / 6.2, *tint))
                    for e, north, y, s in ((x, n, lo, u), (xx, nn, lo, u1), (xx, nn, hi, u1), (x, n, hi, u))
                ]
                self.faces.extend(((a, b, c), (a, c, d)))
                u = u1

    def top(self, area, y, color):
        # Constrained triangles respect courtyard holes and concave roof notches.
        for tri in get_parts(constrained_delaunay_triangles(area)):
            self.faces.append([self.vertex((x, y, -n), color)
                               for x, n in list(orient(tri, sign=1).exterior.coords)[:3]])

    def mesh(self, facade=False):
        mesh = trimesh.Trimesh(vertices=np.array(self.vertices, dtype=np.float32), faces=self.faces, process=False)
        if facade:
            # Trimesh flips V on glTF export. Source V is distance *below* eaves;
            # exported UV increases upwards for the shared Three.js facade map.
            mesh.visual = trimesh.visual.texture.TextureVisuals(
                uv=np.array(self.attributes)[:, :2], material=trimesh.visual.material.PBRMaterial(
                    name="city-facades", baseColorFactor=[255, 255, 255, 255], metallicFactor=0, roughnessFactor=0.9))
            mesh.visual.vertex_attributes["color"] = np.uint8(np.array(self.attributes)[:, 2:])
        else:
            mesh.visual.vertex_colors = np.uint8(self.attributes)
        return mesh


def clay_roof(part, poly, rect, low, high, tint):
    """Pitch two roof planes across the minimum width, clipped to the actual footprint and its holes."""
    a, b, c = np.array(rect.exterior.coords)[:3]
    cross = min((b - a, c - b), key=np.linalg.norm)
    span = np.linalg.norm(cross)
    normal = cross / span
    center = np.array(rect.centroid.coords[0])
    along = np.array([-normal[1], normal[0]]) * rect.length
    ridge = LineString([center - along, center + along])

    def elevation(p):
        return low + (high - low) * np.clip(1 - abs((np.array(p) - center) @ normal) * 2 / span, 0, 1)

    for face in split(poly, ridge).geoms:
        for tri in get_parts(constrained_delaunay_triangles(face)):
            part.faces.append([part.vertex((x, elevation((x, n)), -n), tint)
                               for x, n in list(orient(tri, sign=1).exterior.coords)[:3]])
        face = orient(face, sign=1)
        for ring in [face.exterior, *face.interiors]:
            coords = list(ring.coords)
            for p, q in zip(coords, coords[1:]):
                midpoint = Point((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
                if ridge.distance(midpoint) < 1e-6:
                    continue
                y, yy = elevation(p), elevation(q)
                wall = (216, 205, 184, 255)
                a, b, c, d = [part.vertex((pt[0], z, -pt[1]), wall) for pt, z in
                              ((p, low), (q, low), (q, yy), (p, y))]
                if yy > low + 1e-5:
                    part.faces.append((a, b, c))
                if y > low + 1e-5:
                    part.faces.append((a, c, d))


def solar_array(part, inset, deck):
    """Small south-facing collector banks, wholly inside the roof and below its coping."""
    cx, cn = inset.representative_point().coords[0]
    made = False
    for col in (-1, 0, 1):
        x, n = cx + 2.4 * col, cn
        panel = box(x - 1.1, n - .8, x + 1.1, n + .8)
        if not inset.covers(panel):
            continue
        ids = [part.vertex((e, deck + (.13 if north < n else .39), -north), (58, 75, 88, 255))
               for e, north in list(orient(panel, sign=1).exterior.coords)[:4]]
        a, b, c, d = ids
        part.faces.extend(((a, b, c), (a, c, d)))
        made = True
    return made


def build_city(osm, blueline, terrain):
    protected = unary_union([shape(p) for p in blueline]).buffer(10)
    boxes, features, sources, roof_kinds = [], [], Counter(), Counter()
    facades, roofs = IndexedPart(), IndexedPart()
    for building in osm["buildings"]:
        cx, cn = building["centroid"]
        if protected.contains(Point(cx, cn)):
            continue
        poly = orient(Polygon(building["ring"], building.get("holes")), sign=1)
        rect = poly.minimum_rotated_rectangle
        a, b, c = list(rect.exterior.coords)[:3]
        width, depth = math.dist(a, b), math.dist(b, c)
        if min(width, depth) < 2.5:
            continue
        h, source = building["height_m"], building["height_source"]
        # A DSM residual is above the *estimated surrounding ground*, not above
        # the roof-contaminated regional grid cell. Never add the residual twice.
        ground = building["ground_plane"][2] if source == "glo30_residual" else terrain.existing(cx, cn)
        top = ground + h
        seed = int(str(building["id"]).rsplit("/", 1)[-1])
        lowrise = (h <= 7.5 and poly.area <= 400
                   and building["btype"] in ("yes", "house", "detached", "semidetached_house", "residential"))
        style = "terracotta" if lowrise and seed % 4 == 1 else "solar" if poly.area >= 90 and seed % 4 == 2 else "flat"
        rise = round(min(2.3, min(width, depth) * .22, h * .25), 2) if style == "terracotta" else .48
        deck = top - rise
        outline = np.array(poly.exterior.coords)[:-1]
        foundation = min(ground, *(terrain.existing(x, n) for x, n in outline)) - 1.0
        sources[source] += 1
        if not poly.interiors and rect.area / poly.area <= 1.15 and rect.area < 2500:
            # Use the enclosing rectangle's centre, not the footprint centroid.
            center = rect.centroid
            boxes.append({
                "osm_id": building["id"], "height_source": source,
                "roof_style": style, "roof_rise": rise,
                "pos": [round(center.x, 1), round((foundation + deck) / 2, 1), round(-center.y, 1)],
                "size": [round(width, 1), round(deck - foundation, 1), round(depth, 1)],
                "rotY": round(math.atan2(b[1] - a[1], b[0] - a[0]), 4), "h": round(h, 2),
            })
            roof_kinds[style] += 1
            continue

        first = len(facades.faces)
        shade = 221 + seed % 33
        tint = (shade, shade - (seed % 7), shade - (seed % 15), 255)
        facades.walls(poly, foundation, deck, tint=tint)
        gravel = (175, 167, 152, 255) if poly.area < 1000 else (181, 178, 169, 255)
        coping = (213, 203, 184, 255)
        if style == "terracotta":
            clay_roof(roofs, poly, rect, deck, top, (177 + seed % 16, 105 + seed % 12, 72, 255))
        else:
            inset = poly.buffer(-0.25, join_style="mitre")
            roofs.top(inset, deck + 0.04, gravel)
            lip = poly.difference(inset)
            roofs.top(lip, top, coping)
            for p in get_parts(lip):
                roofs.walls(orient(p, sign=1), deck, top, coping)
            if style == "solar" and (inset.is_empty or not solar_array(roofs, inset, deck)):
                style = "flat"
        roof_kinds[style] += 1
        features.append({"osm_id": building["id"], "height_source": source, "height_m": h, "roof_style": style,
                         "first_wall_triangle": first, "wall_triangles": len(facades.faces) - first})

    scene = None
    if features:
        scene = trimesh.Scene()
        scene.add_geometry(facades.mesh(facade=True), node_name="CityFacades", geom_name="CityFacades")
        scene.add_geometry(roofs.mesh(), node_name="CityRoofs", geom_name="CityRoofs")
        scene.metadata["complex_buildings"] = features
    stats = {
        **osm["source"], "input_footprints": len(osm["buildings"]), "box_instances": len(boxes),
        "exact_footprints": len(features), "rendered_height_sources": dict(sources),
        "illustrative_roof_styles": dict(roof_kinds),
        "road_segments": len(osm["roads"]), "route_4_segments": sum(r["ref"] == "4" for r in osm["roads"]),
        "green_areas": dict(Counter(g["kind"] for g in osm["green_areas"])),
        "dsm_rejections_before_scene_filter": osm["dsm_rejections"],
    }
    return boxes, scene, stats
