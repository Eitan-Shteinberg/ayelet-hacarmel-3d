"""Reproducible public-road journey references, not a navigation service.

Refresh explicitly: ``python pipeline/wayfinding_routes.py --refresh-osm`` (8
OSM API tiles, geographic WSEN 34.946,32.735,34.990,32.796), or ``--pin-dsm``
after stage 01. Run wayfinding.py to export; --check independently replays the
graphs and terrain. Network/derived paths are © OpenStreetMap contributors,
ODbL 1.0. The separate, bounded Copernicus raster retains its own attribution.

Only consecutive IDs on a mapped way connect. Distances are unrounded ITM
horizontal metres through the graph; no time, stop-to-street connector,
on-property leg, speculative gap or plot departure. The two modes use
different allowed edges, directions and turn states. Service streets require
explicit public permission for the mode; driveways and parking aisles are
never through-routes. Paths/tracks require explicit foot permission. Untagged local
public streets can be used; trunk/motorway/link walking and crossings require
additional evidence. Unsupported conditional/incomplete access fails closed.

Public v1 companion: routes[id] = [drive, walk]. Each result is a reason or
[endpoint, metres, terrainMeshMetres, dsmMetres, ascentMetres, descentMetres,
 segmentIndices]. Endpoints: [OSM node, confirming way, lonE7, latE7,
 offsetFromReferenceMetres, role, en, he]. Offsets are NOT routed. Every
segment starts with an absolute local east/north pair, then signed metre
deltas. Rounding and 6 m simplification affect display only. Terrain uses
unsimplified edges, samples <=30 m apart, and no inter-source/bridge jumps.
"""
import argparse
from collections import defaultdict
import gzip
import hashlib
import heapq
import json
import math
from datetime import datetime, timezone
from pathlib import Path

import requests
import numpy as np
from shapely.geometry import LineString, Point
import trimesh

from terrain_surface import grid_height


HERE = Path(__file__).resolve().parent
NETWORK = HERE / "wayfinding-network.json.gz"
DSM = HERE / "wayfinding-dsm.npz"
ASSET = "local-wayfinding-routes.json"
MAX_GZIP = 7000
ORIGIN = 703428276
BBOX = (34.946, 32.735, 34.990, 32.796)  # west, south, east, north
OSM_API = "https://api.openstreetmap.org/api/0.6/map.json"
CREDIT = "© OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright"
STOPS = {1803063002, 6088409368, 1802982247}
POLICY = {"highway", "construction", "proposed", "area", "access", "vehicle", "motor_vehicle", "motorcar",
          "foot", "oneway", "junction", "service", "sidewalk", "motorroad", "barrier", "ford", "locked",
          "restriction", "except", "name", "name:he", "name:en", "ref", "indoor", "location", "tunnel",
          "bridge", "public_transport", "crossing", "crossing:island", "opening_hours", "seasonal", "smoothness",
          "maxheight", "maxwidth", "maxweight", "access_control", "conveying", "footway", "disused",
          "abandoned", "demolished", "impassable"}


def policy_tags(el):
    return {k: v for k, v in sorted(el.get("tags", {}).items())
            if k in POLICY or k.split(":")[0] in POLICY - {"name"} or k.endswith(":conditional")}


ROAD = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"}
LINKS = {s+"_link" for s in ("motorway", "trunk", "primary", "secondary", "tertiary")}
RISK = {"motorway", "trunk"} | LINKS
PUBLIC = {"yes", "designated", "public", "official"}
MODES = ("drive", "walk")
ACCESS = {"drive": ("motorcar", "motor_vehicle", "vehicle", "access"), "walk": ("foot", "access")}
DSM_URL = ("https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N32_00_E034_00_DEM/"
           "Copernicus_DSM_COG_10_N32_00_E034_00_DEM.tif")
DSM_SHA256 = "da4d0a275b1a8336339ef406f5bed556d512025d7caeda4a1203c92af7c55616"
DSM_CREDIT = ("Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH "
              "2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.")


