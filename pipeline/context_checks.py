"""Stage 5 checks against the delivered geometry, not just its build parameters."""
from __future__ import annotations

import json
import struct
import numpy as np
import shapely
from shapely.geometry import LineString
import trimesh


def _triangles(mesh, label):
    a, b = mesh.metadata["vertex_ranges"][label]
    return mesh.vertices[mesh.faces[(mesh.faces[:, 0] >= a) & (mesh.faces[:, 0] < b)]]


def _caps(tris, up, level=None):
    normals = np.cross(tris[:, 1]-tris[:, 0], tris[:, 2]-tris[:, 0])
    ok = normals[:, 1] > .001 if up else normals[:, 1] < -.001
    if level is not None:
        ok &= np.max(np.abs(tris[:, :, 1]-level), axis=1) < .014
    return tris[ok]


def _footprint(tris):
    if not len(tris):
        return shapely.Polygon()
    return shapely.union_all(shapely.polygons(tris[:, :, [0, 2]] * [1, -1]), grid_size=.004)


def _above_ground(pts, ground, slack=.04):
    return any(y > ground(x, -z)+slack for x, y, z in np.unique(pts.reshape(-1, 3), axis=0))


def validate_context(out_data, meta, ground):
    """Return errors. `ground(east,north)` is Stage 5's shipped proposed mesh sampler."""
    errors = []
    specs = {
        "buildings-planned-other": {"neighbor-plaster", "neighbor-glazing", "terrace-slab", "foundation-ashlar", "vault-metal"},
        "buildings-public": {"civic-ashlar", "civic-roof", "civic-glazing", "teal-trim", "arcade-storefront", "arcade-pier", "foundation-ashlar"},
        "retaining-walls": {"retaining-ashlar", "limestone-coping"},
    }
    layers = {}
    for name, finishes in specs.items():
        path = out_data / (name+".glb")
        if name == "buildings-planned-other":
            with path.open("rb") as f:
                f.seek(12)
                size = struct.unpack("<I4x", f.read(8))[0]
                gltf = json.loads(f.read(size))
            if not any(m["name"] == "vault-metal" and all("NORMAL" in p["attributes"] for p in m["primitives"])
                       for m in gltf["meshes"]):
                errors.append("Delivered barrel roofs lack explicit normals for the smooth curved finish")
        scene = trimesh.load_scene(path, process=False)
        layers[name] = {m.visual.material.name: m for m in scene.geometry.values()}
        if set(layers[name]) != finishes:
            return [f"{name}: missing or unexpected material batches"]
        for finish, m in layers[name].items():
            if (not len(m.faces) or not np.isfinite(m.vertices).all() or
                    not m.nondegenerate_faces().all() or m.visual.material.alphaMode != "OPAQUE"):
                errors.append(f"{name}/{finish}: empty, degenerate, nonfinite or transparent geometry")
            if finish.endswith("ashlar") or finish in ("neighbor-plaster", "vault-metal", "arcade-pier", "terrace-slab"):
                uv = m.visual.uv
                if uv is None or len(uv) != len(m.vertices) or not np.isfinite(uv).all():
                    errors.append(f"{name}/{finish}: expected finite, metre-scaled UVs")

    planned, civic, walls = layers.values()
    vault = planned["vault-metal"]
    normals = vault.vertex_normals[vault.faces]
    crown = vault.face_normals[:, 1] > .5
    gables = np.abs(vault.face_normals[:, 1]) < .02
    if (not np.any(np.linalg.norm(normals[crown, 0]-normals[crown, 1], axis=1) > .015)
            or not np.allclose(normals[gables, :, 1], 0., atol=.012)):
        errors.append("Vaults require smooth arc normals and distinct flat gables")
    contexts = {s["plot"]: s for s in meta["context_buildings"] if s["group"] != "lottery_1960"}
    expected = {"2", *map(str, range(9, 16)), *map(str, range(17, 29))}
    if set(contexts) != expected | {"201", "801"}:
        return errors + ["Missing residential or civic context plots"]
    for num in sorted(expected):
        summary = contexts[num]
        models = summary["building_models"]
        if len(models) != (2 if num == "2" else 1):
            errors.append(f"Plot {num}: wrong number of illustrated bars")
        for b in models:
            label = b["id"]
            mesh = {k: _triangles(m, label) for k, m in planned.items()}
            peak = mesh["vault-metal"][:, :, 1].max()
            panes = np.unique(mesh["neighbor-glazing"][:, :, 1])
            count = b["residential_floors"]
            floor0 = b["first_floor_asl_m"]
            floors = floor0 + 3.1*np.arange(count)
            if (len(panes) != count*2 or not np.allclose(panes[::2], floors+.72, atol=.012)
                    or not np.allclose(panes[1::2], floors+3.1-.48, atol=.012)
                    or abs(peak-b["roof_peak_asl_m"]) > .012
                    or peak-b["datum_asl_m"] > summary["max_height_m"]+.012
                    or b["floors_above_datum"] > summary["max_floors"]):
                errors.append(f"{label}: measured windows/roof differ from floor envelope or height limit")
            if (summary["group"] == "shay_hai_2421" or num == "12") and (
                    len(panes) != 16 or abs(peak-b["datum_asl_m"]-26.92) > .015):
                errors.append(f"{label}: expected eight real occupied levels, not a ninth podium storey")
            footing = mesh["foundation-ashlar"]
            if _above_ground(_caps(footing, False), ground):
                errors.append(f"{label}: hillside footing floats clear of terrain")
            for floor in floors:
                # The stepped rear increment bears on a stone wall & 20 cm slab;
                # the rest bears on the room below. Balconies may cantilever.
                base = _footprint(_caps(mesh["neighbor-plaster"], False, floor))
                stone = _footprint(_caps(footing, True, floor-.2))
                slab = _footprint(_caps(mesh["terrace-slab"], True, floor))
                lower = _footprint(_caps(mesh["neighbor-plaster"], True, floor))
                bearing = lower.union(stone.intersection(slab))
                if base.is_empty or base.difference(bearing.buffer(.02)).area > .05:
                    errors.append(f"{label}: no contiguous bearing under floor {floor:.2f} m")

    pub801 = contexts["801"]["civic_model"]
    front = LineString(pub801["frontage_en"])
    soffit = pub801["soffit_asl_m"]
    core = _footprint(_caps(_triangles(civic["arcade-storefront"], "801"), True, soffit))
    roof = _footprint(_caps(_triangles(civic["civic-ashlar"], "801"), False, soffit))
    piers = _triangles(civic["arcade-pier"], "801")
    pier_tops = shapely.get_parts(_footprint(_caps(piers, True, soffit)))
    if len(pier_tops) < 3 or len(pier_tops) != pub801["pier_count"] or _above_ground(_caps(piers, False), ground):
        errors.append("801: missing independent grade-to-soffit supports")
    if core.is_empty or roof.is_empty or any(
        not roof.buffer(.012).covers(p) or core.intersects(p) or
        abs(core.distance(front.interpolate(front.project(p.centroid)))-3.) > .05 for p in pier_tops
    ):
        errors.append("801: covered plaza frontage is not 3 m deep, or a pier misses the overhang")
    for num in ("201", "801"):
        info = contexts[num]["civic_model"]
        cap = _triangles(civic["teal-trim"], num)[:, :, 1].max()
        if abs(cap-info["roof_peak_asl_m"]) > .012 or cap-info["datum_asl_m"] > contexts[num]["max_height_m"]:
            errors.append(f"{num}: civic roof exceeds modeled or binding envelope")
        base = _triangles(civic["foundation-ashlar" if num == "201" else "arcade-storefront"], num)
        if _above_ground(_caps(base, False), ground):
            errors.append(f"{num}: civic foundation floats clear of grade")

    body = walls["retaining-ashlar"]
    bottom = _caps(body.triangles, False)
    if _above_ground(np.concatenate([bottom.reshape(-1, 3), bottom.mean(axis=1)]), ground):
        errors.append("Retaining masonry is not continuously keyed into proposed grade")
    # On a near-vertical panel, V measures altitude and U measures horizontal run,
    # so a 2.4 m texture repeat really does give eight 30 cm courses.
    tri = body.triangles
    vertical = np.abs(body.face_normals[:, 1]) < .02
    uv = body.visual.uv[body.faces[vertical]]
    for j in (1, 2):
        delta = tri[vertical, j] - tri[vertical, 0]
        diff = np.abs(uv[:, j]-uv[:, 0])
        if (not np.allclose(diff[:, 1], np.abs(delta[:, 1]), atol=.015)
                or not np.allclose(diff[:, 0], np.linalg.norm(delta[:, [0, 2]], axis=1), atol=.025)):
            errors.append("Retaining ashlar has stretched UVs; expected metres on each wall face")
            break
    return errors
