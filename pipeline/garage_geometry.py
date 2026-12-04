"""Illustrative garage mouths and forecourts in the rendered building's metre frame."""
import math

import numpy as np
import shapely
from shapely.geometry import Polygon, box
from garage_routes import RouteSurvey, TURNS


JAMB = .30
HEADROOM = 2.44
LINTEL = .17
COLUMNS = 5


def outside_box(box, void):
    """Partition an axis-aligned structural box around its intersection with a void."""
    axes = "yuv"
    if any(box[k+"1"] <= void[k+"0"] or box[k+"0"] >= void[k+"1"] for k in axes):
        return [box]
    middle, pieces = box.copy(), []
    for k in axes:
        lo, hi = k+"0", k+"1"
        if middle[lo] < void[lo]:
            pieces.append({**middle, hi: void[lo]})
            middle[lo] = void[lo]
        if middle[hi] > void[hi]:
            pieces.append({**middle, lo: void[hi]})
            middle[hi] = void[hi]
    return pieces


def physical_parts(volume):
    cut = volume.get("garage_recess")
    return outside_box(volume, cut) if cut else [volume]


def world_frame(building):
    cx, cn = building["center_local"]
    ca, sa = math.cos(building["angle_rad"]), math.sin(building["angle_rad"])
    return lambda u, v: (cx+u*ca-v*sa, cn+u*sa+v*ca)


def wall_footprint(mesh):
    # Coping is wider than the masonry; use the full projected caps.
    caps = mesh.triangles[mesh.face_normals[:, 1] > .01]
    return shapely.union_all(shapely.polygons(caps[:, :, [0, 2]] * [1, -1]), grid_size=.005)


def road_cell(plot):
    return "501" if plot in ("1", "8", "16") else "502"


def _intersects(a, b):
    return all(a[k+"0"] < b[k+"1"] and b[k+"0"] < a[k+"1"] for k in "uvy")


def _mouth(world, height, side, face, vc, width, solids, lift=0.):
    sign = 1 if side == "east" else -1
    vs = np.linspace(vc-width/2, vc+width/2, COLUMNS)
    sample = lambda u, v: height(*world(u, v))
    ground = np.broadcast_to(sample(face, vs), vs.shape)
    sill = round(float(max(ground))+.025+lift, 2)
    shutter = np.broadcast_to(sample(face-sign*.12, vs), vs.shape)
    if any(abs(sill-h[2]) > .249 or max(abs(sill-h[[0, -1]])) > .449 for h in (ground,shutter)):
        return None

    # A shallow portico is sufficient when a fixed upper floor/core prevents
    # a deeper entrance. Only E6's east apartment backs may be locally notched.
    for depth in (4.6, 3.2, 1.65):
        back = round(face-sign*depth, 2)
        bay = dict(u0=min(face, back), u1=max(face, back), v0=round(vs[0]-JAMB, 2),
                   v1=round(vs[-1]+JAMB, 2), y0=sill, y1=round(sill+HEADROOM+LINTEL, 2))
        overhead = [s["y0"] for s in solids if _intersects(bay, s)]
        if overhead:
            bay["y1"] = round(min(overhead), 2)
        if bay["y1"]-sill >= 2.25+LINTEL-.001:
            break
    else:
        return None

    return bay


