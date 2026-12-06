"""Compact city massing. Three.js axes: x east, y up, z south."""
from __future__ import annotations

from collections import Counter
import math
import zlib

import numpy as np
from shapely import constrained_delaunay_triangles, get_parts, maximum_inscribed_circle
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


def clay_roof(part, poly, rect, low, high, tint, across=False):
    """Pitch two roof planes across the minimum width, clipped to the actual footprint and its holes."""
    a, b, c = np.array(rect.exterior.coords)[:3]
    cross = (max if across else min)((b - a, c - b), key=np.linalg.norm)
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


CORE_TOP = 2.4  # m above wall eaves, INCLUDED in the reported overall height
CORE_BASE = .04  # gravel elevation above wall eaves


def released_heights(boxes, scene, prior):
    records = [*boxes, *(scene.metadata["complex_buildings"] if scene is not None else [])]
    def distribution(values):
        a = np.asarray(values, dtype=float)
        if not len(a) or not np.isfinite(a).all():
            raise ValueError("Height distribution requires real, finite building heights")
        return {"n": len(a), **{name: round(float(v), 3) for name, v in zip(
            ("min_m", "q25_m", "median_m", "q75_m", "p90_m", "p95_m", "max_m", "mean_m"),
            [*np.percentile(a, [0, 25, 50, 75, 90, 95, 100]), a.mean()], strict=True)},
            "at_least_m": {str(h): int(np.sum(a >= h)) for h in (15, 25, 35)}}
    old = [prior[b["osm_id"]] for b in records if b["osm_id"] in prior]
    new = [b.get("h", b.get("height_m")) for b in records]
    return {"before": distribution(old), "after": distribution(new),
            "added_footprints": len(new) - len(old)}


def inset_core(poly, rect):
    """An illustrative rooftop volume, never an inferred stair/entrance location."""
    inside = poly.buffer(-.8, join_style="mitre")
    if inside.is_empty:
        return None
    center = maximum_inscribed_circle(inside, tolerance=.3).coords[0]
    a, b, c = np.asarray(rect.exterior.coords)[:3]
    axis = (b-a)/np.linalg.norm(b-a)
    cross = np.array([-axis[1], axis[0]])
    width, depth = min(7., np.linalg.norm(b-a)*.25), min(5.5, np.linalg.norm(c-b)*.24)
    x, n = (round(v, 1) for v in center)
    for fraction in (1., .8, .6, .4):
        w, d = round(width*fraction, 1), round(depth*fraction, 1)
        if min(w,d) < 1.8:
            break
        outline = orient(Polygon([np.array([x,n])+i*w/2*axis+j*d/2*cross
                                  for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))]), sign=1)
        if inside.covers(outline):
            return outline, [x, -n, w, d]
    return None


def roof_treatment(building, boxable):
    shape = building.get("roof_shape")
    if shape == "flat":
        return "flat", boxable, True
    if shape == "gabled":
        # The instanced terracotta cap is hipped; use the actual two-plane
        # polygon roof even on a rectangle if gabled geometry is evidenced.
        return "terracotta", False, True
    if shape == "hipped" and boxable:
        return "terracotta", True, True
    if shape:
        return "flat", boxable, False  # Plain massing, not a random decorative substitute for an unsupported shape.
    if building.get("plan_roof_finish") == "flat_light_aggregate":
        return "flat", boxable, False  # Plan specification, not a surveyed shape or observed colour.
    # An observed colour supports only a schematic treatment, not pitch or cladding.
    clay = building["height_m"] <= 11.5 and building.get("orthophoto_roof_color") == "terracotta"
    return ("terracotta" if clay else "flat", boxable, False)


