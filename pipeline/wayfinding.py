"""Build/audit the opt-in public wayfinding directory, offline.

    python pipeline/wayfinding.py           # rebuild directory and its opt-in companions
    python pipeline/wayfinding.py --check   # replay all three shipped artifacts

Coordinates here are [east, north] relative to the project ITM origin, never
Three.js X/Z. Label heights use the delivered meshes. Public-road journeys use
separate evidence and no plot access inference; see wayfinding_routes.py.
"""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime
import gzip
import json
import math
import re
import unicodedata

import numpy as np
from pyproj import Transformer
from shapely import get_parts
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import linemerge, unary_union
import trimesh

from infrastructure import AUDIT_PLAN, Ground
from section_controls import road_controls
from wayfinding_sources import HERE, LANDMARK_IDS, SIGNALS, SNAPSHOT, STOPS, compact_tags
from wayfinding_routes import ASSET as ROUTE_ASSET, MAX_GZIP as ROUTE_BUDGET, build_routes


OUT = HERE.parent / "public" / "data"
ASSET = "local-wayfinding.json"
GEOMETRY_ASSET = "local-wayfinding-geometry.json"
PLAN_URL = "https://mavat.iplan.gov.il/SV4/1/3000902207/310"
SECTION_URL = "https://apps.land.gov.il/IturTabotData/nispachim/haifa/3050783/4_3.pdf"
SIGNALS_URL = f"https://data.gov.il/dataset/traffic_light_junction/resource/{SIGNALS}"
STOPS_URL = f"https://data.gov.il/dataset/27047419-e1fc-4f1d-bb15-7f5f0805d226/resource/{STOPS}"
OSM = "https://www.openstreetmap.org"
WBM_URL = ("https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N32_00_E034_00_DEM/"
           "AUXFILES/Copernicus_DSM_COG_10_N32_00_E034_00_WBM.tif")
PUBLIC = {"residential", "living_street", "unclassified", "tertiary", "secondary", "primary",
          "trunk", "motorway", "tertiary_link", "secondary_link", "primary_link", "trunk_link", "motorway_link"}
PUNCT = str.maketrans({"'": "׳", '"': "״", "’": "׳", "‘": "׳", "ʼ": "׳", "“": "״", "”": "״"})
# Reviewed guide, not a gazetteer. Stable English keys do not depend on the
# membership or order of split OSM ways. HaGal is our transliteration; other
# English street names follow the checked OSM tags; Routes 2/4 use the signed refs.
CURATED = {
    "כביש 2": "Route 2", "כביש 4": "Route 4", "הרצל": "Herzl", "ז׳בוטינסקי": "Jabotinsky",
    "שדרות מנחם בגין": "Sderot Menachem Begin", "שדרות אריאל שרון": "Sderot Ariel Sharon",
    "ויצמן": "Weizmann", "מוצקין": "Motzkin", "אצ״ל": "Etzel", "רמב״ם": "Rambam", "שרת": "Sharett",
    "מלחמת ששת הימים": "Milhemet Sheshet HaYamim", "עזרא לניאדו": "Ezra Laniado", "הברוש": "HaBrosh",
    "השחף": "HaShahaf", "יצחק שמיר": "Yitzhak Shamir", "הפלמ״ח": "HaPalmach", "נרקיסים": "Narkisim",
    "דולפין": "Dolfin", "אלמוג": "Almog", "האנפה": "HaAnafa", "לח״י": "Lehi", "גרינבאום": "Greenbaum",
    "רזיאל": "Raziel", "האלון": "HaAlon", "האלה": "HaEla", "הארז": "HaErez", "לוי אשכול": "Levi Eshkol",
    "קרן היסוד": "Keren HaYesod", "נתן אלבז": "Nathan Elbaz", "סיני": "Sinai", "הגל": "HaGal",
}