def fit_garage(building, plot, height, roads, walls, *, allowed=None, fixtures=None):
    volumes = building["volumes"]
    old, = [v for v in volumes if v.get("garage_side")]
    side = old["garage_side"]
    face = old["u1" if side == "east" else "u0"]
    world = world_frame(building)
    road_id = road_cell(plot)
    mid = (old["v0"]+old["v1"])/2
    fixed = [v for v in volumes if v["kind"] == "core" or (v["kind"] == "unit_slab" and plot != "1")]
    fixed += [{**v, "u0": v["balcony_u0"], "u1": v["u0"], "y0": v["y0"]-.28, "y1": v["y0"]}
              for v in volumes if v["kind"] == "unit_slab"]
    survey = RouteSurvey(building, world, height, roads[road_id], walls,
                         allowed if allowed is not None else box(-10000,-10000,10000,10000),
                         fixtures if fixtures is not None else Polygon())
    full, partial = [], []
    for width in (4., 3.5):
        half = width/2 + JAMB + .25
        for vc in np.arange(old["v0"]+half, old["v1"]-half, .50):
            vc = round(vc,2)
            bay = _mouth(world,height,side,face,vc,width,fixed)
            if not bay:
                continue
            higher = _mouth(world,height,side,face,vc,width,fixed,lift=.10)
            bays = [bay,higher] if higher else [bay]
            for turn in TURNS:
                survey.counts["tested"] += 1
                survey.counts["oblique_tested"] += int(bool(turn))
                edges = survey.sweep(face,vc,1 if side == "east" else -1,width,turn)
                if edges is None:
                    continue
                metrics = survey.full(edges,[b["y0"] for b in bays],width)
                bias = .0018*abs(vc-mid)+.0075*abs(turn)/80
                if metrics:
                    grade, cross, i = metrics
                    run = np.sum(np.linalg.norm(np.diff(edges.mean(axis=1),axis=0),axis=1))
                    full.append((grade+.4*cross+bias+.002*run+.01*i,bays[i],edges,turn))
                elif not full and turn in (0,-45,45,-72,72):
                    cut = survey.partial(edges,bay["y0"])
                    if cut:
                        (steep, cost), path, _, _ = cut
                        partial.append(((steep,cost+bias),bay,path,turn))
        if full:
            break
    if not full and not partial:
        raise ValueError(f"No grounded garage throat for {building['code']}")
    _, bay, path, turn = min(full or partial, key=lambda x: x[0])
    c = survey.counts
    extent = ("road_edge" if full else "frontage_limit" if not c["within_frontage"] else
              "retaining_wall" if not c["wall_clear"] else "fixture_conflict" if not c["fixture_clear"] else "steep_grade")
    approach = survey.export(path,bay["y0"],extent,turn)
    approach["road_cell"] = road_id
    approach["role"] = "illustrative_curb_link" if full else "threshold_transition_only"
    if not full:
        street = "5" if road_id == "501" else "3"
        approach["limitation_en"] = (f"Threshold paving only, not a vehicle route to Street {street}. "
            f"{c['wall_clear']}/{c['within_frontage']} frontage alignments cleared the modeled walls; "
            f"{c['grade_ok_ignoring_walls']} met the grade and fixture checks with walls ignored. "
            "Neither the wall nor a vehicle entrance was surveyed.")
        approach["limitation_he"] = (f"ריצוף סף בלבד, לא נתיב רכב לרחוב {street}. "
            f"{c['wall_clear']} מתוך {c['within_frontage']} תוואים נמנעו מהקירות במודל; "
            f"{c['grade_ok_ignoring_walls']} עמדו בבדיקות השיפוע והמכשולים ללא הקירות. "
            "הקיר וכניסת הרכב אינם מבוססים על מדידה.")
    old.pop("garage_side")

    kept = []
    for vol in volumes:
        if vol["kind"] in ("parking", "foundation"):
            kept.extend(outside_box(vol, bay))
        elif vol["kind"] == "unit_slab" and _intersects(vol, bay):
            assert plot == "1" and bay["u0"] > vol["u0"]
            kept.append({**vol, "garage_recess": bay})
        else:
            kept.append(vol)
    # Keep the new threshold load-bearing even where it bridges the old
    # lower podium roof. Do not pour foundation into an occupied floor.
    base = {**bay, "kind": "foundation", "y0": min(v["y0"] for v in volumes), "y1": bay["y0"]}
    feet = [base]
    for v in kept:
        if v["kind"] in ("parking", "foundation", "unit_slab", "core"):
            for other in physical_parts(v):
                feet = [p for f in feet for p in outside_box(f, other)]
    building["volumes"] = [*kept, *feet, {**bay, "kind": "parking", "garage_side": side, "garage": approach}]