def pin_dsm():
    """Archive only the off-mesh northern strip, with a one-pixel interpolation collar."""
    from importlib import import_module
    tile = HERE / "raw" / "copernicus-glo30-n32-e034.tif"
    if hashlib.sha256(tile.read_bytes()).hexdigest() != DSM_SHA256:
        raise ValueError("Unexpected source raster; verify before refreshing the public DSM strip")
    z, lon, lat, _, _ = import_module("01_fetch_sources").read_float32_geotiff_pure(
        tile, (BBOX[0], 32.772, BBOX[2], BBOX[3]))
    np.savez_compressed(DSM, z=z, lon=lon, lat=lat, source=DSM_URL, sha256=DSM_SHA256, credit=DSM_CREDIT)


def permission(t, mode, direction=None):
    for k in ACCESS[mode]:
        if direction and k+":"+direction in t:
            return t[k+":"+direction]
        if k in t:
            return t[k]
    return None


def uncertain(t):
    return (t.get("area") == "yes" or any(t.get(k) not in (None, "no") for k in (
        "construction", "proposed", "disused", "abandoned", "demolished", "indoor", "impassable", "ford",
        "locked", "seasonal", "opening_hours")) or t.get("location") == "indoor"
        or any(k.endswith(":conditional") for k in t))


def directions(t, mode):
    """Return permitted OSM forward/backward directions, not a proximity or travel-speed heuristic."""
    h = t.get("highway")
    if uncertain(t) or t.get("service") in ("driveway", "parking_aisle", "drive-through"):
        return ()
    flags = []
    for direction, sign in (("forward", 1), ("backward", -1)):
        permit = permission(t, mode, direction)
        if permit is not None and permit not in PUBLIC:
            continue
        public_service = h == "service" and t.get("service") in (None, "alley") and permit in PUBLIC
        if mode == "drive":
            if h not in ROAD | LINKS and not public_service:
                continue
            # Do not estimate vehicle dimensions or special permits.
            if any(k in t for k in ("maxwidth", "maxheight", "maxweight")):
                continue
            one = next((t[k] for k in ("oneway:motorcar", "oneway:motor_vehicle", "oneway:vehicle", "oneway")
                        if k in t), "yes" if h == "motorway" or t.get("junction") in ("roundabout", "circular") else "no")
        else:
            if h not in ROAD | LINKS | {"footway", "steps", "pedestrian", "path", "cycleway", "track"} and not public_service:
                continue
            foot = t.get("foot:"+direction, t.get("foot")) in PUBLIC
            sidewalk = (t.get("sidewalk") in ("both", "left", "right", "yes") or
                        any(t.get("sidewalk:"+s) == "yes" for s in ("both", "left", "right")))
            if (h in RISK or t.get("motorroad") == "yes") and not (foot or sidewalk):
                continue
            if h in ("cycleway", "path", "track") and not foot or t.get("sidewalk") == "separate" and not foot:
                continue
            if t.get("footway") == "access_aisle":
                continue
            one = t.get("oneway:foot", "no")
            if t.get("conveying") in ("forward", "backward"):
                one = "yes" if t["conveying"] == "forward" else "-1"
        if (one in ("no", "false", "0") or one in ("yes", "true", "1") and sign == 1 or one == "-1" and sign == -1):
            flags.append(sign)
    return tuple(flags)


def node_allowed(t, mode):
    if uncertain(t):
        return False
    permit = permission(t, mode)
    if permit is not None and permit not in PUBLIC:
        return False
    if not t.get("barrier") or t["barrier"] == "no":
        return True
    if t["barrier"] in ("block", "wall", "fence", "yes"):
        return False
    if t["barrier"] in ("kerb", "bollard", "cycle_barrier", "stile"):
        return mode == "walk"
    return permit in PUBLIC


class Network:
    def __init__(self, data, project):
        if data["credit"] != CREDIT or tuple(data["bbox_wsen"]) != BBOX or data["coord_scale"] != 10_000_000:
            raise ValueError("Invalid public network provenance or coordinate encoding")
        self.date = data["acquired_utc"][:10]
        self.ll = {n: (x, y) for n, x, y, *_ in data["nodes"]}
        self.xy = {n: project(x/1e7, y/1e7) for n, (x, y) in self.ll.items()}
        self.inside = {n for n, (x, y) in self.ll.items()
                       if BBOX[0] <= x/1e7 <= BBOX[2] and BBOX[1] <= y/1e7 <= BBOX[3]}
        self.node_tags = {row[0]: row[3] for row in data["nodes"] if len(row) > 3}
        self.ways = {i: (ns, t) for i, _, ns, t in data["ways"]}
        self.restrictions = data["restrictions"]