# Footprints for recognition, not access points.
LANDMARKS = {
    309210383: ("city-hall", "עיריית טירת כרמל", "Tirat Carmel City Hall"),
    288834436: ("municipal-library", "ספריה עירונית", "Municipal Library"),
    231009456: ("police-station", "משטרת טירת כרמל", "Tirat Carmel Police Station"),
    370440345: ("lev-hair", "קניון לב העיר", "Lev HaIr Mall"),
    1198666564: ("community-center", "מתנס", "Community Centre"),
    183581531: ("heikhal-avner", "היכל אבנר", "Heikhal Avner"),
    1553679220: ("kedem-hotel", "מלון קדם", "Kedem Hotel"),
    1001011075: ("link", "LINK", "LINK Business Centre"),
    309053387: ("victory", "ויקטורי", "Victory Supermarket"),
    1000904203: ("hahotrim-school", 'בי"ס החותרים', "HaHotrim School"),
    638294876: ("academics-building", "בניין אקדמאים", "Academics Building"),
}
ORIENTATION = {
    "hahotrim-school": ("מבנה בית ספר · להתמצאות בלבד, לא יעד לביקור",
                        "School building · for orientation only, not a visitor destination"),
    "academics-building": ("בניין מגורים · להתמצאות בלבד, לא יעד לביקור",
                           "Residential building · for orientation only, not a visitor destination"),
}
CHECKS = {
    "municipal-library": "https://www.gov.il/he/government-service-branches/public_libraries_tirat_hacarmel",
    "kedem-hotel": "https://www.kedemhotel.com/contact-us",
    "victory": "https://victory.co.il/branch/טירת-כרמל/",
    "link": "https://shahav.com/lp-link-tirat-hacarmel/",
    "matam": "https://www.matam.co.il/",
    "sammy-ofer": "https://haifa-stadium.co.il/en/getting-to-sammy-ofer/",
    "hahotrim-school": ("https://data.gov.il/api/3/action/datastore_search?"
                        "resource_id=2055063b-93e8-4d6a-b2c5-c253d18c0cf6&q=383927&limit=1"),
    "academics-building": "https://www.alum-nimitz.com/מגדל_האקדמאים.html",
}
JUNCTIONS = (
    ("entrance-north", 2143168890, "הרצל", "Herzl", "צפוני", "Northern"),
    ("entrance-central", 12056728451, "ז׳בוטינסקי", "Jabotinsky", "מרכזי", "Central"),
    ("entrance-south", 12056728419, "שדרות מנחם בגין", "Menachem Begin", "דרומי", "Southern"),
)
ARRIVALS = (
    ("matam", 1803063002, "42656", "פארק מת״ם · תחנה 42656", "MATAM Park · transit stop 42656",
     "תחנת מת״מ ברחוב אנדרי סחרוב", "MATAM public transit stop on Andrei Sakharov St."),
    ("sammy-ofer", 6088409368, "49985", "אצטדיון סמי עופר · תחנת רוטנברג", "Sammy Ofer Stadium · Rotenberg stop",
     "תחנת האצטדיון ברחוב רוטנברג", "Stadium bus stop on Rotenberg St."),
    ("hof-hacarmel", 1802982247, "46216", "חוף הכרמל · תחנת אוטובוס ליד הרכבת", "Hof HaCarmel · rail station bus stop",
     "תחנת האוטובוס ליד תחנת הרכבת", "Public bus stop by the railway station"),
)


def read(path):
    return json.loads(path.read_bytes())


def canonical(he):
    he = " ".join(unicodedata.normalize("NFKC", he).translate(PUNCT).replace("׳׳", "״").split())
    return {"אריאל שרון": "שדרות אריאל שרון"}.get(he, he)


def public_road(t):
    if (t.get("highway") not in PUBLIC or t.get("area") == "yes" or t.get("construction") or t.get("proposed")
            or any(k.startswith("construction:") or k.endswith(":conditional") for k in t)):
        return False
    return all(t.get(k) in (None, "yes", "designated", "public") for k in ("access", "vehicle", "motor_vehicle", "motorcar"))


def road_name(t):
    he = canonical(t.get("name:he") or t.get("name", ""))
    if t.get("ref") in ("2", "4") and t.get("highway") in ("trunk", "motorway"):
        return f"כביש {t['ref']}"
    return he


def osm_url(ref):
    return f"{OSM}/{'node' if ref.startswith('n') else 'way'}/{ref[1:]}"


def mot_match(t, a, b):
    return a in canonical(t) and b in canonical(t)


