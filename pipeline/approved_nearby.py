"""Optional, non-occluding plan-cell outlines and SI 5281 Stage A point gauges."""
from datetime import date, datetime, timezone
import gzip
import json
from math import dist, isfinite
from pathlib import Path

import numpy as np
from shapely.geometry import Point, Polygon, box
import trimesh

from approved_nearby_sources import ADDRESS_ITEM, CACHE, CELL_QUERY, PDF_HASH, PLAN, PLAN_URL, PROJECT, REGULATIONS, REGISTRY_QUERY
from building_truth import MUNICIPALITY, street
from statutory_plan_sources import SHELTERED_PERIMETER
from terrain_surface import MeshHeights


OUT = Path(__file__).resolve().parents[1] / "public" / "data"
ASSET = "approved-nearby.json"
ORIGIN = (198193, 739794)
# Outward-rounded extent of the complete approved XPLAN 355-0578310 blue line,
# including both hero projects AND adjacent contextual plots. Reject rather than clip.
HERO_PLAN = box(197822, 739326, 198516, 740496)
HERO_PROJECTS = {5745, 8391}
MARKER_RADIUS = 5
METRES_PER_FLOOR = 3.1


def check_evidence(e):
    checked = date.fromisoformat(e["checked"])
    r, a, p, c, rights = (e[k] for k in ("registry", "address", "plan", "cell", "rights"))
    certified = datetime.strptime(r["certificate_date_a"], "%d/%m/%Y").date()
    # The allowlist identifies reviewed ordinary housing, not "all rows with units".
    # No other use, shared project point, provisional row or other designation qualifies.
    if (r["project_id"] in HERO_PROJECTS or (r["project_id"], r["building_id"], r["designation_id"], r["_id"])
            != (PROJECT, 241291, 10452, 7318) or r["building_count"] != 1 or r["designation_count"] != 1
            or r["municipality_name"] != MUNICIPALITY or r["main_use_name"] != "מגורים"
            or r["standard_designation_name"] != "מגורים - חדש" or r["certification_status"] != "שלב א"
            or r["project_halted"] != "הבדיקה בוצעה" or type(r["floors_above_ground"]) is not int
            or not 1 <= r["floors_above_ground"] <= 100 or certified.year == 1 or certified > checked):
        raise ValueError("Unverified SI 5281 residential Stage A identity or floors")
    xy = (r["X"], r["Y"])
    offset = dist(xy, (a["ADRPT_EAST"], a["ADRPT_NRTH"]))
    if (a["OBJECTID"] != 362384 or a["SETL_CODE"] != 2100 or a["HOUSE_NUM"] != 59
            or str(a["HOUSE_NUM"]) != r["building_address_number"] or street(a["STR_NAME"]) != "זבוטינסקי"
            or street(a["STR_NAME"]) != street(r["building_street"]) or not isfinite(offset) or offset > 10):
        raise ValueError("Registry point does not match the independently identified public address")
    if (not all(p[k] == c[k] for k in ("mp_id", "pl_id", "pl_number", "station_desc", "pl_tasrit_prn_version"))
            or (p["pl_number"], p["mp_id"], p["pl_id"], p["station_desc"], p["pl_tasrit_prn_version"])
            != (PLAN, 3005093478, 3005221496, "אישור", 9) or not p["pl_date_8"] or p["pl_order_print_version"] != 20
            or (c["objectid"], c["num"], c["mavat_name"]) != (222347, "760", "מגורים ג'")
            or (rights["sha256"], rights["cell"], rights["print"], rights["page"], rights["table"])
            != (PDF_HASH, c["num"], p["pl_order_print_version"], 12, 5)
            or (rights["area_m2"], rights["height_m_above_designated_entrance"],
                rights["floors_above_designated_entrance"], rights["partial_top_floor"]) != (3055, 35, 10, True)):
        raise ValueError("Unmatched approved XPLAN cell, drawing edition or Table 5 rights")
    ring = e["ring_itm"]
    if len(ring) < 4 or ring[0] != ring[-1] or not all(len(xy) == 2 and all(map(isfinite, xy)) for xy in ring):
        raise ValueError("Malformed official cell ring")
    poly = Polygon(ring)
    if not poly.is_valid or abs(poly.area - rights["area_m2"]) > 5:
        raise ValueError("Invalid statutory lot boundary or area")
    marker = Point(xy).buffer(MARKER_RADIUS)
    if any(HERO_PLAN.intersects(g) for g in (marker, poly)) or marker.intersects(poly):
        raise ValueError("Nearby records overlap the hero plan or each other")
    return offset