class Graph:
    """Edge-state Dijkstra with explicit directed node/via-way turn constraints. No invented edges."""
    def __init__(self, net, mode):
        self.mode = mode
        self.adj = defaultdict(list)
        self.nodes = set()
        self.starts = defaultdict(list)
        self.rules = []
        blocked = {n for n, t in net.node_tags.items() if not node_allowed(t, mode)}
        if mode == "walk":
            crossings = {n for n, t in net.node_tags.items()
                         if t.get("highway") == "crossing" or t.get("crossing") not in (None, "no")}
            for ns, t in net.ways.values():
                if t.get("footway") == "crossing" and directions(t, mode):
                    crossings.update(ns)
            # Sharing a car junction with a high-speed way is not proof of a pedestrian crossing.
            for ns, t in net.ways.values():
                if t.get("highway") in RISK and not directions(t, mode):
                    blocked.update(n for n in ns if n not in crossings)
        for rid, _, members, t in net.restrictions:
            if any(k in t.get("except", "").split(";") for k in ACCESS[mode][:-1]):
                continue
            kind = next((t["restriction:"+k] for k in ACCESS[mode][:-1] if "restriction:"+k in t),
                        t.get("restriction") if mode == "drive" else None)
            conditional = any(("restriction:"+k+":conditional") in t for k in ACCESS[mode][:-1]) or (
                mode == "drive" and "restriction:conditional" in t)
            if not kind and not conditional:
                continue
            via = [(k, i) for r, k, i in members if r == "via"]
            frm = [i for r, k, i in members if (r, k) == ("from", "way")]
            to = [i for r, k, i in members if (r, k) == ("to", "way")]
            if not frm or not to or conditional:
                for k, i in via:
                    blocked.update([i] if k == "node" else net.ways.get(i, ([], {}))[0])
                continue
            for a in frm:
                if a not in net.ways:
                    continue
                for b in to:
                    if len(via) == 1 and via[0][0] == "node":
                        turns = [(a, via[0][1], b)]
                    else:
                        seq = [a, *(i for k, i in via if k == "way"), b]
                        if (not via or any(k != "way" for k, _ in via) or not all(i in net.ways for i in seq)):
                            blocked.update(net.ways[a][0])
                            continue
                        turns = []
                        for prev, nxt in zip(seq, seq[1:]):
                            shared = set(net.ways[prev][0]).intersection(net.ways[nxt][0])
                            if len(shared) != 1:
                                raise ValueError(f"Ambiguous via-way turn in r{rid}; review before routing")
                            turns.append((prev, shared.pop(), nxt))
                    if kind == "no_u_turn" and len(turns) == 1 and a == b:
                        continue  # immediate driving reversals are never used
                    if not kind.startswith(("only_", "no_")):
                        raise ValueError(f"Unsupported turn restriction in r{rid}")
                    index = len(self.rules)
                    self.starts[turns[0][:2]].append((index, 0))
                    self.rules.append((kind.startswith("only_"), turns))
        for way, (ns, t) in net.ways.items():
            legal = directions(t, mode)
            if not legal:
                continue
            for a, b in zip(ns, ns[1:]):
                if a == b or a in blocked or b in blocked or a not in net.inside or b not in net.inside:
                    continue
                cost = math.dist(net.xy[a], net.xy[b])
                if cost <= 0:
                    continue
                self.nodes.update((a, b))
                for sign in legal:
                    src, dst = (a, b) if sign == 1 else (b, a)
                    self.adj[src].append((dst, way, cost))

    def follow(self, way, n, nxt, active):
        next_active = []
        for index, step in (*active, *self.starts.get((way, n), ())):
            only, seq = self.rules[index]
            _, junction, expected = seq[step]
            if n != junction:
                if nxt == way:
                    next_active.append((index, step))
                elif only:
                    return None
            elif nxt != expected:
                if only:
                    return None
            elif step == len(seq)-1:
                if not only:
                    return None
            else:
                next_active.append((index, step+1))
        return tuple(sorted(next_active))

    def search(self, origin):
        start = (origin, 0, 0, ())
        dist, self.parents, self.best = {start: 0.}, {}, {}
        heap = [(0., start)]
        while heap:
            cost, state = heapq.heappop(heap)
            if cost != dist[state]:
                continue
            n, prev, way, active = state
            self.best.setdefault(n, (cost, state))
            for dest, onto, length in self.adj.get(n, ()):
                if dest == prev:
                    continue
                pending = self.follow(way, n, onto, active)
                if pending is None:
                    continue
                key = (dest, n, onto, pending)
                if cost+length < dist.get(key, math.inf):
                    self.parents[key] = state
                    dist[key] = cost+length
                    heapq.heappush(heap, (cost+length, key))
        return self

    def route(self, end):
        if end not in self.best:
            return None
        cost, state = self.best[end]
        nodes, ways = [end], []
        while state in self.parents:
            ways.append(state[2])
            state = self.parents[state]
            nodes.append(state[0])
        return cost, nodes[::-1], ways[::-1]