class Evidence:
    def __init__(self, data, meta):
        self.data = data
        self.date = data["verified_utc"][:10]
        self.origin = [meta["site"]["crs"]["origin_itm"][k] for k in ("E0", "N0")]
        self.fwd = Transformer.from_crs(4326, 2039, always_xy=True)
        self.inv = Transformer.from_crs(2039, 4326, always_xy=True)
        self.nodes = {i: (lon, lat) for i, lon, lat in data["nodes"]}
        self.xy = {i: self.project(*p) for i, p in self.nodes.items()}
        self.ways = {i: (refs, t) for i, _, refs, t in data["ways"]}
        self.local = set(data["local_way_ids"])
        self.north = set(data["north_way_ids"])
        self.region = box(*meta["terrain"]["regional_bounds_local"])
        south, west, north, east = data["local_source"]["bbox_swne"]
        self.local_clip = Polygon(self.project(*p) for p in box(west, south, east, north).exterior.coords)
        self.adj = defaultdict(list)
        for i, (refs, t) in self.ways.items():
            if public_road(t):
                for n in set(refs):
                    self.adj[n].append(i)

    def project(self, lon, lat):
        x, n = self.fwd.transform(lon, lat)
        return (x - self.origin[0], n - self.origin[1])

    def ll(self, xy):
        x, n = xy
        lon, lat = self.inv.transform(x + self.origin[0], n + self.origin[1])
        return {"pos_local": [round(x, 2), round(n, 2)], "lat": round(lat, 7), "lon": round(lon, 7)}

    def node_junction(self, node, names):
        actual, arms = set(), set()
        for w in self.adj[node]:
            ns, tags = self.ways[w]
            actual.add(road_name(tags))
            for k, n in enumerate(ns):
                if n == node:
                    arms.update(ns[max(0, k - 1):k + 2])
        if not set(names) <= actual or len(arms - {node}) < 3:
            raise ValueError(f"n{node} does not join the specified existing public roads: {names}")
        return self.xy[node]

    def line(self, i):
        return LineString([self.xy[n] for n in self.ways[i][0]])

    def check_local(self, path):
        """If the acquisition cache is present, compare actual IDs, geometry and policy tags."""
        raw = read(path)
        found = {}
        for el in raw["elements"]:
            if el["type"] == "way" and (el.get("tags", {}).get("highway") or el["id"] in LANDMARK_IDS):
                found[el["id"]] = (el["nodes"], compact_tags(el))
            if el["type"] == "node" and el["id"] in self.nodes and self.nodes[el["id"]] != (el["lon"], el["lat"]):
                raise ValueError(f"Local OSM node {el['id']} changed; review and refresh wayfinding evidence")
        if set(found) != self.local or any(v != self.ways[k] for k, v in found.items()):
            raise ValueError("Local OSM way set, tags or topology changed; review and refresh wayfinding evidence")


def line_parts(g):
    return [p for p in get_parts(g) if p.geom_type == "LineString" and p.length > 1]


def compact_line(line, tolerance=2.5):
    # Quantize only after projecting/clipping/simplifying in metric coordinates.
    points = []
    for x, n in line.simplify(tolerance).coords:
        p = [round(x), round(n)]
        if not points or p != points[-1]:
            points.append(p)
    return points


def ref(item_id, kind, he, en, xy, ev, ground, osm, source="OpenStreetMap"):
    inside = ev.region.covers(Point(*xy))
    out = {"id": item_id, "kind": kind, "name_he": he, "name_en": en, **ev.ll(xy),
           "in_model": inside, "status": "existing", "osm_ref": osm, "source": source,
           "source_url": osm_url(osm), "verified_date": ev.date}
    if inside:
        out["y_asl_m"] = round(ground.at(*out["pos_local"]), 2)
    return out


