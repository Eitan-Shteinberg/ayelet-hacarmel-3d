"""Screen illustrative passenger-car alignments, not surveyed or permitted access."""
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Point, Polygon, box, shape

from roads import crosswalk_layout, road_surfaces


CHEEK = .22
# Conservative scene-screening envelopes, not a local code or accessibility certification.
MAX_GRADE = .18
MAX_CROSSFALL = .08
TURN_RADIUS = 5.5
TURNS = (0, 15, -15, 30, -30, 45, -45, 60, -60, 72, -72, 80, -80)
FRONTAGE = {"1": None, "8": "414", "16": "414",
            **dict.fromkeys(map(str, range(3, 8)), "423"),
            **dict.fromkeys(map(str, range(29, 32)), "421"),
            **dict.fromkeys(map(str, range(32, 38)), "422")}


def plan_masks(cells):
    parcels = {c["num"]: shape(c["geometry_local"]) for c in cells}
    _, asphalt, _ = road_surfaces([parcels[c["num"]] for c in cells if c["group"] == "road"])
    curbs = {k: parcels[k].intersection(asphalt) for k in ("501", "502")}
    crossings = shapely.union_all([landing for _, landing, _ in crosswalk_layout(asphalt)])
    allowed = {}
    for pid, strip in FRONTAGE.items():
        road = "501" if pid in ("1", "8", "16") else "502"
        parts = [parcels[pid], parcels[road]]
        if strip:
            parts.append(parcels[strip])
        allowed[pid] = shapely.union_all(parts, grid_size=.005).buffer(.02)
    return curbs, allowed, crossings


def fixture_mask(out, crossings):
    lamps = json.loads((out / "proposed-infrastructure.json").read_bytes())["lamps"]
    trees = json.loads((out / "carmel-trees.json").read_bytes())
    return shapely.union_all([crossings,
        *(Point(x,-z).buffer(.94, quad_segs=5) for street in lamps.values() for x,_,z,_ in street),
        *(Point(t[0],-t[2]).buffer(.31, quad_segs=4) for t in trees if abs(t[0]) < 160 and abs(t[2]) < 420)])


def apartment_neighbors(buildings, exclude):
    rects = []
    for b in buildings:
        if b is exclude:
            continue
        ca, sa = math.cos(b["angle_rad"]), math.sin(b["angle_rad"])
        cx, cn = b["center_local"]
        local = shapely.union_all([box(v.get("balcony_u0", v["u0"]),v["v0"],v["u1"],v["v1"]) for v in b["volumes"]])
        rects.append(affine_transform(local,[ca,-sa,sa,ca,cx,cn]))
    return shapely.union_all(rects)


class ShippedGround:
    """Vectorized interpolation of the regular shipped site GLB's SW–NE triangles."""
    def __init__(self, vertices):
        self.x, self.n = np.unique(vertices[:, 0]), np.unique(-vertices[:, 2])
        self.z = np.full((len(self.n),len(self.x)), np.nan)
        self.z[np.searchsorted(self.n,-vertices[:,2]),np.searchsorted(self.x,vertices[:,0])] = vertices[:,1]

    def __call__(self, x, n):
        i, j = np.searchsorted(self.x,x)-1, np.searchsorted(self.n,n)-1
        if np.any((i < 0) | (i >= len(self.x)-1) | (j < 0) | (j >= len(self.n)-1)):
            raise ValueError("Garage query outside shipped site")
        a = (x-self.x[i])/(self.x[i+1]-self.x[i])
        b = (n-self.n[j])/(self.n[j+1]-self.n[j])
        return (self.z[j,i]*(1-np.maximum(a,b)) + self.z[j+1,i+1]*np.minimum(a,b)
                + self.z[j,i+1]*np.maximum(0,a-b) + self.z[j+1,i]*np.maximum(0,b-a))


def outer_edges(edges):
    across = edges[:,1]-edges[:,0]
    return edges+np.array([-CHEEK,CHEEK])[None,:,None]*(
        across/np.linalg.norm(across,axis=1)[:,None])[:,None,:]


def footprint(edges):
    outer = outer_edges(edges)
    return Polygon(np.vstack((outer[:,0],outer[::-1,1])))


def stations(edges):
    return edges[:,0,None,:]+np.linspace(0,1,5)[None,:,None]*(edges[:,1]-edges[:,0])[:,None,:]


def route_width(edges):
    direction = np.diff(np.mean(edges,axis=1),axis=0)
    direction /= np.linalg.norm(direction,axis=1)[:,None]
    across = edges[:,1]-edges[:,0]
    return min(np.min(abs(direction[:,0]*v[:,1]-direction[:,1]*v[:,0])) for v in (across[:-1],across[1:]))