def _build(out, evidence):
    offset = check_evidence(evidence)
    r, p, c, rights = (evidence[k] for k in ("registry", "plan", "cell", "rights"))
    ground = MeshHeights(trimesh.load(out / "terrain-regional.glb", force="mesh", process=False))

    def grounded(coords):
        en = np.round(np.asarray(coords) - ORIGIN, 2)
        y = ground.sample(en[:, 0], en[:, 1])
        if not np.isfinite(y).all():
            raise ValueError("Nearby record outside the rendered regional terrain")
        return np.column_stack((en[:, 0], np.round(y, 2), -en[:, 1])).tolist()

    # Preserve all original corners; add samples only to drape longer edges on the released terrain.
    outline = Polygon(evidence["ring_itm"]).segmentize(8).exterior
    point, = grounded([(r["X"], r["Y"])])
    return {
        "schema": 1, "checked": evidence["checked"],
        "scope": {"en": "Selected planning records, not a complete inventory, construction permit, as-built or sightline model.",
                  "he": "רשומות תכנון נבחרות בלבד. אין כאן מאגר מלא, היתר בנייה, תיעוד מבנה קיים או מודל לבדיקת קווי ראייה."},
        "marker": {"radius_m": MARKER_RADIUS, "metres_per_floor": METRES_PER_FLOOR,
                   "basis": "Display gauge at registry point. Radius is arbitrary; height estimates reported floors, not a surveyed roof."},
        "stage_a": [{"project_id": PROJECT, "building_id": r["building_id"], "designation_id": r["designation_id"],
                     "registry_row": r["_id"], "name": {"en": "59 Jabotinsky St.", "he": "רחוב ז׳בוטינסקי 59"},
                     "geometry": "registry_point", "point_xyz": point, "floors_above_ground": r["floors_above_ground"],
                     "certificate_date": datetime.strptime(r["certificate_date_a"], "%d/%m/%Y").date().isoformat(),
                     "address_objectid": evidence["address"]["OBJECTID"], "address_offset_m": round(offset, 2),
                     "address_source_url": ADDRESS_ITEM, "source_url": REGISTRY_QUERY}],
        "statutory": [{"plan": PLAN, "cell": c["num"], "objectid": c["objectid"],
                       "name": {"en": "19–27 Giora St.", "he": "רחוב גיורא 19–27"},
                       "geometry": "land_use_cell", "outline_xyz": grounded(list(outline.coords)[:-1]),
                       "height_m_above_designated_entrance": rights["height_m_above_designated_entrance"],
                       "floors_above_designated_entrance": rights["floors_above_designated_entrance"],
                       "partial_top_floor": rights["partial_top_floor"], "drawing_print": int(c["pl_tasrit_prn_version"]),
                       "published": datetime.fromtimestamp(p["pl_date_8"]/1000, timezone.utc).date().isoformat(),
                       "regulations_print": rights["print"], "table": rights["table"],
                       "source_url": PLAN_URL, "geometry_url": CELL_QUERY, "rights_url": REGULATIONS + "#page=12"}],
    }