def build_roads(ev, ground):
    groups, unnamed, route4 = defaultdict(list), [], []
    for i, (_, t) in sorted(ev.ways.items()):
        if not t.get("highway") or t.get("area") == "yes":
            continue
        full = ev.line(i)
        name = road_name(t) if public_road(t) else ""
        if name == "כביש 4" and (t.get("oneway") != "yes" or full.coords[-1][1] > full.coords[0][1]):
            route4.append(full)
        # Add just the verified Herzl/4 extension at the north edge; all
        # other city lines use exactly the stage-02 local acquisition window.
        within = full.intersection(ev.region)
        if not (i in ev.north and name in ("הרצל", "כביש 4")):
            if i not in ev.local:
                continue
            within = within.intersection(ev.local_clip)
        for line in line_parts(within):
            if name:
                groups[name].append((i, line, t))
            elif (t.get("access") not in ("private", "no", "customers")
                  and t.get("service") not in ("driveway", "parking_aisle", "drive-through", "emergency_access")):
                # Negative street-name evidence only: these lines never get a name,
                # directions link, access designation, or operational metadata.
                unnamed.append(line)
    records, corridors, paths_by_id = [], [], {}
    if not CURATED.keys() <= groups.keys():
        raise ValueError(f"Missing reviewed roads: {sorted(CURATED.keys() - groups.keys())}")
    for name, members in sorted(groups.items()):
        if name not in CURATED:
            unnamed.extend(line for _, line, _ in members)
            continue
        en = CURATED[name]
        if (name not in ("כביש 2", "כביש 4", "הגל")
                and en not in {t.get("name:en") for _, _, t in members}):
            raise ValueError(f"Review bilingual road names for {name} / {en}")
        slug = re.sub("[^a-z0-9]+", "-", en.lower()).strip("-")
        longest = max(members, key=lambda m: m[1].length)
        primary = longest[1].interpolate(.5, normalized=True).coords[0]
        item = ref(f"street-{slug}", "street", name, en, primary, ev, ground, f"w{longest[0]}")
        pts, paths = [], []
        # Each line remains independent; never shortcut between OSM ways.
        for i, line, _ in members:
            path = compact_line(line)
            if len(path) < 2:
                continue
            paths.append(path)
            count = math.ceil(line.length / 160)
            for j in range(count):
                x, n = line.interpolate((j + .5) / count, normalized=True).coords[0]
                x, n = round(x, 1), round(n, 1)
                if all(math.hypot(x - a, n - b) >= 24 for a, b, _ in pts):
                    pts.append([x, n, round(ground.at(x, n), 1)])
            corridors.append(line)
        item["anchors_local"] = pts
        if name in ("כביש 2", "כביש 4"):
            item["subtitle_he"] = longest[2].get("name:he") or longest[2]["name"]
            item["subtitle_en"] = "Coastal Highway" if name.endswith("2") else longest[2]["name:en"]
        paths_by_id[item["id"]] = paths
        records.append(item)
    # Only suppressors within the close-view search radius can affect a name.
    # A camera 120 m from a named road can tie with a suppressor 126 m away.
    influence = unary_union(corridors).buffer(247)
    quiet = [p for line in unnamed for part in line_parts(line.intersection(influence))
             if len(p := compact_line(part)) >= 2]
    west, south, east, _ = ev.region.bounds
    joined = linemerge(route4).intersection(box(west, south, east, 4750))
    if joined.geom_type != "LineString" or joined.bounds[1] > -1400 or joined.bounds[3] < 4500:
        raise ValueError("Route 4 inset must follow one connected northbound carriageway to Haifa")
    return records, paths_by_id, quiet, compact_line(joined, 5)


def roof_at(tri, x, n):
    """Interpolate actual top-facing roof surfaces at a single mapped POI point."""
    origin = tri[:, 0, [0, 2]]
    ab = tri[:, 1:, :][:, :, [0, 2]] - origin[:, None]
    ok = np.abs(np.linalg.det(ab)) > 1e-8
    uv = np.linalg.solve(ab[ok].transpose(0, 2, 1), (np.array([x, -n]) - origin[ok])[:, :, None])[:, :, 0]
    hit = (uv.min(axis=1) >= -1e-7) & (uv.sum(axis=1) <= 1 + 1e-7)
    if not np.any(hit):
        raise ValueError("OSM landmark point misses its delivered roof")
    heights = tri[ok][hit][:, :, 1]
    return float((heights[:, 0] + np.sum(uv[hit] * (heights[:, 1:] - heights[:, :1]), axis=1)).max())


