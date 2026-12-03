"""
Stage 3: Build dual-resolution hybrid terrain meshes (Site Proposed Graded,
Site Existing Natural, Regional Mount Carmel -> Mediterranean Coast) with
survey-grade elevation fusion (1,736 ITM spot elevations + Section 1-1..6-6
road grades + Copernicus GLO-30 regional blend) and cartographic ground textures.
"""
from __future__ import annotations

import json
import math
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy.interpolate import LinearNDInterpolator, RegularGridInterpolator
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.ops import unary_union
import trimesh
import tifffile
from section_controls import road_controls
from city_context import lower_city_roof_cells
from roads import ROUNDABOUTS_LOCAL, CURB, road_surfaces, paint_roads, aerial_road_overlay

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / "pipeline" / "work"
OUT_DATA = ROOT / "public" / "data"
OUT_DATA.mkdir(parents=True, exist_ok=True)

E0, N0 = 198193.0, 739794.0
TF_2039_TO_4326 = Transformer.from_crs("EPSG:2039", "EPSG:4326", always_xy=True)

# Site high-res patch bounds in local meters (E-E0, N-N0)
SITE_X_MIN, SITE_X_MAX = -260.0, 320.0   # 580 m E-W
SITE_N_MIN, SITE_N_MAX = -480.0, 480.0   # 960 m N-S
SITE_STEP = 3.0  # 194 x 321 = 62,274 vertices (crisp embankments, roads, and pads!)

# Regional Carmel-to-Mediterranean bounds in local meters
REG_X_MIN, REG_X_MAX = -3500.0, 2000.0   # 5.5 km E-W (reaches sea at ~-2900m, ridge at +2000m)
REG_N_MIN, REG_N_MAX = -2200.0, 2240.0   # Includes complete footprints intersecting the northern ROI edge.
REG_STEP = 30.0  # ~184 x 147 = ~27k vertices

# Secondary, approximate grading controls (not surveyed stations).
# Format: (local_E, local_N, z_m, radius_influence_m, label)
SECTION_ROAD_ANCHORS = [
    # Street 3 (cell 502) from south to north
    (6.0, -340.0, 91.5,  55.0, "St3 south near Plot 3"),
    (20.0, -150.0, 98.5, 55.0, "St3 near roundabout / Plot 7/33"),
    (-24.5, 136.4, 87.70, 25.0, "Parking 513 Sec 3-3"),
    # Service path west of Plots 1, 2, 5
    (-86.0,  55.0, 78.54, 30.0, "Service path Sec 4-4 Plot 1"),
    (-66.8, -46.7, 80.50, 30.0, "Service path Sec 5-5 Plot 2"),
    (-62.0, -246.0, 81.10, 30.0, "Service path Sec 6-6 Plot 5"),
]


class HybridElevationModel:
    def __init__(self, survey_pts: np.ndarray, dem_npz: dict):
        self.survey_pts = survey_pts
        self.dem_z = dem_npz["elev"]
        self.dem_lons = dem_npz["lons"]
        self.dem_lats = dem_npz["lats"]
        self.srv_tree = cKDTree(survey_pts[:, :2])
        self.srv_lin = LinearNDInterpolator(survey_pts[:, :2], survey_pts[:, 2])

        # Compute local datum bias between survey and Copernicus on open site perimeter
        # (Use a gentle positive bias of +2.5m on hills where DSM includes low canopy/slope smoothing,
        # tapering to 0.0m at sea level so coastline stays strictly at 0.0m)
        self.dem_bias = 0.0

    def sample_dem_grid(self, xs: np.ndarray, ns: np.ndarray) -> np.ndarray:
        """Vectorized bilinear sample of Copernicus GLO-30 for local (x, n) arrays."""
        flat_x = xs.ravel() + E0
        flat_n = ns.ravel() + N0
        lons, lats = TF_2039_TO_4326.transform(flat_x, flat_n)

        ci = np.interp(lons, self.dem_lons, np.arange(len(self.dem_lons)))
        ri = np.interp(lats, self.dem_lats[::-1], np.arange(len(self.dem_lats) - 1, -1, -1))
        r0 = np.clip(np.floor(ri).astype(np.int32), 0, self.dem_z.shape[0] - 2)
        c0 = np.clip(np.floor(ci).astype(np.int32), 0, self.dem_z.shape[1] - 2)
        dr = ri - r0
        dc = ci - c0
        z = (
            self.dem_z[r0, c0] * (1.0 - dr) * (1.0 - dc)
            + self.dem_z[r0, c0 + 1] * (1.0 - dr) * dc
            + self.dem_z[r0 + 1, c0] * dr * (1.0 - dc)
            + self.dem_z[r0 + 1, c0 + 1] * dr * dc
        )
        # Keep ocean cleanly at 0.0m
        z = np.where(z < 0.25, 0.0, z)
        return z.reshape(xs.shape).astype(np.float32)

    def sample_existing_grid(self, xs: np.ndarray, ns: np.ndarray) -> np.ndarray:
        """
        Blend licensed-surveyor spot elevations (inside site) smoothly into Copernicus GLO-30
        outside the survey envelope with C1 smoothstep feathering.
        """
        z_dem = self.sample_dem_grid(xs, ns)
        pts_q = np.column_stack([xs.ravel(), ns.ravel()])

        # Distance to nearest survey spot
        dists, idxs = self.srv_tree.query(pts_q, k=6)
        d_min = dists[:, 0]

        # Linear Delaunay interpolation inside survey convex hull, IDW fallback near edges
        z_lin = self.srv_lin(pts_q)
        w = 1.0 / np.maximum(dists, 0.5) ** 2
        z_idw = np.sum(w * self.survey_pts[idxs, 2], axis=1) / np.sum(w, axis=1)
        z_srv = np.where(np.isnan(z_lin), z_idw, z_lin)

        # Compute smooth local offset between survey & DEM along the 25..90m transition ring
        # Blend weight: 1.0 within 25m of survey points, smoothly tapering to 0.0 at 150m
        t = np.clip((d_min - 25.0) / 125.0, 0.0, 1.0)
        alpha = 1.0 - (3.0 * t * t - 2.0 * t * t * t)  # smoothstep 1 -> 0

        z_blend = alpha * z_srv + (1.0 - alpha) * z_dem.ravel()
        return z_blend.reshape(xs.shape).astype(np.float32)