def slopes(points, top):
    def grade(axis):
        distance = np.linalg.norm(np.diff(points,axis=axis),axis=-1)
        return float(np.max(abs(np.diff(top,axis=axis))/distance))
    return grade(0), grade(1)


def local_mask(geom, building):
    cx, cn = building["center_local"]
    ca, sa = math.cos(building["angle_rad"]), math.sin(building["angle_rad"])
    return affine_transform(geom.intersection(box(cx-95,cn-95,cx+95,cn+95)),[ca,sa,-sa,ca,-cx*ca-cn*sa,cx*sa-cn*ca])


class RouteSurvey:
    def __init__(self, building, world, grade, road, walls, allowed, fixtures):
        self.world, self.grade = world, grade
        self.road = local_mask(road, building)
        self.walls, self.allowed, self.fixtures = [local_mask(m,building) for m in (walls,allowed,fixtures)]
        for g in (self.road,self.walls,self.allowed,self.fixtures):
            shapely.prepare(g)
        self.counts = dict(tested=0, oblique_tested=0, within_frontage=0, wall_clear=0, fixture_clear=0,
                           grade_ok_ignoring_walls=0, feasible=0)
        self.curb_stations = set()
        self.best_grade = math.inf

    def sweep(self, face, vc, sign, width, degrees):
        # A true-width circular turn starts perpendicular to the mouth. The
        # ensuing straight legs meet the modeled curb individually, so the end
        # edge follows the street instead of terminating halfway over a walk.
        theta = math.radians(degrees)
        angles = np.linspace(0,theta,max(1,math.ceil(TURN_RADIUS*abs(theta)/.60))+1) if theta else np.array([0.])
        cos, sin = np.cos(angles),np.sin(angles)
        mid = np.column_stack((face+sign*TURN_RADIUS*abs(sin), vc+np.sign(theta)*TURN_RADIUS*(1-cos)))
        across = np.column_stack((-sign*sin, cos))
        arc = mid[:,None,:]+np.array([-width/2,width/2])[None,:,None]*across[:,None,:]
        direction = np.array([sign*cos[-1], sin[-1]])
        lengths = []
        for start in arc[-1]:
            hit = LineString([start,start+direction*55]).intersection(self.road)
            if hit.is_empty:
                return None
            length = Point(start).distance(hit)
            if length < .25:
                return None
            lengths.append(length)
        ts = np.linspace(0,1,math.ceil(max(lengths)/.60)+1)[1:]
        straight = arc[-1:]+ts[:,None,None]*np.array(lengths)[None,:,None]*direction
        edges = np.round(np.concatenate([arc, straight]),3)
        if np.max(np.linalg.norm(edges[-1]-edges[0],axis=1)) > 52:
            return None
        return edges

    def heights(self, uv):
        return np.broadcast_to(self.grade(*self.world(uv[...,0],uv[...,1])),uv.shape[:-1])

    def paving(self, edges, sill):
        pts = stations(edges)
        bed = self.heights(pts)
        dist = np.vstack((np.zeros(5),np.cumsum(np.linalg.norm(np.diff(pts,axis=0),axis=-1),axis=0)))
        # The blend ends at or before the LAST paving row even on a short
        # partial apron. Its terminal top (not just the buried toe) meets grade.
        fade = np.maximum(0,1-dist/np.minimum(1.65,dist[-1]))
        top = np.round(bed+.045+(sill-bed[0]-.045)*fade,3)
        longitudinal, cross = slopes(pts, top)
        if longitudinal > MAX_GRADE or cross > MAX_CROSSFALL:
            # Try bounded grading as well as a terrain-following alignment.
            # Raise low stations only: there is no imaginary cut through the
            # unchanged GLB. The door and every curb/partial endpoint are fixed.
            along = dist*(MAX_GRADE-.006)
            across = np.column_stack((np.zeros(len(bed)),np.cumsum(
                np.linalg.norm(np.diff(pts,axis=1),axis=-1),axis=1)))*(MAX_CROSSFALL-.006)
            design = bed+.035
            design[[0,-1]] = top[[0,-1]]
            for _ in range(2):
                for axis, constraint in ((0,along),(1,across)):
                    design = np.maximum.accumulate(design+constraint,axis=axis)-constraint
                    design = np.flip(np.maximum.accumulate(np.flip(design-constraint,axis),axis=axis),axis)+constraint
            design = np.round(np.minimum(design,bed+.45),3)
            design[[0,-1]] = top[[0,-1]]
            g, c = slopes(pts,design)
            if max(g/MAX_GRADE,c/MAX_CROSSFALL) < max(longitudinal/MAX_GRADE,cross/MAX_CROSSFALL):
                top, longitudinal, cross = design, g, c
        return pts, bed, top, longitudinal, cross

    def full(self, edges, sills, width):
        self.curb_stations.add(tuple(np.rint(np.mean(edges[-1],axis=0)).astype(int)))
        poly = footprint(edges)
        if (not poly.is_valid or not self.allowed.covers(poly) or route_width(edges)<width-.08 or
                poly.intersection(self.road).area > .14 or
                any(Point(x).distance(self.road.boundary)>.045 for x in stations(edges[-1:])[0])):
            return None
        counts = self.counts
        counts["within_frontage"] += 1
        wall_clear = not self.walls.intersects(poly)
        fixture_clear = not self.fixtures.intersects(poly)
        counts["wall_clear"] += int(wall_clear)
        counts["fixture_clear"] += int(wall_clear and fixture_clear)
        accepted = []
        for i,sill in enumerate(sills):
            _, _, _, grade, cross = self.paving(edges,sill)
            self.best_grade = min(self.best_grade,grade)
            if grade <= MAX_GRADE and cross <= MAX_CROSSFALL:
                accepted.append((grade,cross,i))
        counts["grade_ok_ignoring_walls"] += int(bool(accepted) and fixture_clear)
        if not (accepted and wall_clear and fixture_clear):
            return None
        counts["feasible"] += 1
        return min(accepted,key=lambda t:t[0]+.4*t[1]+.01*t[2])

    def partial(self, edges, sill):
        # Examine the usable near-door portion on several alignments, without
        # crossing the first solid. A steep grade tie is not a vehicle link.
        mids = edges.mean(axis=1)
        run = np.r_[0,np.cumsum(np.linalg.norm(np.diff(mids,axis=0),axis=1))]
        candidates = []
        for length in (3.4,2.4,1.6,.90):
            if length >= run[-1]:
                continue
            i = np.searchsorted(run,length)
            end = edges[i-1]+(edges[i]-edges[i-1])*(length-run[i-1])/(run[i]-run[i-1])
            # A requested stop can coincide with a millimetre-rounded sweep
            # station. Do not emit a zero-run final triangle/undefined grade.
            n = i-1 if i>1 and np.min(np.linalg.norm(end-edges[i-1],axis=1)) < .02 else i
            cut = np.round(np.concatenate((edges[:n],end[None,:,:])),3)
            poly = footprint(cut)
            if (not poly.is_valid or np.min(np.linalg.norm(np.diff(stations(cut),axis=0),axis=-1)) < .001
                    or not self.allowed.covers(poly) or self.walls.intersects(poly)
                    or self.fixtures.intersects(poly)):
                continue
            _, _, _, grade, cross = self.paving(cut,sill)
            limited = grade>MAX_GRADE or cross>MAX_CROSSFALL
            if limited and length > .90:
                continue  # A steep, stone-faced sill collar is not a drivable forecourt.
            candidates.append(((limited,grade+.4*cross+.035*abs(length-(.90 if limited else 2.4))),
                               cut, grade, cross))
        return min(candidates,key=lambda x:x[0]) if candidates else None

    def export(self, edges, sill, extent, angle):
        _, bed, top, grade, cross = self.paving(edges,sill)
        toe = np.minimum(bed[:,[0,-1]], self.heights(outer_edges(edges)))-.35
        toe[-1] = np.minimum(toe[-1],np.min(bed[-1])-.35)
        return {"extent":extent, "confidence":"scenario_estimate", "turn_deg":angle,
                "edges_uv":edges.reshape(-1,4).tolist(), "stations":np.round(np.column_stack((top,toe)),3).tolist(),
                "peak_grade_pct":round(100*grade,1), "peak_crossfall_pct":round(100*cross,1),
                "clear_width_m":round(float(route_width(edges)),2),
                "search":{**self.counts, "distinct_curb_stations":len(self.curb_stations),
                          "grade_limit_pct":100*MAX_GRADE, "crossfall_limit_pct":100*MAX_CROSSFALL,
                          "best_peak_grade_pct":round(self.best_grade*100,1) if np.isfinite(self.best_grade) else None}}


def audit_cells(work):
    full = work / "plan-cells-local.json"
    if full.is_file():
        return json.loads(full.read_bytes())["cells"]
    here = Path(__file__).parent
    cells = json.loads((here / "infrastructure-plan.json").read_bytes())["cells"]
    return cells + json.loads((here / "garage-frontages.json").read_bytes())["cells"]