def build_landmarks(ev, ground, out):
    boxes = {b["osm_id"]: b for b in read(out / "osm-buildings.json")}
    from city_glb import load_city
    scene = load_city(out / "osm-complex.glb")
    complex_roofs = {b["osm_id"]: b for b in scene.metadata["complex_buildings"]}
    roof_triangles = scene.geometry["CityRoofs"].triangles
    items = []
    for i, (slug, mapped, en) in LANDMARKS.items():
        refs, t = ev.ways[i]
        if (t.get("name:he") or t.get("name")) != mapped or not t.get("building") or refs[0] != refs[-1]:
            raise ValueError(f"Changed landmark name/footprint: w{i}")
        area = Polygon([ev.xy[n] for n in refs])
        point = area.centroid
        if not area.contains(point):
            point = area.representative_point()
        if i in boxes:
            b = boxes[i]
            x, y, z = b["pos"]
            if not area.contains(Point(x, -z)):
                raise ValueError(f"Delivered instance centre outside mapped landmark w{i}")
            point = Point(x, -z)
            # At the box centre: ridge for pitched roofs, gravel/collector for flat roofs.
            cap = {"terracotta": b["roof_rise"], "flat": .04, "solar": .26}[b["roof_style"]]
            if "core" in b:
                from city_mesh import CORE_TOP
                cx, cz, cw, cd = b["core"]
                ca, sa = math.cos(b["rotY"]), math.sin(b["rotY"])
                dx, dz = x-cx, z-cz
                if abs(ca*dx-sa*dz) <= cw/2 and abs(sa*dx+ca*dz) <= cd/2:
                    cap = CORE_TOP
            top = y + b["size"][1] / 2 + cap
        else:
            b = complex_roofs[i]
            start = b["first_roof_triangle"]
            top = roof_at(roof_triangles[start:start + b["roof_triangles"]], point.x, point.y)
        he = {"מתנס": "מתנ״ס", "LINK": "מתחם LINK", "ספריה עירונית": "ספרייה עירונית",
              'בי"ס החותרים': "בית ספר החותרים"}.get(mapped, mapped)
        item = ref(slug, "landmark", he, en, point.coords[0], ev, ground, f"w{i}")
        if not item["in_model"] or top < item["y_asl_m"]:
            raise ValueError(f"Landmark w{i} has no above-ground roof in the regional mesh")
        item["y_asl_m"] = round(top + 1.5, 2)
        if slug in ORIENTATION:
            sub_he, sub_en = ORIENTATION[slug]
            item.update(orientation_only=True, subtitle_he=sub_he, subtitle_en=sub_en)
        elif slug == "heikhal-avner":
            item.update(subtitle_he="חיפה", subtitle_en="Haifa")
        items.append(item)
    return items


def build_junctions(ev, ground):
    result = []
    for slug, node, he, en, adj_he, adj_en in JUNCTIONS:
        xy = ev.node_junction(node, ("כביש 4", he))
        token = he.removeprefix("שדרות ")
        confirmed = [s for s in ev.data["mot_signals"] if mot_match(s["STREETROAD"], "4", token) and
                     math.dist(xy, [s["X"] - ev.origin[0], s["Y"] - ev.origin[1]]) <= 30]
        if len(confirmed) != 1:
            raise ValueError(f"No matching official junction within 30 m of n{node}")
        result.append(ref(slug, "entrance", f"צומת {adj_he} · כביש 4 / {he}",
                          f"{adj_en} junction · Route 4 / {en}", xy, ev, ground, f"n{node}",
                          "OpenStreetMap + Israel Ministry of Transport"))
    return result