# Reviewed, outdoor public references. No last-metre connector, platform access,
# driveway, drop-off/parking claim, or inferred building entrance. Pin each node
# to the particular public way it must STILL belong to when evidence is refreshed.
STREET_REFS = {
    "city-hall": (9775207909, 40614563), "municipal-library": (10706756399, 40606119),
    "lev-hair": (9775207903, 226737990), "community-center": (9031403629, 1060188290),
    "kedem-hotel": (3504919993, 56040129),
    "link": (9238766768, 1000884895), "victory": (493142630, 226737998),
}
JUNCTION_REFS = {
    # driving node + named approach; walking node + pedestrian approach
    "entrance-north": ((2143168890, 204311070), (6079771720, 709142538)),
    "entrance-central": ((12056728451, 641104252), (9238767290, 1000884988)),
    "entrance-south": ((12056728419, 1000884975), (12469519864, 1000884964)),
}
STOP_REFS = {
    # Independent stop ID/code + a reviewed nearby public roadway, not a route to a bus lane.
    "matam": (1803063002, "42656", (1775867489, 166103130), (1775867489, 166103130)),
    "sammy-ofer": (6088409368, "49985", (5745386327, 708472667), (5745386327, 708472667)),
    "hof-hacarmel": (1802982247, "46216", (3308337994, 227696328), (6574665236, 700124254)),
}
BLOCKED = {"police-station", "academics-building", "hahotrim-school", "heikhal-avner"}


