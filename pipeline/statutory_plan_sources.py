"""Pinned approved zoning cells for ordinary Tirat Carmel skyline candidates.

These are legal envelopes, not observations of buildings or authorizations to
assign the tallest permitted building to every footprint on a parcel.
"""
import gzip
import hashlib
import json
from datetime import datetime, timezone
from math import isclose, isfinite
from pathlib import Path
from urllib.parse import urlencode


HERE = Path(__file__).resolve().parent
REVIEW = HERE / "statutory-plan-evidence.json"
GEOMETRY = HERE / "statutory-plan-evidence-itm.json.gz"
XPLAN = "https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer"
RMI = "https://apps.land.gov.il/TabaSearch/api/Plan/GetPlanData?planID="
SHELTERED_PERIMETER = ("355-0713404", "2001")
LAYER1_FIELDS = ("pl_number", "pl_name", "objectid", "mp_id", "pl_id", "pl_order_print_version", "pl_tasrit_prn_version",
                 "pl_date_8", "station_desc", "internet_short_status", "pl_url", "plan_charactor_name")
LAYER4_FIELDS = ("pl_number", "num", "objectid", "mp_id", "pl_id", "pl_order_print_version", "pl_tasrit_prn_version",
                 "station_desc", "mavat_name", "shape_area")
LAND = {"residential": {"מגורים ב'", "מגורים ג'", "מגורים ד'", "מגורים ה'", "מגורים ומסחר", "מגורים מסחר ותעסוקה"},
        "employment": {"תעסוקה", "מסחר ומשרדים", "מסחר ותעסוקה", "עירוני מעורב"},
        "special_housing": {"דיור מיוחד"}, "industrial": {"תעשיה"}}


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _require(condition, message):
    if not condition:
        raise ValueError("Statutory evidence: " + message)


def compact_plan(a):
    """Normalize just the identity, edition, status and source fields of XPLAN/1."""
    return {k: (int(a[k]) if k in ("objectid", "mp_id", "pl_id", "pl_order_print_version", "pl_tasrit_prn_version")
                else a[k]) for k in LAYER1_FIELDS}


def compact_feature(feature):
    """Do not simplify, strip holes, assume rings[0], or convert ITM into geographic degrees."""
    a = feature["attributes"]
    return dict(plan=a["pl_number"], cell=str(a["num"]), objectid=int(a["objectid"]), mp_id=int(a["mp_id"]),
                pl_id=int(a["pl_id"]), edition=int(a["pl_order_print_version"]),
                drawing_edition=int(a["pl_tasrit_prn_version"]), stage=a["station_desc"], land_use_he=a["mavat_name"],
                area_m2=a["shape_area"], rings_itm=[[[round(e, 3), round(n, 3)] for e, n in ring]
                                                    for ring in feature["geometry"]["rings"]])


def compact_rmi(data):
    """Select the APPROVED document URL, never the similarly named deposited draft."""
    approved, = [r["documents"] for r in data["documentsWithStatus"] if r["status"] == "אישור/תוקף"]
    gazette = [{"date": datetime.strptime(a["statusDate"], "%d/%m/%Y").date().isoformat(), "issue": a["yp"]}
               for a in data["statuses"] if a["statusDesc"] == "פרסום לתוקף ברשומות"]

    def relations(key):
        return sorted([[r["planNumber"], r["relationType"]] for r in data[key]])

    return dict(plan=data["planNumber"], gazette=gazette,
                approved_pdf="https://apps.land.gov.il" + approved["takanon"]["path"].replace("\\", "/"),
                previous=relations("relationToPreviousPlans"), later=relations("relationToLaterPlans"))


def _check_shape(f):
    area = 0.0
    _require(bool(f["rings_itm"]), "empty cell")
    for ring in f["rings_itm"]:
        _require(len(ring) >= 4 and ring[0] == ring[-1], "unclosed ITM ring")
        for x, y in ring:
            _require(isfinite(x) and isfinite(y) and 190000 < x < 210000 and 730000 < y < 755000,
                     "not a Tirat Carmel ITM coordinate")
        x, y = ring[0]
        area += sum((a-x)*(d-y) - (b-y)*(c-x) for (a, b), (c, d) in zip(ring, ring[1:])) / 2
    # Esri shell orientation is clockwise; holes subtract. Allow millimetre coordinate rounding.
    _require(isclose(-area, f["area_m2"], rel_tol=.0001, abs_tol=.5), "cell geometry/area mismatch")


def _query(layer, **params):
    return f"{XPLAN}/{layer}/query?" + urlencode({**params, "f": "json"})