def build_arrivals(ev, ground):
    tags = {i: t for i, _, t in ev.data["arrival_tags"]}
    stops = {str(s["StationId"]): s for s in ev.data["mot_stops"]}
    result = []
    for slug, node, code, he, en, sub_he, sub_en in ARRIVALS:
        t, stop = tags[node], stops[code]
        xy = ev.xy[node]
        if (t.get("highway") != "bus_stop" or t.get("ref") != code or not t.get("name")
                or math.dist(xy, ev.project(stop["Long"], stop["Lat"])) > 20):
            raise ValueError(f"OSM and official stop identity/coordinates disagree: n{node}")
        item = ref(slug, "destination", he, en, xy, ev, ground, f"n{node}",
                   f"OpenStreetMap + Israel Ministry of Transport #{code}")
        if item["in_model"]:
            raise ValueError("Regional arrival unexpectedly falls within the local mesh")
        item.update(subtitle_he=sub_he, subtitle_en=sub_en)
        result.append(item)
    station = tags[2923878193]
    if station.get("railway") != "station" or "חוף הכרמל" not in station["name"] or math.dist(
            ev.xy[2923878193], ev.xy[1802982247]) > 75:
        raise ValueError("Hof HaCarmel arrival no longer corroborated by the mapped rail station")
    return result


def planning(cells, ev, ground, active=None):
    records, other = [], []
    controls = road_controls(cells)
    if active is not None:
        current = {c["num"]: shape(c["geometry_local"]) for c in active if c["group"] == "road"}
        old = {c["num"]: shape(c["geometry_local"]) for c in cells if c["group"] == "road"}
        if current.keys() != old.keys() or any(current[k].hausdorff_distance(poly) > .002 for k, poly in old.items()):
            raise ValueError("Current XPLAN streets disagree with the archived millimetre-rounded outlines")
    for c in sorted(cells, key=lambda c: c["num"]):
        if c["group"] != "road":
            continue
        poly = shape(c["geometry_local"])
        if poly.geom_type != "Polygon" or poly.interiors:
            raise ValueError("Review change to XPLAN road cell topology")
        ring = [[round(x, 2), round(n, 2)] for x, n in poly.simplify(.15).exterior.coords]
        if c["num"] not in ("501", "502"):
            other.append(ring)
            continue
        number = 5 if c["num"] == "501" else 3
        anchors = []
        for pt in controls:
            if pt["cell"] == c["num"]:
                x, n = pt["x"], pt["n"]
                if not poly.contains(Point(x, n)):
                    raise ValueError("Section control misses its statutory street")
                anchors.append([x, n, round(ground.at(x, n), 2)])
        records.append({"id": f"planned-street-{number}", "status": "planned",
                        "name_he": f"רחוב {number} (מתוכנן)", "name_en": f"Planned Street {number}",
                        "anchors_local": anchors, "surface": [ring], "source": f"XPLAN 355-0578310 · {c['num']} / 4_3",
                        "source_url": PLAN_URL, "verified_date": ev.date})
    if len(records) != 2 or not all(p["anchors_local"] for p in records):
        raise ValueError("Both planned streets require sourced section-control anchors")
    return sorted(records, key=lambda p: p["id"]), other


