"""Stage 5 measurements on shipped door/forecourt geometry and the proposed triangles."""
import numpy as np
from shapely.geometry import Point

from garage_geometry import JAMB, LINTEL, physical_parts, road_cell, world_frame
from garage_routes import MAX_GRADE, MAX_CROSSFALL, footprint, outer_edges, route_width, slopes, stations


def check_garage(building, plot, ground, roads, walls, *, allowed=None, fixtures=None):
    """Return (errors, measurements) using the release's mapped frontage boundaries."""
    volumes = building["volumes"]
    entries = [v for v in volumes if v.get("garage_side") or "garage" in v]
    errors = []
    if len(entries) != 1:
        return [f"expected one physical garage mouth, found {len(entries)}"], None
    bay = entries[0]
    g = bay.get("garage", {})
    side = "east" if plot in ("1", "3", "4", "5", "6", "7") else "west"
    if (bay["kind"] != "parking" or bay.get("garage_side") != side or g.get("road_cell") != road_cell(plot)
            or g.get("confidence") != "scenario_estimate" or
            g.get("extent") not in ("road_edge", "retaining_wall", "steep_grade","frontage_limit","fixture_conflict")):
        return ["missing/mislabeled illustrative parking geometry or wrong frontage"], None
    try:
        rows = np.asarray(g["stations"], dtype=float)
        edges = np.asarray(g["edges_uv"], dtype=float).reshape(-1,2,2)
    except (KeyError, TypeError, ValueError):
        return ["missing/invalid apron or cheek stations"], None
    if (rows.ndim != 2 or rows.shape[1] != 7 or len(rows) < 2 or len(edges) != len(rows) or
            not np.isfinite(rows).all() or not np.isfinite(edges).all()):
        return ["nonfinite/incomplete apron and cheek geometry"], None
    sign = 1 if side == "east" else -1
    world = world_frame(building)
    face = bay["u1" if sign == 1 else "u0"]
    sill = bay["y0"]
    lo, hi = bay["v0"]+JAMB, bay["v1"]-JAMB
    if not (hi-lo >= 3.49 and bay["u1"]-bay["u0"] >= 1.64 and
            bay["y1"]-sill-LINTEL >= 2.249 and np.all(sign*(edges[-1,:,0]-face) > .3)):
        errors.append("undersized mouth/clear headroom or non-outward apron")
    if not np.allclose(rows[0, :5], sill, atol=.002, rtol=0):
        errors.append("apron disconnected from the actual parking sill")
    if not np.allclose(edges[0],[[face,lo],[face,hi]],atol=.002,rtol=0):
        errors.append("paving does not start on the full physical threshold")
    vs = np.linspace(lo, hi, 5)
    delta = np.array([[sill-ground(*world(u, v)) for v in vs] for u in
                      (face, face-sign*.12)])  # mouth and visible recessed shutter face
    center = abs(delta[:, 2]).max()
    edge = abs(delta[:, [0, -1]]).max()
    if not (center <= .25 and edge <= .45):
        errors.append(f"ungrounded threshold: center {center:.3f} m, edge {edge:.3f} m")

    cuts = [v for v in volumes if "garage_recess" in v]
    for slab in cuts:
        if (plot != "1" or slab["kind"] != "unit_slab" or
                any(slab["garage_recess"][k+s] != bay[k+s] for k in "uvy" for s in "01") or
                bay["u0"] <= slab["u0"] or len(physical_parts(slab)) < 2):
            errors.append("unexpected apartment recess")
    for v in volumes:
        if v is bay or v["kind"] not in ("parking", "core", "unit_slab", "foundation"):
            continue
        if any(all(min(bay[k+"1"], p[k+"1"]) > max(bay[k+"0"], p[k+"0"]) for k in "uvy")
               for p in physical_parts(v)):
            errors.append(f"garage body intersects {v['kind']}")

    uv = stations(edges)
    if (np.any(np.linalg.norm(np.diff(uv,axis=0),axis=-1) < .001) or
            np.any(np.linalg.norm(np.diff(uv,axis=1),axis=-1) < .001)):
        return errors+["degenerate paving panel"], None
    width = route_width(edges)
    grade, cross = slopes(uv,rows[:,:5])
    if (width < 3.40 or abs(width-g.get("clear_width_m",0)) > .011 or
            abs(100*grade-g.get("peak_grade_pct",-1)) > .061 or
            abs(100*cross-g.get("peak_crossfall_pct",-1)) > .061):
        errors.append("reported road width/grades disagree with the actual paving")
    search = g.get("search",{})
    if not (search.get("tested",0)>search.get("oblique_tested",0)>0 and search.get("distinct_curb_stations",0)>0
            and search.get("tested",-1) >= search.get("within_frontage",-1) >= search.get("wall_clear",-1)
            >= search.get("fixture_clear",-1) >= search.get("feasible",-1) >= 0
            and search.get("within_frontage",-1) >= search.get("grade_ok_ignoring_walls",-1) >= search.get("feasible",-1)
            and search.get("grade_limit_pct") == 100*MAX_GRADE and search.get("crossfall_limit_pct") == 100*MAX_CROSSFALL):
        errors.append("missing alternative curb station/oblique alignment evidence")
    pts = np.dstack((*world(uv[:,:,0],uv[:,:,1]),rows[:,:5]))
    outer = outer_edges(edges)
    for i in range(len(rows)):
        for j, toe in ((0,5),(1,6)):
            if rows[i,toe] > min(ground(*world(*xy)) for xy in (edges[i,j],outer[i,j]))-.18:
                errors.append("cheek toe not embedded on both faces")
    for pt in np.concatenate([pts.reshape(-1, 3),
                              ((pts[:-1,:-1]+pts[1:,:-1]+pts[1:,1:])/3).reshape(-1,3),
                              ((pts[:-1,:-1]+pts[1:,1:]+pts[:-1,1:])/3).reshape(-1,3)]):
        clearance = pt[2]-ground(*pt[:2])
        if not (-.045 <= clearance <= .76):
            errors.append(f"apron/fill outside proposed grade envelope ({clearance:.3f} m)")
            break
    en_edges = np.stack(world(edges[:,:,0],edges[:,:,1]),axis=-1)
    cap = footprint(en_edges)
    if not cap.is_valid or (allowed is not None and not allowed.covers(cap)):
        errors.append("paving/cheek leaves the allowed plot and its mapped frontage strip")
    if fixtures is not None and fixtures.intersects(cap):
        errors.append("apron intersects a solid fixture, sibling building, or crossing landing")
    if cap.intersects(walls):
        errors.append("apron/cheek intersects retaining wall")
    if any(y > ground(*p[:2])-.10 for p, y in zip(pts[-1], np.linspace(*rows[-1,5:], 5))):
        errors.append("apron end toe floats above its footing")
    terminal = max(abs(y-ground(x,n)) for x,n,y in pts[-1])
    if terminal > .10:
        errors.append(f"terminal paving not flush with grade across all five probes ({terminal:.3f} m)")
    curb = roads[g["road_cell"]]
    if g["extent"] == "road_edge":
        if g.get("role") != "illustrative_curb_link" or not search.get("feasible"):
            errors.append("curb connection lacks feasible illustrative route evidence")
        if grade > MAX_GRADE or cross > MAX_CROSSFALL:
            errors.append("full illustrative road approach exceeds slope envelope")
        if (any(Point(x,n).distance(curb.boundary) > .05 for x,n,_ in pts[-1]) or cap.intersection(curb).area>.15):
            errors.append("claimed frontage does not meet the mapped carriageway edge")
    else:
        if (g.get("role") != "threshold_transition_only" or search.get("feasible") != 0
                or not g.get("limitation_en") or not g.get("limitation_he")):
            errors.append("partial threshold is missing explicit access limitations")
        if Point(pts[-1,2,:2]).distance(curb) >= Point(pts[0,2,:2]).distance(curb):
            errors.append("partial apron points away from mapped frontage")
    return errors, (center, edge, g["extent"], terminal)