def _check_sheltered_perimeter(plan, row, feature):
    from shapely.geometry import Point, Polygon
    from building_truth import registry_url

    record = plan["preliminary_filing"]
    _require((plan["plan"], feature["cell"]) == SHELTERED_PERIMETER and feature["objectid"] == 292755
             and (plan["pdf_print"], row["page"], row["max_floors"], row["max_height_m"], row.get("max_asl_m"))
             == (58, 13, 22, 81.6, 109.95) and row["profile"] == "recessed_tower_over_four_storey_base",
             "special-housing gauge does not match the reviewed tower/podium and Table 5")
    _require((record["source_url"], record["_id"], record["project_id"], record["building_id"], record["designation_id"])
             == (registry_url(building_id=122343), 5780, 6648, 122343, 8550)
             and (record["certification_status"], record["certificate_date_a"], record["certificate_date_b"],
                  record["floors_above_ground"], record["residential_units"]) == ("שלב מקדמי", "", "", 17, 251)
             and record["helka"] in plan["rmi_current_blocks"].get(record["gush"], "").split(", ")
             and sum(Polygon(r).contains(Point(record["point_itm"])) for r in feature["rings_itm"]) % 2 == 1,
             "unmatched preliminary filing; recheck phase without treating it as statutory rights")


def _parse(manifest, gbytes):
    _require(manifest["schema"] == 1 and _digest(gbytes) == manifest["geometry_sha256"], "wrong geometry snapshot")
    geometries = json.loads(gbytes)
    _require(geometries["wkid"] == 2039, "not EPSG:2039")
    geo, objectids = {}, set()
    for f in geometries["cells"]:
        key = (f["plan"], f["cell"])
        oid = f["objectid"]
        _require(key not in geo and type(oid) is int and oid > 0 and oid not in objectids,
                 f"duplicate or invalid XPLAN/4 identity {key}")
        objectids.add(oid)
        _check_shape(f)
        geo[key] = f
    used, all_plans, retired, active = set(), set(), set(), set()
    output, reviews = [], []
    for p in manifest["plans"]:
        n, a, src = p["plan"], p["xplan"], p["rmi"]
        _require(n not in all_plans and src["plan"] == n and src["gazette"], f"unpublished/duplicate plan {n}")
        all_plans.add(n)
        url = p["takanon_url"]
        _require(url == src["approved_pdf"] and url == f"https://apps.land.gov.il/IturTabotData/takanonim/haifa/{p['rmi_id']}.pdf",
                 f"{n} approved URL mismatch")
        sha = p["pdf_sha256"]
        _require((isinstance(sha, str) and len(sha) == 64 and all(c in "0123456789abcdef" for c in sha))
                 or (sha is None and p["status"] == "withhold"), f"{n} missing approved PDF hash")
        plan_query = None
        if a:
            _require(a["pl_number"] == n and a["station_desc"] == "אישור", f"{n} XPLAN is not approved")
            _require(a["pl_url"] == f"https://mavat.iplan.gov.il/SV4/1/{a['mp_id']}/310", f"{n} plan URL mismatch")
            plan_query = _query(1, where=f"pl_number='{n}'", outFields=",".join(LAYER1_FIELDS), returnGeometry="false")
            if a["pl_date_8"]:
                d = datetime.fromtimestamp(a["pl_date_8"] / 1000, tz=timezone.utc).date().isoformat()
                _require(d in {g["date"] for g in src["gazette"]}, f"{n} gazette date mismatch")
        inventory = p.get("layer4_objectids")
        if inventory is not None:
            # Complete plan queries include roads, civic and other non-development cells. Check their
            # identities and geometry too, but never send them to the standing join or the overlay.
            features = [f for (plan, _), f in geo.items() if plan == n]
            _require(a and inventory == {f["cell"]: f["objectid"] for f in features} and inventory,
                     f"{n} incomplete XPLAN/4 inventory")
            _require(p["rmi_plot_ids"] and len(set(p["rmi_plot_ids"])) == len(p["rmi_plot_ids"]),
                     f"{n} invalid RMI public plot inventory")
            for f in features:
                _require((f["mp_id"], f["pl_id"], f["edition"], f["drawing_edition"], f["stage"]) ==
                         (a["mp_id"], a["pl_id"], a["pl_order_print_version"], a["pl_tasrit_prn_version"],
                          a["station_desc"]), f"{n}:{f['cell']} inventory edition mismatch")
        summaries = []
        for row in p["rows"]:
            mode, page = row["mode"], row["page"]
            _require(mode in {"standing_candidate", "future_only", "historical", "withhold"} and a,
                     f"{n} invalid row status")
            published = mode in {"standing_candidate", "future_only"}
            _require(not published or (p["status"] in {"current", "current_with_exclusions", "future_only"}
                                       and (p["status"] != "future_only" or mode == "future_only")
                                       and (row["use"] in {"residential", "employment"} or
                                            (row["use"] == "special_housing" and mode == "future_only"
                                             and (n, row["cells"]) == (SHELTERED_PERIMETER[0], [SHELTERED_PERIMETER[1]])))
                                       and not row.get("building_limits") and not row.get("edge_limits")
                                       and (row["land_use_he"] != "עירוני מעורב" or mode == "future_only")),
                     f"{n} ineligible plan or non-uniform building rights")
            _require(not published or (sha and p["pdf_print"] == a["pl_order_print_version"]),
                     f"{n} PDF and current XPLAN print disagree")
            _require(row["land_use_he"] in LAND[row["use"]], f"{n} outside reviewed use class")
            _require(sha is None or (isinstance(page, int) and page > 0), f"{n} missing PDF page")
            floors, height, asl = row["max_floors"], row["max_height_m"], row.get("max_asl_m")
            _require(floors is None or (type(floors) is int and floors > 0), f"{n} invalid floor cap")
            _require(all(v is None or (isfinite(v) and v > 0) for v in (height, asl)), f"{n} invalid datum")
            _require(not published or (floors and (height or asl)), f"{n} missing rights")
            for c in row["cells"]:
                k = (n, c)
                _require(k not in used and k in geo, f"unknown or repeated XPLAN cell {k}")
                _require(not published or inventory is None or c in p["rmi_plot_ids"], f"{n}:{c} missing RMI plot")
                used.add(k)
                f = geo[k]
                if published and row["use"] == "special_housing":
                    _check_sheltered_perimeter(p, row, f)
                _require((f["mp_id"], f["pl_id"], f["edition"], f["drawing_edition"], f["stage"], f["land_use_he"])
                         == (a["mp_id"], a["pl_id"], a["pl_order_print_version"], a["pl_tasrit_prn_version"],
                             a["station_desc"], row["land_use_he"]), f"{k} wrong plan, use or edition")
                key = f"{n}:{c}"
                if mode == "historical":
                    retired.add(key)
                else:
                    active.add(key)
                summary = dict(cell=c, objectid=f["objectid"], mode=mode, page=page, use=row["use"],
                               max_floors=floors, max_height_m=height, max_asl_m=asl)
                summaries.append(summary)
                if mode == "historical" or sha is None:
                    continue  # Do not spatially index obsolete duplicate polygons or uncited documents.
                output.append({**{k: v for k, v in row.items() if k != "cells"}, **f, **summary,
                               "neighborhood": p["neighborhood"], "takanon_url": url, "pdf_sha256": sha,
                               "pdf_print": p["pdf_print"], "plan_url": a["pl_url"],
                               "max_buildings": row.get("max_buildings"), "supersedes": row.get("supersedes", []),
                               "xplan_cell_url": _query(4, objectIds=f["objectid"], outFields=",".join(LAYER4_FIELDS),
                                                        outSR=2039, returnGeometry="true")})
        if inventory is not None:
            used.update((n, f["cell"]) for f in features)
        _require(p["status"] != "future_only" or any(r["mode"] == "future_only" for r in p["rows"]),
                 f"{n} no reviewed future cell")
        reviews.append({k: p[k] for k in ("plan", "neighborhood", "status", "reason", "takanon_url", "pdf_sha256", "pdf_print")}
                       | {"xplan_url": plan_query, "rmi_url": RMI+str(p["rmi_id"]), "gazette": src["gazette"],
                          "plan_url": a["pl_url"] if a else None, "edition": a["pl_order_print_version"] if a else None,
                          "reference_pages": p.get("reference_pages", []), "cells": summaries})
    _require(set(geo) == used and not (retired & active), "unreviewed geometry or reactivated historical rights")
    for p in manifest["plans"]:
        for row in p["rows"]:
            _require(set(row.get("supersedes", [])) <= retired, f"{p['plan']} missing historical row")
    return output, reviews


def _read():
    return _parse(json.loads(REVIEW.read_bytes()), gzip.decompress(GEOMETRY.read_bytes()))


def read_statutory_cells():
    """Return validated dicts; ``rings_itm`` are closed EPSG:2039 polygon rings.

    Keys include plan, cell (str), neighborhood, use, max_height_m (relative
    only), max_floors, max_asl_m, mode, takanon_url, page, pdf_sha256,
    edition, objectid, profile, notes, max_buildings, and supersedes.
    A standing_candidate still requires independent evidence on its footprint.
    """
    return _read()[0]


def read_statutory_reviews():
    """Return plan-level source/edition checks, unresolved rights and exclusions."""
    return _read()[1]