def build(out=OUT, meta=None, cells=None):
    meta = meta or read(out / "scene-metadata.json")
    data = json.loads(gzip.decompress(SNAPSHOT.read_bytes()))
    ev = Evidence(data, meta)
    cache = HERE / "raw" / "osm-tirat-carmel.json"
    if cache.exists():
        ev.check_local(cache)
    ground = Ground(out)
    streets, paths, unnamed, route4 = build_roads(ev, ground)
    plan_path = HERE / "work" / "plan-cells-local.json"
    if cells is None and plan_path.exists():
        cells = read(plan_path)["cells"]
    planned, other = planning(read(AUDIT_PLAN)["cells"], ev, ground, cells)
    departure = ev.node_junction(703428276, ("הברוש", "האלון"))
    items = [*streets, *build_landmarks(ev, ground, out), *build_junctions(ev, ground), *build_arrivals(ev, ground)]
    geometry = {
        "attribution": data["attribution"], "verified_date": ev.date, "road_paths": paths,
        "planned_surfaces": {p["id"]: p.pop("surface") for p in planned}, "unnamed_roads": unnamed, "unnamed_surfaces": other,
    }
    directory = {
        # Pin the build stamp to the evidence, not invocation time, for byte-identical exports.
        "generated_utc": data["verified_utc"], "verified_date": ev.date,
        "neighborhood_origin": {"name_he": "מרכז איילת הכרמל (ראשית המודל)",
                                "name_en": "Ayelet HaCarmel neighborhood center (model origin)",
                                **ev.ll((0, 0)), "source": "XPLAN 355-0578310 / model ITM origin",
                                "source_url": PLAN_URL, "verified_date": ev.date},
        "public_road_origin": {"name_he": "צומת הברוש / האלון", "name_en": "HaBrosh / HaAlon junction",
                               **ev.ll(departure), "source": "OpenStreetMap", "source_url": osm_url("n703428276"),
                               "verified_date": ev.date},
        "regional_bounds_local": meta["terrain"]["regional_bounds_local"],
        "coastline_inset_en": compact_line(LineString(meta["terrain"]["coastline_local_en"]), 8),
        "route4_inset_en": route4, "planned_streets": planned, "items": items,
        "attribution": data["attribution"],
        "sources": {"junctions": SIGNALS_URL, "transit_stops": STOPS_URL, "coastline": WBM_URL,
                    "plan": PLAN_URL, "sections": SECTION_URL, "identity_checks": CHECKS},
        "limitations": "Mapped features at the verification date; no live closure, entry or service information. "
                       "Public transit arrival stops, not gates. Ministry records cross-check the three Route 4 "
                       "junctions and three stops. The local extract includes adjacent Haifa, not a city boundary. "
                       "Committee GIS unavailable; civic footprints/names from OSM, not municipal certification. "
                       "Heights follow modeled surfaces, not surveyed roofs. Coastline ends at the near-region edge.",
    }
    routes, stats = build_routes(directory, ev, ground, out)
    return directory, geometry, routes, stats