def build_city(osm, blueline, terrain):
    protected = unary_union([shape(p) for p in blueline]).buffer(10)
    boxes, features, sources, roof_kinds = [], [], Counter(), Counter()
    footprint_sources, scene_exclusions, mapped_roofs, tall = Counter(), Counter(), Counter(), []
    facades, roofs = IndexedPart(), IndexedPart()
    core_count = exact_towers = 0
    roof_colors = Counter()
    for building in osm["buildings"]:
        cx, cn = building["centroid"]
        poly = orient(Polygon(building["ring"], building.get("holes")), sign=1)
        if (protected.contains(Point(cx, cn))
                or (building["footprint_source"] == "overture" and protected.intersects(poly))):
            scene_exclusions["protected_plan"] += 1
            continue
        rect = poly.minimum_rotated_rectangle
        a, b, c = list(rect.exterior.coords)[:3]
        width, depth = math.dist(a, b), math.dist(b, c)
        if min(width, depth) < 2.5:
            scene_exclusions["under_2_5m_width"] += 1
            continue
        h, source = building["height_m"], building["height_source"]
        # A DSM residual is above the *estimated surrounding ground*, not above
        # the roof-contaminated regional grid cell. Never add the residual twice.
        ground = building["ground_plane"][2] if "ground_plane" in building else terrain.existing(cx, cn)
        top = ground + h
        token = str(building["id"]).rsplit("/", 1)[-1]
        seed = int(token) if token.isdecimal() else zlib.crc32(str(building["id"]).encode())
        boxable = not poly.interiors and rect.area / poly.area <= (1.06 if h >= 18 else 1.15) and rect.area < 2500
        style, use_box, applied = roof_treatment(building, boxable)
        core = (inset_core(poly, rect) if h >= 18 and poly.area >= 180 and style == "flat"
                and building.get("roof_shape") in (None, "flat") else None)
        core_count += int(core is not None)
        exact_towers += int(h >= 18 and not use_box)
        roof_colors[building.get("orthophoto_roof_color", "unclassified")] += 1
        rise = round(min(2.3, min(width, depth) * .22, h * .25), 2) if style == "terracotta" else .48
        if applied and style == "terracotta" and 0 < (building.get("roof_height") or 0) < h:
            rise = building["roof_height"]
        deck = top - (CORE_TOP if core else rise)
        outline = np.array(poly.exterior.coords)[:-1]
        foundation = min(ground, *(terrain.existing(x, n) for x, n in outline)) - 1.0
        sources[source] += 1
        footprint_sources[building["footprint_source"]] += 1
        # Keep the existing instance/GLB join key. GERS IDs are namespaced so
        # neither downstream occluder IDs nor OSM way/relation IDs are reassigned.
        identity = {"osm_id": building["id"], "footprint_source": building["footprint_source"],
                    "height_source": source}
        if source == "gba_lod1_ml":
            identity["gba"] = [building["gba_id"], building["gba_var"]]
        if "si5281_building_id" in building:
            identity["si5281_building_id"] = building["si5281_building_id"]
        rights = building.get("plan_rights")
        if rights is not None:
            identity["xplan"] = [rights["plan"], rights["cell"]]
        if building.get("class_source"):
            identity.update(building_class=building["btype"], class_source=building["class_source"])
        if building.get("roof_shape"):
            identity.update(roof_shape=building["roof_shape"], roof_shape_source=building["roof_shape_source"],
                            mapped_shape_applied=applied)
            mapped_roofs["applied" if applied else "unsupported_shape"] += 1
        if source in ("overture_height", "overture_floors"):
            identity["height_overture_id"] = building["overture_id"]
        if h >= 35:
            audit = {**identity, "height_m": h, "name": building["name"],
                     "osm_tags": building.get("osm_evidence"), "overture": building.get("overture_evidence")}
            if building.get("osm_ref"):
                typ = "way" if building["osm_ref"].startswith("w") else "relation"
                audit["osm_url"] = f"https://www.openstreetmap.org/{typ}/{building['osm_ref'][1:]}"
            if source == "gba_lod1_ml":
                audit.update(gba_id=building["gba_id"], gba_var=building["gba_var"])
            if rights is not None:
                audit["plan_rights"] = rights
            tags = audit["osm_tags"] or {}
            try:
                floor_estimate = round(float(tags["building:levels"]) * 3.1, 2)
            except (KeyError, ValueError):
                floor_estimate = None
            if floor_estimate is not None:
                audit["floor_estimate_m_not_a_measurement"] = floor_estimate
                if source == "osm_height":
                    audit["tag_minus_floor_estimate_m"] = round(h - floor_estimate, 2)
            tall.append(audit)
        if use_box:
            # Use the enclosing rectangle's centre, not the footprint centroid.
            center = rect.centroid
            boxes.append({
                **identity,
                **({"core": core[1]} if core else {}),
                **({"light_roof": True} if style == "flat" and (building.get("orthophoto_roof_color") == "light_flat"
                    or building.get("plan_roof_finish") == "flat_light_aggregate") else {}),
                "roof_style": style, "roof_rise": rise,
                "pos": [round(center.x, 1), round((foundation + deck) / 2, 1), round(-center.y, 1)],
                "size": [round(width, 1), round(deck - foundation, 1), round(depth, 1)],
                "rotY": round(math.atan2(b[1] - a[1], b[0] - a[0]), 4), "h": round(h, 2),
            })
            roof_kinds[style] += 1
            continue

        first_wall, first_roof = len(facades.faces), len(roofs.faces)
        shade = (231 + seed % 20) if h >= 18 else (221 + seed % 33)
        tint = (shade, shade - (seed % 5), shade - seed % (7 if h >= 18 else 15), 255)
        facades.walls(poly, foundation, deck, tint=tint)
        light = building.get("orthophoto_roof_color") == "light_flat" or building.get("plan_roof_finish") == "flat_light_aggregate"
        gravel = (193, 190, 180, 255) if light else (175, 170, 159, 255)
        coping = (213, 203, 184, 255)
        if style == "terracotta":
            clay_roof(roofs, poly, rect, deck, top, (177 + seed % 16, 105 + seed % 12, 72, 255),
                      across=applied and building.get("roof_orientation") == "across")
        else:
            inset = poly.buffer(-0.25, join_style="mitre")
            roofs.top(inset, deck + 0.04, gravel)
            lip = poly.difference(inset)
            roofs.top(lip, deck+rise, coping)
            for p in get_parts(lip):
                roofs.walls(orient(p, sign=1), deck, deck+rise, coping)
            if core:
                roofs.walls(core[0], deck+CORE_BASE, top, (207, 205, 194, 255))
                roofs.top(core[0], top, gravel)
            if style == "solar" and (inset.is_empty or not solar_array(roofs, inset, deck)):
                style = "flat"
        roof_kinds[style] += 1
        features.append({**identity, "height_m": h, "roof_style": style, **({"core": True} if core else {}),
                         "first_wall_triangle": first_wall, "wall_triangles": len(facades.faces) - first_wall,
                         "first_roof_triangle": first_roof, "roof_triangles": len(roofs.faces) - first_roof})

    scene = None
    if features:
        scene = trimesh.Scene()
        scene.add_geometry(facades.mesh(facade=True), node_name="CityFacades", geom_name="CityFacades")
        scene.add_geometry(roofs.mesh(), node_name="CityRoofs", geom_name="CityRoofs")
        scene.metadata["complex_buildings"] = features
    stats = {
        **osm["source"], "input_footprints": len(osm["buildings"]), "box_instances": len(boxes),
        "exact_footprints": len(features), "rendered_height_sources": dict(sources),
        "rendered_footprint_sources": dict(footprint_sources), "scene_exclusions": dict(scene_exclusions),
        "tall_height_audit_at_least_35m": tall,
        "tall_height_caveat": "Tagged height is not a survey; floors use an assumed 3.1 m per storey. "
                              "GlobalBuildingAtlas LoD1 is an ML estimate with model variance, not a measured roof. "
                              "An Overture record sourced from the same OSM feature is not independent confirmation.",
        "illustrative_roof_styles": dict(roof_kinds),
        "orthophoto_roof_color_counts": dict(roof_colors),
        "tower_geometry": {"threshold_m": 18, "max_box_area_ratio": 1.06, "exact_footprints": exact_towers,
                           "schematic_cores": core_count, "core_top_above_eaves_m": CORE_TOP,
                           "limits": "Mechanical core shapes and positions are illustrative, not mapped access. "
                                     "They remain inside the footprint and do not add to the reported height."},
        "mapped_roof_shape_counts": {"applied": mapped_roofs["applied"], "unsupported": mapped_roofs["unsupported_shape"]},
        "road_segments": len(osm["roads"]), "route_4_segments": sum(r["ref"] == "4" for r in osm["roads"]),
        "green_areas": dict(Counter(g["kind"] for g in osm["green_areas"])),
        "dsm_rejections_before_scene_filter": osm["dsm_rejections"],
    }
    return boxes, scene, stats