def endpoint(p, net, mode):
    slug = p["id"]
    if p["status"] != "existing" or p.get("orientation_only") or slug in BLOCKED:
        raise ValueError("Private, sensitive and planned places have no journey records")
    if slug in JUNCTION_REFS:
        node, way = JUNCTION_REFS[slug][MODES.index(mode)]
        if p["osm_ref"] != "n"+str(JUNCTION_REFS[slug][0][0]):
            raise ValueError("Unmatched Route 4 junction")
        role = "junction" if mode == "drive" else "junction-road" if slug == "entrance-north" else "junction-path"
        limit, en, he = (1 if mode == "drive" else 90), p["name_en"], p["name_he"]
    elif slug in STOP_REFS:
        stop, ref, drive, walk = STOP_REFS[slug]
        tags = net.node_tags[stop]
        if (p["osm_ref"] != f"n{stop}" or tags.get("ref") != ref or tags.get("highway") != "bus_stop"
                or math.dist(p["pos_local"], net.xy[stop]) > 1):
            raise ValueError("The regional transit reference moved or changed identity")
        node, way = drive if mode == "drive" else walk
        role = "stop-path" if (slug, mode) == ("hof-hacarmel", "walk") else "stop-road"
        limit, en, he = 30, "", ""
    elif slug in STREET_REFS:
        node, way = STREET_REFS[slug]
        role, limit, en, he = "street", 60, "", ""
    elif p["kind"] == "street":
        if slug == "street-route-2":
            return "highway"  # never target a motorway carriageway as a place of arrival
        way = int(p["osm_ref"][1:])
        ns, tags = net.ways.get(way, ([], {}))
        if not ns or tags.get("highway") not in ROAD or tags.get("name:he", tags.get("name")) is None:
            return "reference"
        # Must lie on the directory's specific source way, not just a similarly named road.
        if LineString([net.xy[n] for n in ns]).distance(Point(p["pos_local"])) > 1:
            return "reference"
        node = min(ns, key=lambda n: (math.dist(p["pos_local"], net.xy[n]), n))
        role, limit, en, he = "street", 40, p["name_en"], p["name_he"]
    else:
        return "reference"  # new, unreviewed site
    if way not in net.ways or node not in net.ways[way][0] or node not in net.inside:
        return "reference"
    gap = math.dist(p["pos_local"], net.xy[node])
    if gap > limit:
        return "reference"
    t = net.ways[way][1]
    if role == "stop-road" and t.get("name:en") != ("Pinhas Ve Avraham Rutenberg" if slug == "sammy-ofer" else "Andrei Sakharov"):
        return "reference"
    if role in ("junction-path", "stop-path") and t.get("highway") != "footway":
        return "reference"
    if role == "junction-road" and (t.get("name:en") != "Herzl" or t.get("highway") != "tertiary"):
        return "reference"
    if not directions(t, mode) or not node_allowed(net.node_tags.get(node, {}), mode):
        return "access"
    if not en:
        if role == "stop-path":
            en, he = "Hof HaCarmel public footway", "שביל ציבורי ליד חוף הכרמל"
        else:
            en, he = t.get("name:en"), t.get("name:he") or t.get("name")
            if not en or not he:
                return "reference"
    return [node, way, *net.ll[node], round(gap), role, en, he]


class TerrainProfile:
    """Terrain (not pavement) rise/fall; no seam jumps, bridge decks or gap filling."""
    def __init__(self, ground, ev, out):
        self.ground, self.bounds, self.inv, self.origin = ground, ev.region.bounds, ev.inv, ev.origin
        self.existing_file, self.existing_site = out / "terrain-site-existing.glb", None
        with np.load(DSM, allow_pickle=False) as d:
            if str(d["source"]) != DSM_URL or str(d["sha256"]) != DSM_SHA256 or str(d["credit"]) != DSM_CREDIT:
                raise ValueError("Unmatched external DSM provenance")
            self.z, self.lon, self.lat = d["z"], d["lon"], -d["lat"]

    def heights(self, p, mesh):
        x, n = np.array(p).T
        if mesh:
            z = self.ground.region.sample(x, n)
            # Exactly the regional mesh's site hole. Use the EXISTING site surface,
            # not proposed planning grades or the nearest regional mesh edge.
            xs, ns, _ = self.ground.site
            inside = np.where(~np.isfinite(z) & (x >= xs[0]) & (x <= xs[-1]) & (n >= ns[0]) & (n <= ns[-1]))[0]
            if len(inside):
                if self.existing_site is None:
                    v = trimesh.load(self.existing_file, force="mesh", process=False).vertices
                    ex, en = np.unique(v[:, 0]), np.unique(-v[:, 2])
                    if not np.array_equal(ex, xs) or not np.array_equal(en, ns):
                        raise ValueError("Existing mesh does not fill the regional site hole")
                    h = np.full((len(en), len(ex)), np.nan)
                    h[np.searchsorted(en, -v[:, 2]), np.searchsorted(ex, v[:, 0])] = v[:, 1]
                    self.existing_site = h
                for i in inside:
                    z[i] = grid_height(xs, ns, self.existing_site, x[i], n[i])
            return z
        lon, lat = self.inv.transform(x+self.origin[0], n+self.origin[1])
        lat = -lat
        i, j = np.searchsorted(self.lon, lon)-1, np.searchsorted(self.lat, lat)-1
        valid = (i >= 0) & (i+1 < len(self.lon)) & (j >= 0) & (j+1 < len(self.lat))
        z = np.full(len(p), np.nan)
        i, j = i[valid], j[valid]
        a = (lon[valid]-self.lon[i])/(self.lon[i+1]-self.lon[i])
        b = (lat[valid]-self.lat[j])/(self.lat[j+1]-self.lat[j])
        zz = self.z[j, i]*(1-a)*(1-b)+self.z[j, i+1]*a*(1-b)+self.z[j+1, i]*(1-a)*b+self.z[j+1, i+1]*a*b
        z[valid] = zz
        return z

    def measure(self, xy, ways, net):
        west, south, east, north = self.bounds
        chunks = {True: [], False: []}
        for (x, n), (xx, nn), way in zip(xy, xy[1:], ways):
            t = net.ways[way][1]
            if any(t.get(k) not in (None, "no") for k in ("bridge", "tunnel")):
                continue
            dx, dn = xx-x, nn-n
            cuts = sorted({0., 1., *(v for delta, start, limits in ((dx, x, (west, east)), (dn, n, (south, north)))
                                      if delta for lim in limits if 0 < (v := (lim-start)/delta) < 1)})
            length = math.hypot(dx, dn)
            for a, b in zip(cuts, cuts[1:]):
                mid = (a+b)/2
                mesh = west <= x+dx*mid <= east and south <= n+dn*mid <= north
                steps = max(1, math.ceil((b-a)*length/30))
                chunk = [(x+dx*f, n+dn*f) for f in np.linspace(a, b, steps+1)]
                chunks[mesh].append((chunk, (b-a)*length/steps))
        covered, gain, loss = [], 0., 0.
        for mesh, parts in chunks.items():
            measured = 0.
            if parts:
                z = self.heights([p for pts, _ in parts for p in pts], mesh)
                at = 0
                for pts, step in parts:
                    delta = np.diff(z[at:at+len(pts)])
                    delta = delta[np.isfinite(delta)]
                    measured += len(delta)*step
                    gain += np.maximum(delta, 0).sum()
                    loss += np.maximum(-delta, 0).sum()
                    at += len(pts)
            covered.append(round(measured))
        return [*covered, round(gain), round(loss)]