def rasterize_polygon_mask(poly, xs_1d: np.ndarray, ns_1d: np.ndarray) -> np.ndarray:
    """Fast rasterization of a Shapely polygon/multipolygon onto (len(ns), len(xs)) boolean grid via PIL."""
    w, h = len(xs_1d), len(ns_1d)
    x0, x1 = float(xs_1d[0]), float(xs_1d[-1])
    n0, n1 = float(ns_1d[0]), float(ns_1d[-1])
    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)

    def map_ring(coords):
        return [
            ((x - x0) / (x1 - x0) * (w - 1), (n - n0) / (n1 - n0) * (h - 1))
            for x, n in coords
        ]

    geoms = [poly] if isinstance(poly, Polygon) else list(poly.geoms)
    for g in geoms:
        if g.is_empty:
            continue
        draw.polygon(map_ring(g.exterior.coords), fill=255)
        for interior in g.interiors:
            draw.polygon(map_ring(interior.coords), fill=0)

    return np.array(img) > 127


def build_proposed_terrain_grid(
    z_existing: np.ndarray,
    xs_1d: np.ndarray,
    ns_1d: np.ndarray,
    cells: list[dict],
) -> tuple[np.ndarray, dict]:
    """
    Create engineered proposed graded terrain from existing survey surface +
    official road longitudinal profiles (Streets 3 & 5) + leveled street corridors +
    clean cut/fill terraced transitions.
    """
    XX, NN = np.meshgrid(xs_1d, ns_1d)  # shape (H, W)
    z_prop = z_existing.copy().astype(np.float64)

    # 1. Build road masks (proposed roads: 501=Street 5, 502=Street 3, 503, 504, 510, plus parking 512/513)
    road_polys = []
    street3_polys = []
    street5_polys = []
    parking_polys = []
    for c in cells:
        num = c["num"]
        g = shape(c["geometry_local"])
        if c["group"] == "road":
            road_polys.append(g)
            if num == "502":
                street3_polys.append(g)
            elif num == "501":
                street5_polys.append(g)
        elif c["group"] == "parking":
            # Only apply Section 3-3 (87.7m) to the parking lot adjacent to Plot 801 / Plot 18 (~N=+128m)
            if num == "513":
                parking_polys.append(g)

    road_union = unary_union(road_polys)
    road_mask = rasterize_polygon_mask(road_union, xs_1d, ns_1d)
    st3_mask = rasterize_polygon_mask(unary_union(street3_polys), xs_1d, ns_1d) if street3_polys else np.zeros_like(road_mask)
    st5_mask = rasterize_polygon_mask(unary_union(street5_polys), xs_1d, ns_1d) if street5_polys else np.zeros_like(road_mask)
    park_mask = rasterize_polygon_mask(unary_union(parking_polys), xs_1d, ns_1d) if parking_polys else np.zeros_like(road_mask)

    # 2. Compute smooth proposed road grade along Street 3 and Street 5 using Section 3-3..6-6 anchors
    # First smooth existing grade along each road corridor (cross-slope leveling!)
    z_smooth = gaussian_filter(z_existing.astype(np.float64), sigma=2.0)

    # Apply section road crown corrections smoothly along road corridors
    corr_num = np.zeros_like(z_prop)
    corr_den = np.zeros_like(z_prop)
    crowns = road_controls(cells)
    for ax, an, az, rad, _ in SECTION_ROAD_ANCHORS + [
        (c["x"], c["n"], c["elevation_m"], 50.0, c["cell"]) for c in crowns
    ]:
        dist2 = (XX - ax) ** 2 + (NN - an) ** 2
        w = np.exp(-dist2 / (2.0 * (rad * 0.55) ** 2))
        # Local existing elevation at anchor
        ix = int(np.clip(np.searchsorted(xs_1d, ax), 0, len(xs_1d) - 1))
        in_ = int(np.clip(np.searchsorted(ns_1d, an), 0, len(ns_1d) - 1))
        delta = az - z_smooth[in_, ix]
        corr_num += w * delta
        corr_den += w

    # Blend anchor delta gently onto roads and immediate shoulders
    dist_to_road = distance_transform_edt(~(road_mask | park_mask)) * SITE_STEP
    road_influence = np.clip(1.0 - dist_to_road / 22.0, 0.0, 1.0)
    road_influence = 3 * road_influence**2 - 2 * road_influence**3

    delta_field = np.where(corr_den > 1e-4, corr_num / (corr_den + 0.15), 0.0)
    # Cross-slope flatten within road polygons: for each row (constant N) inside St3 or St5,
    # pull road width toward its centerline elevation so vehicles drive on a flat road deck!
    z_road_target = z_smooth + delta_field
    for mask in (st3_mask, st5_mask):
        for r in range(mask.shape[0]):
            cols = np.where(mask[r])[0]
            if len(cols) >= 2:
                # Split contiguous segments and only cross-level single carriageway slices (<= 28m wide)
                splits = np.where(np.diff(cols) > 1)[0] + 1
                for seg in np.split(cols, splits):
                    if 2 <= len(seg) <= int(28.0 / SITE_STEP):
                        mid_z = float(np.median(z_road_target[r, seg]))
                        z_road_target[r, seg] = 0.80 * mid_z + 0.20 * z_road_target[r, seg]

    # Smooth longitudinal profile of road target and clamp cut/fill to realistic hillside civil grading
    z_road_target = gaussian_filter(z_road_target, sigma=1.2)
    z_prop = (1.0 - road_influence) * z_prop + road_influence * z_road_target
    z_prop = z_existing + np.clip(z_prop - z_existing, -6.5, 5.5)

    # Section 3-3 shows the public parking beside 801 at 87.70 m (XPLAN cell 513).
    if np.any(park_mask):
        z_prop[park_mask] = 0.78 * 87.7 + 0.22 * z_prop[park_mask]

    z_prop = gaussian_filter(z_prop, sigma=0.55)
    # Interpolate *along each road*, not across the two parallel streets. Taper
    # to the surrounding model at shoulders and beyond the first/last crossing.
    for cell, mask in (("501", st5_mask), ("502", st3_mask)):
        stations = sorted((c["n"], c["elevation_m"]) for c in crowns if c["cell"] == cell)
        ns, zs = np.array(stations).T
        outside = np.maximum(0, np.maximum(ns[0] - NN, NN - ns[-1]))
        shoulder = distance_transform_edt(~mask) * SITE_STEP
        t = np.clip(1 - np.maximum(shoulder / 14, outside / 32), 0, 1)
        w = t * t * (3 - 2 * t)
        z_prop += w * (np.interp(NN, ns, zs) - z_prop)

    for rx, rn, r_out, r_isl in ROUNDABOUTS_LOCAL:
        d = np.hypot(XX - rx, NN - rn)
        if np.any(d <= r_out * 0.6):
            r_z = float(np.median(z_prop[d <= r_out * 0.6]))
            w_r = np.clip(1.0 - (d - r_isl - SITE_STEP * 1.5) / r_out, 0.0, 1.0)
            w_r = 3 * w_r**2 - 2 * w_r**3
            z_prop = (1.0 - w_r) * z_prop + w_r * r_z

    cut_fill = z_prop - z_existing

    stats = {
        "section_road_crowns": crowns,
        "site_z_existing_range": [round(float(z_existing.min()), 2), round(float(z_existing.max()), 2)],
        "site_z_proposed_range": [round(float(z_prop.min()), 2), round(float(z_prop.max()), 2)],
        "max_cut_m": round(float(cut_fill.min()), 2),
        "max_fill_m": round(float(cut_fill.max()), 2),
        "mean_abs_grading_m": round(float(np.mean(np.abs(cut_fill))), 2),
    }
    return z_prop.astype(np.float32), stats


