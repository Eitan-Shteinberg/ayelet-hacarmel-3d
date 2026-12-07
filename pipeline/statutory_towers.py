"""Match published *parcel ceilings*, never as-built measurements, to primary standing buildings."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from math import dist, isfinite
from pathlib import Path
import json

from shapely import STRtree
from shapely.affinity import translate
from shapely.geometry import Polygon
from shapely.geometry.base import BaseGeometry


SOURCE = "xplan_statutory_max"
CAVEAT = "Approved statutory plot ceiling (not an as-built roof survey)"
REPLACEABLE = {"class_prior", "glo30_residual"}
BASELINE_REVISION = "5afd167ab516c235cecf9e0bbcacea1f582aeeec"
EVIDENCE = Path(__file__).with_name("statutory-plan-evidence.json")
ANCHORS = Path(__file__).with_name("statutory-tower-anchors.json")
DRAWINGS = {("355-0440974","3001"):"3050117/4_1.pdf", ("355-0716795","100"):"3051076/4.pdf",
            ("355-0194266","201"):"3008791/4.pdf"}
RESIDENTIAL = {"apartments", "residential"}
EMPLOYMENT = {"office", "commercial"}
GENERIC = {"yes", "building"}


@dataclass
class TowerParcel:
    plan: str
    cell: str
    neighborhood: str
    use: str
    mode: str
    geometry: BaseGeometry           # EPSG:2039, original official rings including holes
    height_m: float | None            # height above designated entrance, not ASL
    floors: int | None
    pdf_url: str
    page: int
    pdf_sha256: str
    objectid: int
    flat_light_roof: bool = False
    max_buildings: int | None = None
    asl_m: float | None = None
    neighborhood_he: str = ""
    profile: str = ""
    notes: str = ""
    drawing_url: str | None = None
    edition: int | None = None
    drawing_edition: int | None = None
    plan_url: str | None = None
    cell_url: str | None = None

    @property
    def key(self):
        return self.plan, self.cell

    def citation(self):
        return dict(plan=self.plan, cell=self.cell, neighborhood=self.neighborhood, neighborhood_he=self.neighborhood_he, use=self.use,
                    height_m=self.height_m, floors=self.floors, pdf_url=self.pdf_url, page=self.page,
                    pdf_sha256=self.pdf_sha256, objectid=self.objectid, profile=self.profile, caveat=CAVEAT,
                    **({"asl_m":self.asl_m} if self.asl_m is not None else {}),
                    **({"drawing_url":self.drawing_url} if self.drawing_url else {}))


def previous_release():
    data = json.loads(EVIDENCE.read_bytes())["comparison_release"]
    if data["revision"] != BASELINE_REVISION:
        raise ValueError("Unexpected reference release")
    return data


def prepare_standing_city(osm, plan, building_evidence, ground=None):
    """All release profiles share the same standing geometry and official priority order."""
    from building_truth import apply_building_truth
    from standing_refresh import refresh_standing
    standing = osm.copy()
    origin = plan["crs"]["origin_itm"]
    refresh = refresh_standing(standing, origin, blueline_local=plan["blueline_local"])
    truth = apply_building_truth(standing, origin, building_evidence)
    cells, reviews = load_parcels()
    return standing, truth, cells, apply_parcels(standing["buildings"],origin,cells,ground), reviews, refresh


def load_parcels():
    from statutory_plan_sources import read_statutory_cells, read_statutory_reviews
    cells = []
    anchors = json.loads(ANCHORS.read_bytes())
    he = {"HaHotrim":"החותרים","Gilboa":"גלבוע","Galei Carmel":"גלי כרמל","Sharett":"שרת",
          "Gan Nadir":"גן נדיר","Autocars":"אוטוקרס","HaRav Kook":"הרב קוק",
          "Herzl–Etzel–Sharett":"הרצל–אצ״ל–משה שרת","Etz HaShaked business center":"מרכז עסקים עץ השקד",
          "Jabotinsky–Ariel Sharon":"ז׳בוטינסקי–אריאל שרון"}
    for r in read_statutory_cells():
        poly = Polygon()
        for coords in r["rings_itm"]:
            poly = poly.symmetric_difference(Polygon(coords))
        if poly.is_empty or not poly.is_valid or poly.geom_type not in ("Polygon","MultiPolygon"):
            raise ValueError(f"Invalid XPLAN polygon {r['plan']} / {r['cell']}")
        key = r["plan"],r["cell"]
        drawing = DRAWINGS.get(key)
        if drawing and drawing not in anchors:
            raise ValueError(f"Missing drawing reference for {key}")
        mode = "directional_pair" if key==("355-0194266","201") else r["mode"]
        cells.append(TowerParcel(plan=r["plan"],cell=r["cell"],neighborhood=r["neighborhood"],use=r["use"],
                                 mode=mode,geometry=poly,height_m=r.get("max_height_m"),floors=r.get("max_floors"),
                                 pdf_url=r["takanon_url"].split("#")[0],page=r["page"],pdf_sha256=r["pdf_sha256"],
                                 objectid=r["objectid"],flat_light_roof=r["plan"]=="355-0440974" and r["use"]=="residential",
                                 max_buildings=r.get("max_buildings"),asl_m=r.get("max_asl_m"),
                                 edition=r["pdf_print"], drawing_edition=r["drawing_edition"],
                                 plan_url=r["plan_url"], cell_url=r["xplan_cell_url"],
                                 neighborhood_he=he.get(r["neighborhood"],""),profile=r["profile"],notes=r["notes"],
                                 drawing_url="https://apps.land.gov.il/IturTabotData/nispachim/haifa/"+drawing if drawing else None))
    return cells, read_statutory_reviews()


def apply_parcels(buildings, origin, cells, ground=None):
    """Use original footprints, not fitted boxes. An outline inside a renewal area is not the future tower."""
    if len({c.key for c in cells}) != len(cells):
        raise ValueError("Duplicate statutory parcel edition; resolve amendments before matching")
    local = [translate(c.geometry, -origin["E0"], -origin["N0"]) for c in cells]
    tree = STRtree(local)
    observations = defaultdict(list)
    decisions = Counter()
    occupied = set()
    for b in buildings:
        poly = Polygon(b["ring"], b.get("holes"))
        hits = []
        for j in tree.query(poly, predicate="intersects"):
            overlap = poly.intersection(local[j]).area
            if overlap > min(20, .05*poly.area):
                occupied.add(cells[j].key)
            if overlap >= .05*poly.area:
                hits.append((j, overlap/poly.area))
        if not hits:
            continue
        if len(hits) != 1:
            decisions["crosses_cells_or_amendment"] += 1
            continue
        j, fraction = hits[0]
        c = cells[j]
        if fraction < .98 or not local[j].covers(poly.representative_point()):
            decisions["inadequate_containment"] += 1
            continue
        if c.mode not in ("standing_candidate","directional_pair") or c.use not in ("residential", "employment"):
            decisions["not_a_standing_development_right"] += 1
            continue
        if not c.height_m or not isfinite(c.height_m) or c.height_m <= 0 or not c.floors or c.floors <= 0:
            decisions["no_relative_height_and_floor_pair"] += 1
            continue
        proof = b.get("current_osm")
        if not proof or proof["geometry_iou"]<.95 or b.get("current_numeric_conflict"):
            decisions["no_current_standing_identity"] += 1
            continue
        typ = b["btype"]
        # A generic footprint can represent a main apartment block on a reviewed residential
        # development lot. It cannot distinguish an office tower from an industrial hall.
        allowed = RESIDENTIAL | GENERIC if c.use=="residential" else EMPLOYMENT
        if (typ not in allowed or proof["building"] not in allowed | GENERIC or
                c.use=="residential" and not proof["ordinary_compatible"]):
            decisions["incompatible_use_or_ancillary"] += 1
            continue
        rect = poly.minimum_rotated_rectangle
        a, d, e = list(rect.exterior.coords)[:3]
        width, length = sorted((dist(a,d), dist(d,e)))
        big = c.height_m >= 30
        if (poly.area < (220 if big else 140) or width < (10 if big else 8) or length/width > 4.5
                or poly.area/rect.area < .42 or poly.area/local[j].area > .82):
            decisions["ancillary_or_implausible_floorplate"] += 1
            continue
        observations[j].append((poly.area, b, fraction))

    for j, group in observations.items():
        c = cells[j]
        # Applying a row that permits one tower independently to multiple podiums would invent rights.
        # Without explicit multiplicity do not hand the parcel maximum to every large generic footprint.
        group.sort(key=lambda t: (-t[0], str(t[1]["id"])))
        # The HaHotrim B/C street-wall provisions allow multiple residential buildings
        # under one block ceiling. Use the measured main floorplates, not the capacity
        # or area of the whole parcel; a small annex does not inherit six storeys.
        block_row = c.profile=="six_storey_block" and c.use=="residential" and c.height_m<=23
        max_primary = c.max_buildings or (len(group) if block_row else 1)
        if c.drawing_url:
            # Do not transfer rights if the mapped group stops matching the reviewed
            # layout: two similar twins, or the four residential wings above shops.
            pair = c.key==("355-0440974","3001") or c.mode=="directional_pair"
            expected = 2 if pair else 4
            xy = [Polygon(b["ring"]).centroid for _,b,_ in group]
            dx = max(p.x for p in xy)-min(p.x for p in xy)
            dy = max(p.y for p in xy)-min(p.y for p in xy)
            if (len(group)!=expected or group[-1][0]<.80*group[0][0] or
                    (not pair and (dx<50 or dy>10)) or (c.mode=="directional_pair" and (dy<30 or dx>8))):
                decisions["standing_group_differs_from_plan_layout"] += len(group)
                continue
            max_primary = expected
            if c.mode=="directional_pair":
                if ground is None:
                    decisions["unresolved_absolute_datum"] += len(group)
                    continue
                group=[group[max(range(len(xy)),key=lambda i:xy[i].y)]]
                decisions["southern_19_floor_tower_no_distinct_statutory_metres"] += 1
        if len(group) > max_primary and group[max_primary][0] > .45*group[max_primary-1][0]:
            decisions["competing_primary_footprints"] += len(group)
            continue
        for i, (_, b, fraction) in enumerate(group):
            if i >= max_primary or (block_row and group[i][0] < max(140., .45*group[0][0])):
                decisions["secondary_footprint"] += 1
                continue
            evidence = c.citation()
            evidence["footprint_coverage"] = round(fraction, 4)
            evidence["standing_osm"] = [b["current_osm"]["ref"], b["current_osm"]["version"]]
            b["plan_rights"] = evidence
            if c.flat_light_roof and b.get("roof_shape") in (None,"flat"):
                b["plan_roof_finish"] = "flat_light_aggregate"
            if b["height_source"] not in REPLACEABLE:
                decisions["stronger_height_retained"] += 1
                continue
            if c.asl_m is not None and c.mode!="directional_pair":
                # The relative limit and absolute limit are simultaneous. Without a designated
                # entrance elevation, a height above the regional DSM cannot resolve that pair.
                decisions["unresolved_absolute_datum"] += 1
                continue
            chosen=c.height_m
            if c.mode=="directional_pair":
                base=b["ground_plane"][2] if "ground_plane" in b else ground(*b["centroid"])
                chosen=min(chosen,c.asl_m-base)
                if not isfinite(chosen) or chosen < 2.5:
                    raise ValueError("Absolute statutory roof cap is inconsistent with rendered ground")
                evidence.update(relative_bound_m=c.height_m,max_roof_asl_m=c.asl_m,modeled_ground_m=round(base,4))
            b["height_m"], b["height_source"] = round(chosen,2), SOURCE
            decisions["used_statutory_ceiling"] += 1
    return dict(decisions=dict(sorted(decisions.items())), occupied=occupied)


def statutory_summary(boxes, scene, cells, audit):
    records = [*boxes, *scene.metadata["complex_buildings"]] if scene is not None else boxes
    by_cell = {c.key:c for c in cells}
    count, plans = Counter(), Counter()
    for row in records:
        if row["height_source"] == SOURCE:
            cell = by_cell[tuple(row["xplan"])]
            count[cell.neighborhood] += 1
            plans[cell.plan] += 1
    si_rows = [{"building_id":r["si5281_building_id"],"osm_id":r["osm_id"],"height_m":r.get("h",r.get("height_m"))}
               for r in records if r["height_source"]=="si5281_floors"]
    cited = {tuple(b["xplan"]) for b in records if b.get("xplan")}
    return dict(applied=sum(count.values()), by_neighborhood=dict(count), by_plan=dict(plans),
                references=[by_cell[k].citation() for k in sorted(cited)], decisions=audit["decisions"], stage_b=si_rows,
                overlay_candidates=[{"plan":c.plan,"cell":c.cell,"reason":"redevelopment_or_unconfirmed_phase"
                                     if c.mode=="future_only" else "no_standing_footprint_matched"}
                                    for c in cells if c.mode=="future_only" or
                                    (c.mode=="standing_candidate" and c.key not in audit["occupied"])],
                baseline_revision=BASELINE_REVISION,
                caveat=CAVEAT, method="Original standing outline; ≥98% within exactly one reviewed development "
                "cell, compatible use, minimum floorplate and minimum width, no competing tower or renewal right. "
                "Tagged heights and completed/mapped floors take precedence. The entrance datum is not surveyed.")


def validate_statutory_towers(city, rendered, cells):
    """Validate evidence links for *delivered* instances and indexed GLB features, not just source joins."""
    errors = []
    evidence = {c.key:c for c in cells}
    summary = city["statutory_towers"]
    by_plan, by_neighborhood, used = Counter(), Counter(), set()
    tower_audit = {r["osm_id"]:r for r in city["tall_height_audit_at_least_35m"]}
    for b in rendered:
        h = b.get("h",b.get("height_m"))
        key = tuple(b.get("xplan", ()))
        if key and key not in evidence:
            errors.append(f"Unknown plan/cell join for {b['osm_id']}")
            continue
        if key:
            used.add(key)
        if b["height_source"] != SOURCE:
            continue
        c = evidence.get(key)
        if not (c and c.use in ("residential","employment") and c.floors and c.floors>0 and
                ((c.mode=="standing_candidate" and c.height_m==h and c.asl_m is None) or
                 (c.mode=="directional_pair" and c.asl_m is not None and 0<h<=c.height_m))):
            errors.append(f"Unsupported statutory ceiling on {b['osm_id']}")
            continue
        by_plan[c.plan] += 1
        by_neighborhood[c.neighborhood] += 1
        if h>=35:
            row=tower_audit.get(b["osm_id"],{}).get("plan_rights",{})
            if any(row.get(k)!=v for k,v in c.citation().items()) or not .98<=row.get("footprint_coverage",0)<=1.00001:
                errors.append(f"Incomplete Table 5 height evidence for tall footprint {b['osm_id']}")
    if (summary["applied"] != sum(by_plan.values()) or summary["by_plan"] != dict(by_plan)
            or summary["by_neighborhood"] != dict(by_neighborhood)
            or summary["references"] != [evidence[k].citation() for k in sorted(used)]):
        errors.append("Statutory plan totals do not reconcile to shipped buildings and official cell records")
    if (summary["baseline_revision"]!=BASELINE_REVISION or city["height_distribution"]["before"]!=previous_release()["heights"]):
        errors.append("Before/after statistics no longer refer to the published baseline release")
    return errors


def replay_statutory_matches(work, rendered, evidence):
    """Reapply containment, stronger heights, phase and building-size gates when local source inputs exist."""
    path = Path(work)
    if not all((path / f).is_file() for f in ("plan-cells-local.json","osm-context-local.json")):
        return []  # Shipped-only validation still checks all references and totals above.
    plan = json.loads((path / "plan-cells-local.json").read_bytes())
    osm = json.loads((path / "osm-context-local.json").read_bytes())
    from importlib import import_module
    import numpy as np
    with np.load(path/"terrain-grids.npz") as grids:
        terrain=import_module("04_build_buildings_and_apartments").TerrainSampler(dict(grids))
    standing, *_ = prepare_standing_city(osm,plan,evidence,terrain.existing)
    by_id = {b["id"]:b for b in standing["buildings"]}
    errors = []
    for actual in rendered:
        source = by_id.get(actual["osm_id"])
        if source is None:
            errors.append(f"Rendered building no longer has a mapped identity: {actual['osm_id']}")
            continue
        matches = source["height_source"] == SOURCE
        if matches != (actual["height_source"] == SOURCE) or (matches and
                (tuple(actual.get("xplan",())) != (source["plan_rights"]["plan"], source["plan_rights"]["cell"])
                 or abs(source["height_m"]-actual.get("h",actual.get("height_m",-1)))>.011)):
            errors.append(f"Published ceiling is not reproducible on original footprint {actual['osm_id']}")
    return errors