def geometry(routes, xy):
    """Share directed chains across all selected paths; simplify ONLY the inset, never the distance."""
    before, after = defaultdict(set), defaultdict(set)
    ends = set()
    for ns in routes:
        ends.update((ns[0], ns[-1]))
        for a, b in zip(ns, ns[1:]):
            before[b].add(a)
            after[a].add(b)
    split = ends | {n for n in before if len(before[n]) != 1 or len(after[n]) != 1}
    indices, lines, paths = {}, [], []
    for ns in routes:
        refs, start = [], 0
        for j in range(1, len(ns)):
            if ns[j] not in split:
                continue
            ids = tuple(ns[start:j+1])
            if ids not in indices:
                pts = [(round(x), round(y)) for x, y in LineString([xy[n] for n in ids]).simplify(6).coords]
                packed = [*pts[0]]
                for (x, y), (xx, yy) in zip(pts, pts[1:]):
                    packed.extend((xx-x, yy-y))
                indices[ids] = len(lines)
                lines.append(packed)
            refs.append(indices[ids])
            start = j
        paths.append(refs)
    return lines, paths


def build_routes(directory, ev, ground, out):
    net = Network(json.loads(gzip.decompress(NETWORK.read_bytes())), ev.project)
    names = {t.get("name:he", t.get("name")) for ns, t in net.ways.values() if ORIGIN in ns and directions(t, "drive")}
    if not {"הברוש", "האלון"} <= names or math.dist(net.xy[ORIGIN], directory["public_road_origin"]["pos_local"]) > .1:
        raise ValueError("Unverified public-road journey origin")
    terrain = TerrainProfile(ground, ev, out)
    refs, raw_paths, rows, journeys, stats = [], [], [], {}, {}
    places = {p["id"]: p for p in directory["items"] if p["status"] == "existing" and p["id"] not in BLOCKED
              and not p.get("orientation_only") and (p["kind"] != "landmark" or p["id"] in STREET_REFS)}
    for mode in MODES:
        graph = Graph(net, mode).search(ORIGIN)
        stats[mode] = [len(graph.nodes), sum(map(len, graph.adj.values())), len(graph.best)]
        index = MODES.index(mode)
        for slug, p in places.items():
            if slug == "street-route-4":
                continue
            point = endpoint(p, net, mode)
            if isinstance(point, str):
                result = point
            elif (path := graph.route(point[0])) is None:
                result = "disconnected"
            else:
                length, ns, ways = path
                if point not in refs:
                    refs.append(point)
                result = [refs.index(point), round(length), *terrain.measure([net.xy[n] for n in ns], ways, net)]
                raw_paths.append(ns)
                rows.append(result)
            journeys.setdefault(slug, []).append(result)
        # Shortest *network* approach to one of the three corroborated Route 4
        # junctions. Reuse its role/endpoint: never stop on the high-speed trunk.
        options = [journeys[j][index] for j in JUNCTION_REFS if isinstance(journeys[j][index], list)]
        journeys.setdefault("street-route-4", []).append(min(options, key=lambda row: row[1]) if options else "disconnected")
    lines, paths = geometry(raw_paths, net.xy)
    for row, path in zip(rows, paths):
        row.append(path)
    data = {"v": 1, "origin": ORIGIN, "date": net.date, "directory_date": directory["verified_date"],
            "credit": CREDIT, "dsm": DSM_URL, "dsm_credit": DSM_CREDIT, "endpoints": refs, "segments": lines, "routes": journeys}
    if len(gzip.compress(encoded(data), 6)) > MAX_GZIP:
        raise ValueError("Regional route companion exceeds its 7,000-byte gzip release budget")
    return data, stats