def render_site_texture(
    z_grid: np.ndarray,
    xs_1d: np.ndarray,
    ns_1d: np.ndarray,
    cells: list[dict],
    blueline: list[dict],
    mode: str,  # "proposed" or "existing"
    out_path: pathlib.Path,
    cartographic: bool = True,
    natural: Image.Image | None = None,
    surfaces=None,
) -> None:
    """
    Bake the site texture on the sampled terrain grid. Planning mode includes
    parcel colors and contours; concept mode shares the regional satellite albedo.
    """
    W_TEX, H_TEX = 1792, 2560  # ~0.35 m/px crisp architectural landscaping & road markings!
    x0, x1 = float(xs_1d[0]), float(xs_1d[-1])
    n0, n1 = float(ns_1d[0]), float(ns_1d[-1])

    z_img = Image.fromarray(z_grid.astype(np.float32))
    z_hi = np.array(z_img.resize((W_TEX, H_TEX), Image.Resampling.BILINEAR))[::-1, :]

    # Natural Mediterranean organic soil / grass / Carmel limestone scree grain
    rng = np.random.default_rng(3550578)
    mottle_lo = rng.normal(0.0, 9.0, (H_TEX // 16, W_TEX // 16))
    mottle = (
        np.array(
            Image.fromarray(np.clip(mottle_lo * 5 + 128, 0, 255).astype(np.uint8)).resize((W_TEX, H_TEX), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )
        - 128.0
    ) / 5.0
    fine_grain = rng.standard_normal((H_TEX, W_TEX), dtype=np.float32) * 2.4

    dy, dx = np.gradient(z_hi, (n1 - n0) / H_TEX, (x1 - x0) / W_TEX)
    slope = np.hypot(dx, dy)
    rock_t = np.clip((slope - 0.30) / 0.35, 0.0, 0.65)

    if cartographic:
        elev_t = np.clip((z_hi - 55.0) / 145.0, 0.0, 1.0)
        r = (146 * (1 - elev_t) + 84 * elev_t) * (1 - rock_t) + 186 * rock_t + mottle
        g = (158 * (1 - elev_t) + 114 * elev_t) * (1 - rock_t) + 178 * rock_t + mottle * 0.9
        b = (112 * (1 - elev_t) + 74 * elev_t) * (1 - rock_t) + 156 * rock_t + mottle * 0.7
        img = Image.fromarray(np.stack([r, g, b], axis=-1).clip(0, 255).astype(np.uint8))
    else:
        if natural is None or natural.size != (W_TEX, H_TEX):
            raise ValueError("Site ground must use the matching regional imagery window")
        # Preserve the measured albedo. Fade illustrative soil/scree variation
        # out at the patch boundary so the low-resolution mesh matches it.
        edge_x = np.minimum(np.arange(W_TEX), np.arange(W_TEX)[::-1]) * (x1-x0)/(W_TEX-1)
        edge_n = np.minimum(np.arange(H_TEX), np.arange(H_TEX)[::-1]) * (n1-n0)/(H_TEX-1)
        blend = np.minimum(edge_x[None, :], edge_n[:, None]).clip(0, 20).astype(np.float32)/20
        grain = blend * ((0.35 + rock_t)*mottle + (0.25 + rock_t)*fine_grain)
        img = Image.fromarray((np.asarray(natural) + grain[:, :, None]).clip(0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img, "RGBA")

    def to_px_pt(x: float, n: float) -> tuple[float, float]:
        return (
            (x - x0) / (x1 - x0) * (W_TEX - 1),
            (1.0 - (n - n0) / (n1 - n0)) * (H_TEX - 1),
        )

    def to_px(coords):
        return [to_px_pt(x, n) for x, n in coords]

    def draw_poly(poly, fill, outline=None, width=1):
        geoms = [poly] if isinstance(poly, Polygon) else list(poly.geoms)
        for g_ in geoms:
            if g_.is_empty:
                continue
            pts = to_px(g_.exterior.coords)
            if fill is not None:
                draw.polygon(pts, fill=fill)
            if outline is not None:
                draw.line(pts + [pts[0]], fill=outline, width=width)

    if mode == "proposed":
        # Draw land-use cells in z-order: reserve/open space -> residential pads -> public -> parking -> roads
        order = [
            "nature_reserve",
            "open_space",
            "engineering",
            "other_residential",
            "shay_hai_2421",
            "shay_hai_2477",
            "lottery_1960",
            "lottery_1961",
            "public_institution",
            "commercial_public",
        ]
        style_map = {
            "nature_reserve":    ((74, 108, 66, 95),   (64, 96, 56, 120), 2),
            "open_space":        ((112, 146, 86, 165), (86, 118, 68, 130), 2),
            "engineering":       ((156, 158, 154, 185),(110, 114, 118, 180), 2),
            "other_residential": ((176, 186, 152, 185),(136, 142, 134, 180), 2),
            "shay_hai_2421":     ((174, 184, 154, 185),(118, 130, 142, 190), 2),
            "shay_hai_2477":     ((174, 184, 154, 185),(118, 130, 142, 190), 2),
            "lottery_1960":      ((188, 186, 150, 195),(196, 116, 36, 235), 4),
            "lottery_1961":      ((158, 188, 146, 215),(30, 104, 214, 255), 5),
            "public_institution":((188, 196, 184, 210),(24, 136, 132, 230), 3),
            "commercial_public": ((196, 194, 184, 225),(24, 136, 132, 235), 3),
        }
        by_group = {}
        for c in cells:
            by_group.setdefault(c["group"], []).append(c)

        for grp in order if cartographic else ():
            fill, outline, w_line = style_map[grp]
            for c in by_group.get(grp, []):
                poly = shape(c["geometry_local"])
                draw_poly(poly, fill, outline, w_line)
                if grp == "lottery_1961":
                    inner_pad = poly.buffer(-3.5)
                    if not inner_pad.is_empty:
                        draw_poly(inner_pad, (198, 194, 178, 120), None, 0)

        paint_roads(img, surfaces, to_px, (fine_grain + 0.3*mottle).astype(np.int16),
                    parking=[shape(c["geometry_local"]) for c in by_group.get("parking", [])])
    elif cartographic:
        # Existing natural mode: keep bare Carmel hillside + subtle dashed plan & 1961 outlines
        for c in cells:
            if c["group"] == "lottery_1961":
                draw_poly(shape(c["geometry_local"]), (37, 99, 235, 45), (37, 99, 235, 215), 3)
            elif c["group"] == "lottery_1960":
                draw_poly(shape(c["geometry_local"]), (217, 119, 6, 30), (217, 119, 6, 160), 2)
            elif c["group"] == "road":
                draw_poly(shape(c["geometry_local"]), None, (240, 240, 240, 105), 2)

    if not cartographic:
        img.save(out_path, format="WEBP", quality=86, method=4)
        return

    # Plan statutory blue-line boundary
    for bl in blueline:
        draw_poly(shape(bl), None, (30, 64, 175, 185), 3)

    # 2. Crisp 5m topographic contour overlay (computed directly from z_hi)
    # Major contours every 20m, minor every 5m
    img_arr = np.array(img, dtype=np.float32)
    z_5 = np.floor(z_hi / 5.0)
    z_20 = np.floor(z_hi / 20.0)
    minor_edge = (
        (z_5 != np.roll(z_5, 1, axis=0))
        | (z_5 != np.roll(z_5, 1, axis=1))
    )
    major_edge = (
        (z_20 != np.roll(z_20, 1, axis=0))
        | (z_20 != np.roll(z_20, 1, axis=1))
    )
    minor_edge[0, :] = minor_edge[:, 0] = False
    major_edge[0, :] = major_edge[:, 0] = False

    # Darken slightly along contour lines for architectural survey clarity
    img_arr[minor_edge] = img_arr[minor_edge] * 0.86 + np.array([28, 34, 28]) * 0.14
    img_arr[major_edge] = img_arr[major_edge] * 0.68 + np.array([24, 30, 24]) * 0.32
    img = Image.fromarray(np.clip(img_arr, 0, 255).astype(np.uint8), mode="RGB")
    img.save(out_path, format="WEBP", quality=86, method=4)


def grid_to_trimesh(
    xs_1d: np.ndarray,
    ns_1d: np.ndarray,
    z_grid: np.ndarray,
    texture_path: pathlib.Path | None = None,
    vertex_colors: np.ndarray | None = None,
    cutout_box: tuple[float, float, float, float] | None = None,
) -> trimesh.Trimesh:
    """
    Convert (H, W) height grid in local ITM (E-E0, N-N0, Z) to right-handed Y-up Three.js Trimesh:
      X = E - E0 (East)
      Y = Z      (Up)
      Z = -(N - N0) (North is -Z, South is +Z)
    """
    H, W = z_grid.shape
    XX, NN = np.meshgrid(xs_1d, ns_1d)
    verts = np.column_stack([XX.ravel(), z_grid.ravel(), -NN.ravel()]).astype(np.float32)

    # UVs: u in [0, 1] left-to-right (W), v in [0, 1] bottom-to-top (S -> N)
    uu = np.linspace(0.0, 1.0, W, dtype=np.float32)
    vv = np.linspace(0.0, 1.0, H, dtype=np.float32)
    UU, VV = np.meshgrid(uu, vv)
    uvs = np.column_stack([UU.ravel(), VV.ravel()]).astype(np.float32)

    # Vectorized quad -> 2 CCW triangles (facing +Y up!)
    # Check winding: r increases -> N increases -> Z decreases (-N).
    # Cell corners: i00=(r,c), i10=(r,c+1) [+X], i01=(r+1,c) [-Z], i11=(r+1,c+1)
    # Cross((i10 - i00), (i01 - i00)) = (+X) x (-Z) = +Y (UP!) -> CCW is (i00, i10, i11) and (i00, i11, i01)!
    rr = np.arange(H - 1, dtype=np.int32)
    cc = np.arange(W - 1, dtype=np.int32)
    RR, CC = np.meshgrid(rr, cc, indexing="ij")
    i00 = (RR * W + CC).ravel()
    i10 = i00 + 1
    i01 = i00 + W
    i11 = i01 + 1

    if cutout_box is not None:
        cx0, cx1, cn0, cn1 = cutout_box
        cell_x = 0.5 * (xs_1d[CC.ravel()] + xs_1d[CC.ravel() + 1])
        cell_n = 0.5 * (ns_1d[RR.ravel()] + ns_1d[RR.ravel() + 1])
        # Only remove quads strictly well inside the site box (leave a 15m overlap skirt dropped slightly)
        inside = (cell_x > cx0 + 14.0) & (cell_x < cx1 - 14.0) & (cell_n > cn0 + 14.0) & (cell_n < cn1 - 14.0)
        keep = ~inside
        i00, i10, i01, i11 = i00[keep], i10[keep], i01[keep], i11[keep]

    f1 = np.column_stack([i00, i10, i11])
    f2 = np.column_stack([i00, i11, i01])
    faces = np.vstack([f1, f2]).astype(np.int32)

    if texture_path is not None:
        # Keep UVs on mesh without embedding uncompressed PNG (we load the compact WebP externally in Three.js)
        mat = trimesh.visual.material.PBRMaterial(metallicFactor=0.0, roughnessFactor=0.92)
        visual = trimesh.visual.TextureVisuals(uv=uvs, material=mat)
        mesh = trimesh.Trimesh(vertices=verts, faces=faces, visual=visual, process=False)
    elif vertex_colors is not None:
        mesh = trimesh.Trimesh(vertices=verts, faces=faces, vertex_colors=vertex_colors, process=False)
    else:
        mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=False)

    return mesh


def mapped_coast(xs, ns):
    """Western ocean/land interface in local ITM, sampled at the regional grid step."""
    with tifffile.TiffFile(ROOT / "pipeline" / "raw" / "water-mask.tif") as tif:
        page = tif.pages[0]
        mask = page.asarray()
        sx, sy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, west, north, _ = page.tags["ModelTiepointTag"].value
    xx, nn = np.meshgrid(xs, ns)
    lon, lat = TF_2039_TO_4326.transform(xx + E0, nn + N0)
    row, col = np.rint((north - lat) / sy).astype(int), np.rint((lon - west) / sx).astype(int)
    if np.any(row < 0) or np.any(row >= mask.shape[0]) or np.any(col < 0) or np.any(col >= mask.shape[1]):
        raise ValueError("Regional grid exceeds WBM coverage")
    ocean = mask[row, col] == 1
    if not ocean[:, 0].all() or not (~ocean).any(axis=1).all():
        raise ValueError("No offshore-to-land transition on a regional transect")
    land = np.argmax(~ocean, axis=1)
    return (xs[land - 1] + xs[land]) * 0.5


def regional_ground(
    z_reg: np.ndarray,
    xs_reg: np.ndarray,
    ns_reg: np.ndarray,
    osm_local: dict,
    coast_x: np.ndarray,
    cover: dict,
) -> Image.Image:
    W_TEX, H_TEX = 1536, 1280
    x0, x1 = float(xs_reg[0]), float(xs_reg[-1])
    n0, n1 = float(ns_reg[0]), float(ns_reg[-1])

    xs, ns = cover["xs"], cover["ns"]
    rgb = cover["rgb"].astype(np.float32)
    classes = cover["classes"]
    nn, xx = np.meshgrid(ns, xs, indexing="ij")
    z = RegularGridInterpolator((ns_reg, xs_reg), z_reg, bounds_error=False, fill_value=None)((nn, xx))
    slope = np.hypot(*np.gradient(z, 10, 10))
    inland = xx - np.interp(ns, ns_reg, coast_x)[:, None]
    rock = np.clip((slope-0.18)/0.6, 0, 1) * np.isin(classes, [20, 30, 60])
    rgb += rock[:, :, None]*np.array([17, 15, 13])
    beach = ((inland >= 0) & (inland <= 90) & (z < 8) & np.isin(classes, [60, 80, 30]))
    rgb[beach] = 0.55*rgb[beach] + 0.45*np.array([215, 192, 148])
    rgb[inland < 0] = 0.45*rgb[inland < 0] + np.array([14, 53, 65])
    rgb[classes == 10] *= [0.96, 1.02, 0.95]
    ground = Image.fromarray(rgb.clip(0, 255).astype(np.uint8)[::-1])
    img = ground_window(ground, (xs[0], ns[0], xs[-1], ns[-1]),
                        (x0, n0, x1, n1), (W_TEX, H_TEX))
    draw = ImageDraw.Draw(img, "RGBA")

    def to_px(coords):
        return [
            (
                (x - x0) / (x1 - x0) * (W_TEX - 1),
                (1.0 - (n - n0) / (n1 - n0)) * (H_TEX - 1),
            )
            for x, n in coords
        ]

    for green in osm_local["green_areas"]:
        if green["kind"] not in ("park", "pitch"):
            continue
        geom = shape(green["geometry_local"])
        for poly in getattr(geom, "geoms", [geom]):
            draw.polygon(to_px(poly.exterior.coords), fill=(92, 130, 77, 45))
    width_by_hw = {"motorway": 3, "trunk": 3, "primary": 3, "secondary": 2, "tertiary": 2,
                   "residential": 1, "unclassified": 1, "service": 1}
    for rd in osm_local.get("roads", []):
        pts = to_px(rd["coords"])
        if len(pts) < 2:
            continue
        hw = rd["highway"].removesuffix("_link")
        if hw not in width_by_hw:
            continue
        w_px = width_by_hw[hw]
        col = (86, 86, 83, 155) if hw in ("trunk", "primary", "secondary") else (111, 109, 101, 105)
        draw.line(pts, fill=col, width=w_px, joint="curve")

    return img


def ground_window(image, bounds, window, size):
    """Sample pixel centers at the mesh endpoints (south at the image bottom)."""
    x0, n0, x1, n1 = map(float, bounds)
    left, bottom, right, top = window
    sx, sy = (image.width-1)/(x1-x0), (image.height-1)/(n1-n0)
    dx, dy = (right-left)*sx/(size[0]-1), (top-bottom)*sy/(size[1]-1)
    return image.transform(size, Image.Transform.AFFINE,
                           (dx, 0, (left-x0)*sx+(1-dx)/2, 0, dy, (n1-top)*sy+(1-dy)/2),
                           Image.Resampling.BILINEAR)


def build_roundabout_islands_mesh(z_prop: np.ndarray, xs_1d: np.ndarray, ns_1d: np.ndarray) -> trimesh.Trimesh:
    """Build 3D stone-curbed landscaped roundabout islands along Streets 3 & 5."""
    itp = RegularGridInterpolator((ns_1d, xs_1d), z_prop, bounds_error=False, fill_value=None)
    parts = []
    for rx, rn, _, r_isl in ROUNDABOUTS_LOCAL:
        z0 = float(itp([[rn, rx]])[0])
        curb = trimesh.creation.cylinder(radius=r_isl + CURB, height=0.24, sections=48)
        curb.apply_transform(trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0]))
        curb.apply_translation([rx, z0 + 0.06, -rn])
        curb.visual.vertex_colors = np.tile(np.array([214, 206, 190, 255], dtype=np.uint8), (len(curb.vertices), 1))
        parts.append(curb)
        turf = trimesh.creation.cylinder(radius=r_isl, height=0.06, sections=48)
        turf.apply_transform(trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0]))
        turf.apply_translation([rx, z0 + 0.18, -rn])
        turf.visual.vertex_colors = np.tile(np.array([96, 140, 74, 255], dtype=np.uint8), (len(turf.vertices), 1))
        parts.append(turf)
    return trimesh.util.concatenate(parts)