def encode(d):
    return json.dumps(d, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def validate_schema(d, geometry):
    ids, names = set(), set()
    bounds = box(*d["regional_bounds_local"])
    planned = d["planned_streets"]
    if datetime.fromisoformat(d["generated_utc"]).date() != date.fromisoformat(d["verified_date"]):
        raise ValueError("Invalid verification snapshot date")
    if "OpenStreetMap" not in d["attribution"] or "ODbL" not in d["attribution"]:
        raise ValueError("Missing ODbL attribution")
    fwd = Transformer.from_crs(4326, 2039, always_xy=True)
    origin = d["neighborhood_origin"]
    if origin["pos_local"] != [0, 0]:
        raise ValueError("Neighborhood reference must be the documented model origin")
    base = fwd.transform(origin["lon"], origin["lat"])
    for r in [d["public_road_origin"], origin, *d["items"]]:
        itm = fwd.transform(r["lon"], r["lat"], errcheck=True)
        if not all(map(math.isfinite, (*itm, *r["pos_local"]))) or math.dist(
                np.subtract(itm, base), r["pos_local"]) > .08:
            raise ValueError(f"WGS84/local ITM coordinates disagree: {r['name_en']}")
    if {p["id"] for p in planned} != {"planned-street-3", "planned-street-5"} or len(planned) != 2:
        raise ValueError("Missing or repeated planned street")
    if (set(geometry["road_paths"]) != {p["id"] for p in d["items"] if p["kind"] == "street"}
            or set(geometry["planned_surfaces"]) != {p["id"] for p in planned}
            or geometry["attribution"] != d["attribution"] or geometry["verified_date"] != d["verified_date"]):
        raise ValueError("Directory and companion geometry do not match")
    destinations = set()
    for p in [*d["items"], *planned]:
        if not isinstance(p["id"], str) or not p["id"] or p["id"] in ids:
            raise ValueError("Missing or duplicate place id")
        ids.add(p["id"])
        if not re.search("[א-ת]", p["name_he"]) or not re.search("[A-Za-z]", p["name_en"]):
            raise ValueError(f"Missing bilingual name: {p['id']}")
        if not p["source"] or not p["source_url"].startswith("https://") or date.fromisoformat(
                p["verified_date"]) > date.fromisoformat(d["verified_date"]):
            raise ValueError(f"Missing provenance: {p['id']}")
        if p in planned:
            surface = Polygon(geometry["planned_surfaces"][p["id"]][0])
            if p["status"] != "planned" or not all(surface.covers(Point(a[:2])) for a in p["anchors_local"]):
                raise ValueError("Invalid planned street footprint/control")
            continue
        if (p["kind"] not in ("street", "landmark", "entrance", "destination") or p["status"] != "existing"
                or p["in_model"] != bounds.covers(Point(p["pos_local"]))
                or p["in_model"] != ("y_asl_m" in p) or p["in_model"] and not math.isfinite(p["y_asl_m"])):
            raise ValueError(f"Invalid existing status or model grounding: {p['id']}")
        if ((p.get("orientation_only") is True) != (p["id"] in ORIENTATION)
                or p["id"] in ORIENTATION and (p["kind"] != "landmark" or not p["in_model"])):
            raise ValueError(f"Invalid orientation-only landmark designation: {p['id']}")
        if p["kind"] == "street":
            name = canonical(p["name_he"])
            if name in names:
                raise ValueError(f"Duplicate normalized name: {name}")
            names.add(name)
            path = unary_union([LineString(g) for g in geometry["road_paths"][p["id"]]])
            if not p["anchors_local"] or any(path.distance(Point(a[:2])) > 3.4 or not bounds.covers(Point(a[:2]))
                                             for a in p["anchors_local"]):
                raise ValueError(f"Street anchor detached from its mapped segment: {name}")
        if p["kind"] == "destination":
            if p["in_model"]:
                raise ValueError("Regional destination incorrectly identified as modeled")
            destinations.add(p["id"])
    if destinations != {row[0] for row in ARRIVALS}:
        raise ValueError("Missing verified regional destination")


def metrics(d, geometry, routes, stats):
    raw = encode(d)
    extra = encode(geometry)
    return {**Counter(p["kind"] for p in d["items"]), "planned": len(d["planned_streets"]),
            "street_paths": sum(map(len, geometry["road_paths"].values())),
            "street_anchors": sum(len(p.get("anchors_local", [])) for p in d["items"]),
            "unnamed_paths": len(geometry["unnamed_roads"]), "bytes": len(raw), "gzip_bytes": len(gzip.compress(raw, 6)),
            "geometry_bytes": len(extra), "geometry_gzip_bytes": len(gzip.compress(extra, 6)),
            "route_bytes": len(encode(routes)), "route_gzip_bytes": len(gzip.compress(encode(routes), 6)),
            "route_graph_nodes_arcs_reachable": stats}


def export_wayfinding(out=OUT, meta=None, cells=None):
    d, geometry, routes, stats = build(out, meta, cells)
    validate_schema(d, geometry)
    (out / ASSET).write_bytes(encode(d))
    (out / GEOMETRY_ASSET).write_bytes(encode(geometry))
    (out / ROUTE_ASSET).write_bytes(encode(routes))
    print("[NEARBY]", metrics(d, geometry, routes, stats))


def validate_wayfinding(out=OUT, meta=None):
    """Validate shipped bytes against independently reprojected evidence and actual roof/ground meshes."""
    try:
        raw = (out / ASSET).read_bytes()
        extra = (out / GEOMETRY_ASSET).read_bytes()
        d, geometry = json.loads(raw), json.loads(extra)
        validate_schema(d, geometry)
        if len(raw) > 35_000 or len(gzip.compress(raw, 6)) + len(gzip.compress(extra, 6)) > 35_000:
            raise ValueError("Nearby directory or total compressed geometry exceeds 35 kB")
        route_raw = (out / ROUTE_ASSET).read_bytes()
        expected, expected_geometry, routes, stats = build(out, meta)
        if len(gzip.compress(route_raw, 6)) > ROUTE_BUDGET:
            raise ValueError("Route companion exceeds its gzip release budget")
        if raw != encode(expected) or extra != encode(expected_geometry) or route_raw != encode(routes):
            raise ValueError("Directory differs from replay of the archived topology, GIS sources or delivered meshes")
        return {"errors": [], **metrics(d, geometry, routes, stats)}
    except (OSError, KeyError, IndexError, TypeError, ValueError) as exc:
        return {"errors": [f"Nearby: {exc}"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    if parser.parse_args().check:
        result = validate_wayfinding()
        print(result)
        raise SystemExit(bool(result["errors"]))
    export_wayfinding()