def encoded(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def refresh():
    """Eight sequential bounding boxes below the OSM API node limit. Retain no user or POI inventory."""
    nodes, ways, restrictions = {}, {}, {}
    west, south, east, north = BBOX
    tiles = []
    for j in range(4):
        for i in range(2):
            bbox = ",".join(f"{v:.6f}" for v in (west + i*(east-west)/2, south + j*(north-south)/4,
                                                  west + (i+1)*(east-west)/2, south + (j+1)*(north-south)/4))
            r = requests.get(OSM_API, params={"bbox": bbox}, timeout=(8, 90), headers={
                "User-Agent": "AyeletHaCarmel3D/1.0 (bounded offline public wayfinding)"})
            r.raise_for_status()
            for el in r.json()["elements"]:
                kind, tags, key = el["type"], el.get("tags", {}), el["id"]
                if kind == "node":
                    row = [key, round(el["lon"]*1e7), round(el["lat"]*1e7)]
                    t = policy_tags(el)
                    if key not in STOPS:
                        for k in ("name", "name:en", "name:he", "ref", "public_transport"):
                            t.pop(k, None)
                    if t:
                        row.append(t)
                    dest = nodes
                elif kind == "way" and "highway" in tags:
                    dest, row = ways, [key, el["version"], el["nodes"], policy_tags(el)]
                elif kind == "relation" and tags.get("type", "").startswith("restriction"):
                    dest, row = restrictions, [key, el["version"], [[m["role"], m["type"], m["ref"]]
                                               for m in el["members"]], policy_tags(el)]
                else:
                    continue
                if key in dest and dest[key] != row:
                    raise ValueError(f"{kind} {key} changed between tile reads; review before refresh")
                dest[key] = row
            tiles.append(bbox)
    kept = {n for _, _, ns, _ in ways.values() for n in ns} | STOPS
    if not (kept <= nodes.keys() and ORIGIN in kept and len(ways) >= 1000):
        raise ValueError("Incomplete bounded OSM network; last snapshot preserved")
    evidence = {"credit": CREDIT, "acquired_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "bbox_wsen": BBOX, "api": OSM_API, "tiles": tiles, "coord_scale": 10_000_000,
                "nodes": [nodes[k] for k in sorted(kept)], "ways": [ways[k] for k in sorted(ways)],
                "restrictions": [restrictions[k] for k in sorted(restrictions)]}
    raw = gzip.compress(encoded(evidence), mtime=0)
    pending = NETWORK.with_suffix(".pending")
    pending.write_bytes(raw)
    pending.replace(NETWORK)
    print(evidence["acquired_utc"], len(ways), "ways;", len(kept), "nodes;", len(restrictions), "restrictions;", len(raw), "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-osm", action="store_true")
    parser.add_argument("--pin-dsm", action="store_true")
    args = parser.parse_args()
    if args.refresh_osm:
        refresh()
    if args.pin_dsm:
        pin_dsm()