def _expected(out, cells=None, candidates=None):
    data = _build(out, json.loads(CACHE.read_text(encoding="utf8")))
    if candidates is None:
        meta = json.loads((out / "scene-metadata.json").read_bytes())
        candidates = meta["osm_city"]["statutory_towers"]["overlay_candidates"]
    if cells is None:
        from statutory_towers import load_parcels
        cells, _ = load_parcels()
    by_key = {c.key:c for c in cells}
    ground = MeshHeights(trimesh.load(out / "terrain-regional.glb", force="mesh", process=False))
    excluded = {}
    for row in candidates:
        key = row["plan"],row["cell"]
        c = by_key[key]
        sheltered = c.key == SHELTERED_PERIMETER and c.use == "special_housing" and c.mode == "future_only"
        if (c.mode not in ("standing_candidate","future_only") or (c.use not in ("residential","employment") and not sheltered)
                or c.geometry.intersects(HERO_PLAN) or key == (PLAN,"760")):
            raise ValueError(f"Ineligible optional planning cell: {key}")
        if not c.floors or (c.height_m is None and c.asl_m is None):
            excluded["incomplete_datum"] = excluded.get("incomplete_datum",0)+1
            continue
        parts = c.geometry.geoms if c.geometry.geom_type == "MultiPolygon" else [c.geometry]
        rings = []
        for poly in parts:
            for ring in [poly.exterior,*poly.interiors]:
                # Keep the full official polygon offline. Generalise the display by ≤10 cm.
                xy = np.round(np.asarray(ring.simplify(.10).segmentize(15).coords)[:-1] - ORIGIN,1)
                y = ground.sample(xy[:,0],xy[:,1])
                if len(y)<3 or not np.isfinite(y).all() or (c.asl_m is not None and np.any(y>=c.asl_m)):
                    break
                rings.append(np.column_stack([xy[:,0],np.round(y,2),-xy[:,1]]).tolist())
            else:
                continue
            break
        else:
            entry = dict(plan=c.plan,cell=c.cell,objectid=c.objectid,geometry="land_use_cell",
                         name={"en":c.neighborhood,"he":c.neighborhood_he or "תא תכנון"},outline_xyz=rings[0],
                         height_m_above_designated_entrance=c.height_m,floors_above_designated_entrance=c.floors,
                         table=5,rights_url=f"{c.pdf_url}#page={c.page}",reason=row["reason"],
                         regulations_print=c.edition,drawing_print=c.drawing_edition,pdf_sha256=c.pdf_sha256,
                         source_url=c.plan_url,geometry_url=c.cell_url)
            if c.asl_m is not None:
                entry["max_asl_m"] = c.asl_m
            if sheltered:
                entry.update(display_scope="perimeter_maximum_only", massing_profile=c.profile)
            if len(rings)>1:
                entry["other_rings_xyz"] = rings[1:]
            data["statutory"].append(entry)
            continue
        excluded["outside_terrain_or_datum"] = excluded.get("outside_terrain_or_datum",0)+1
    data["withheld"] = excluded
    return data


def build_approved_nearby(out=OUT, cells=None, candidates=None):
    """Stage 04: terrain-regional.glb is the only released asset read; writes only this annotation JSON."""
    out = Path(out)
    data = _expected(out,cells,candidates)
    raw = (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf8")
    (out / ASSET).write_bytes(raw)
    return {"asset": ASSET, "statutory_cells": len(data["statutory"]), "stage_a_sites": len(data["stage_a"]),
            "gzip_bytes": len(gzip.compress(raw, mtime=0))}


def validate_approved_nearby(out=OUT):
    """Stage 05: offline; reject changed or ungrounded geometry, invented records, and oversized output."""
    try:
        out = Path(out)
        raw = (out / ASSET).read_bytes()
        if json.loads(raw) != _expected(out) or len(gzip.compress(raw, mtime=0)) > 48*1024:
            raise ValueError("Asset disagrees with reviewed evidence/terrain or exceeds 48 KiB gzip")
    except (OSError, ValueError, TypeError, KeyError) as exc:
        return [f"Invalid nearby planning records: {exc}"]
    return []


if __name__ == "__main__":
    print(build_approved_nearby())