def main() -> int:
    survey_pts = np.load(WORK / "survey-spots-local.npz")["pts"]
    dem_npz = dict(np.load(WORK / "copernicus-glo30-clip.npz"))
    plan_data = json.loads((WORK / "plan-cells-local.json").read_text(encoding="utf-8"))
    osm_local = json.loads((WORK / "osm-context-local.json").read_text(encoding="utf-8"))
    cells = plan_data["cells"]
    blueline = plan_data["blueline_local"]

    model = HybridElevationModel(survey_pts, dem_npz)

    # 1. Build site high-res 3.0m grids (Proposed + Existing)
    xs_site = np.arange(SITE_X_MIN, SITE_X_MAX + 0.1, SITE_STEP, dtype=np.float32)
    ns_site = np.arange(SITE_N_MIN, SITE_N_MAX + 0.1, SITE_STEP, dtype=np.float32)
    XX_s, NN_s = np.meshgrid(xs_site, ns_site)

    print(f"[TERRAIN v2] Sampling 3.0m existing survey-fused site grid ({len(ns_site)}x{len(xs_site)})...")
    z_site_existing = model.sample_existing_grid(XX_s, NN_s)
    print(f"  Existing site Z: {z_site_existing.min():.2f}m .. {z_site_existing.max():.2f}m")

    print("[TERRAIN v2] Computing engineered proposed graded terrain + leveled roundabouts...")
    z_site_proposed, prop_stats = build_proposed_terrain_grid(z_site_existing, xs_site, ns_site, cells)
    print(f"  Proposed stats: {prop_stats}")

    # 2. Build regional Carmel-to-Mediterranean grid (30m step)
    xs_reg = np.arange(REG_X_MIN, REG_X_MAX + 0.1, REG_STEP, dtype=np.float32)
    ns_reg = np.arange(REG_N_MIN, REG_N_MAX + 0.1, REG_STEP, dtype=np.float32)
    XX_r, NN_r = np.meshgrid(xs_reg, ns_reg)

    print(f"[TERRAIN v2] Sampling regional Mount Carmel -> Mediterranean grid ({len(ns_reg)}x{len(xs_reg)})...")
    z_reg = model.sample_existing_grid(XX_r, NN_r)
    z_reg = lower_city_roof_cells(z_reg, xs_reg, ns_reg, osm_local,
                                  (SITE_X_MIN-30, SITE_N_MIN-30, SITE_X_MAX+30, SITE_N_MAX+30))
    coast_x = mapped_coast(xs_reg, ns_reg)
    z_reg[XX_r < coast_x[:, None]] = 0
    in_overlap = (
        (XX_r >= SITE_X_MIN - 24.0) & (XX_r <= SITE_X_MAX + 24.0)
        & (NN_r >= SITE_N_MIN - 24.0) & (NN_r <= SITE_N_MAX + 24.0)
    )
    z_reg_mesh = np.where(in_overlap, z_reg - 0.75, z_reg)

    np.savez_compressed(
        WORK / "terrain-grids.npz",
        xs_site=xs_site,
        ns_site=ns_site,
        z_site_existing=z_site_existing,
        z_site_proposed=z_site_proposed,
        xs_reg=xs_reg,
        ns_reg=ns_reg,
        z_reg=z_reg,
    )

    # 3. Render site + regional OSM Tirat Carmel textures
    tex_prop = OUT_DATA / "terrain-site-proposed.webp"
    tex_exist = OUT_DATA / "terrain-site-existing.webp"
    tex_reg = OUT_DATA / "terrain-regional.webp"
    print("[TERRAIN] Baking registered ESA albedo, OSM context and proposed road surfaces...")
    surfaces = road_surfaces([shape(c["geometry_local"]) for c in cells if c["group"] == "road"])
    parking = [shape(c["geometry_local"]) for c in cells if c["group"] == "parking"]
    overlay = aerial_road_overlay(OUT_DATA / "roads-overlay.webp", surfaces, parking)
    render_site_texture(z_site_proposed, xs_site, ns_site, cells, blueline, "proposed", tex_prop, surfaces=surfaces)
    render_site_texture(z_site_existing, xs_site, ns_site, cells, blueline, "existing", tex_exist)
    regional = regional_ground(z_reg, xs_reg, ns_reg, osm_local, coast_x,
                               dict(np.load(WORK / "worldcover-local.npz")))
    regional.save(tex_reg, format="WEBP", quality=84, method=4)
    site_ground = ground_window(regional, (xs_reg[0], ns_reg[0], xs_reg[-1], ns_reg[-1]),
                                (xs_site[0], ns_site[0], xs_site[-1], ns_site[-1]), (1792, 2560))
    for mode, grid in (("existing", z_site_existing), ("proposed", z_site_proposed)):
        render_site_texture(grid, xs_site, ns_site, cells, blueline, mode,
                            OUT_DATA / f"ground-{mode}.webp", cartographic=False, natural=site_ground.copy(), surfaces=surfaces)
    # Continue proposed roads across both edges of the high-resolution patch;
    # the existing regional surface must not inherit the future pavement.
    def regional_px(coords):
        return [((x-xs_reg[0])/(xs_reg[-1]-xs_reg[0])*(regional.width-1),
                 (ns_reg[-1]-n)/(ns_reg[-1]-ns_reg[0])*(regional.height-1)) for x, n in coords]
    paint_roads(regional, surfaces, regional_px, parking=parking)
    regional.save(OUT_DATA / "terrain-regional-proposed.webp", format="WEBP", quality=84, method=4)

    # 4. Export GLBs + 3D Roundabout Islands
    print("[TERRAIN v2] Exporting GLB meshes...")
    mesh_prop = grid_to_trimesh(xs_site, ns_site, z_site_proposed, texture_path=tex_prop)
    mesh_exist = grid_to_trimesh(xs_site, ns_site, z_site_existing, texture_path=tex_exist)
    mesh_reg = grid_to_trimesh(
        xs_reg,
        ns_reg,
        z_reg_mesh,
        texture_path=tex_reg,
        cutout_box=(SITE_X_MIN, SITE_X_MAX, SITE_N_MIN, SITE_N_MAX),
    )
    mesh_rb = build_roundabout_islands_mesh(z_site_proposed, xs_site, ns_site)

    out_prop = OUT_DATA / "terrain-site-proposed.glb"
    out_exist = OUT_DATA / "terrain-site-existing.glb"
    out_reg = OUT_DATA / "terrain-regional.glb"
    out_rb = OUT_DATA / "roundabouts.glb"

    mesh_prop.export(out_prop)
    mesh_exist.export(out_exist)
    mesh_reg.export(out_reg)
    mesh_rb.export(out_rb)

    terrain_meta = {
        "roads_overlay": overlay,
        "site_bounds_local": [float(xs_site[0]), float(ns_site[0]), float(xs_site[-1]), float(ns_site[-1])],
        "site_grid_step_m": SITE_STEP,
        "regional_bounds_local": [float(xs_reg[0]), float(ns_reg[0]), float(xs_reg[-1]), float(ns_reg[-1])],
        "regional_grid_step_m": REG_STEP,
        "proposed_stats": prop_stats,
        "coastline_local_en": np.column_stack([coast_x, ns_reg]).tolist(),
        "carmel_peak_m": round(float(z_reg.max()), 1),
        "glb_sizes_kb": {
            "terrain-site-proposed.glb": round(out_prop.stat().st_size / 1024, 1),
            "terrain-site-existing.glb": round(out_exist.stat().st_size / 1024, 1),
            "terrain-regional.glb": round(out_reg.stat().st_size / 1024, 1),
            "roundabouts.glb": round(out_rb.stat().st_size / 1024, 1),
            "terrain-regional.webp": round(tex_reg.stat().st_size / 1024, 1),
            "terrain-regional-proposed.webp": round((OUT_DATA / "terrain-regional-proposed.webp").stat().st_size / 1024, 1),
        },
        "triangles": {
            "site_proposed": int(len(mesh_prop.faces)),
            "site_existing": int(len(mesh_exist.faces)),
            "regional": int(len(mesh_reg.faces)),
        },
    }
    (WORK / "terrain-meta.json").write_text(json.dumps(terrain_meta, indent=2), encoding="utf-8")
    print("[TERRAIN v2] Done!", json.dumps(terrain_meta["glb_sizes_kb"]), "tris:", terrain_meta["triangles"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
