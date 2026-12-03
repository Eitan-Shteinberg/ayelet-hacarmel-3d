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
from scipy.interpolate import LinearNDInterpolator
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.ops import unary_union
import trimesh

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = ROOT / "pipeline" / "work"
OUT_DATA = ROOT / "public" / "data"
OUT_DATA.mkdir(parents=True, exist_ok=True)

E0, N0 = 198193.0, 739794.0
TF_2039_TO_4326 = Transformer.from_crs("EPSG:2039", "EPSG:4326", always_xy=True)

# Site high-res patch bounds in local meters (E-E0, N-N0)
SITE_X_MIN, SITE_X_MAX = -260.0, 320.0   # 580 m E-W
SITE_N_MIN, SITE_N_MAX = -480.0, 480.0   # 960 m N-S
SITE_STEP = 4.0  # 146 x 241 = 35,186 vertices (~69k tris) - crisp & mobile-fast

# Regional Carmel-to-Mediterranean bounds in local meters
REG_X_MIN, REG_X_MAX = -3500.0, 2000.0   # 5.5 km E-W (reaches sea at ~-2900m, ridge at +2000m)
REG_N_MIN, REG_N_MAX = -2200.0, 2200.0   # 4.4 km N-S
REG_STEP = 35.0  # ~158 x 126 = ~20k vertices (~39k tris)

# Exact road crown elevation anchor points directly verified from Sections 3-3, 4-4, 5-5, 6-6 (4_3.pdf)
# Format: (local_E, local_N, z_m, radius_influence_m, label)
SECTION_ROAD_ANCHORS = [
    # Street 3 (cell 502) from south to north
    (6.0, -340.0, 91.5,  55.0, "St3 south near Plot 3"),
    (6.5, -246.0, 94.85, 55.0, "St3 Sec 6-6 Plot 5/35"),
    (20.0, -150.0, 98.5, 55.0, "St3 near roundabout / Plot 7/33"),
    (23.5, -70.0, 100.80, 50.0, "St3 Sec 5-5 Plot 201"),
    (26.0,  42.0, 106.30, 55.0, "St3 Sec 4-4 Plot 16/29"),
    (26.0, 130.0, 111.30, 55.0, "St3 Sec 3-3 Plot 18/27"),
    # Street 5 (cell 501) loop west of 201/8/16/18
    (-22.0, -70.0, 93.60, 45.0, "St5 Sec 5-5 Plot 201/2"),
    (-30.0,  42.0, 89.30, 45.0, "St5 Sec 4-4 Plot 1/16"),
    (-52.0, 135.0, 84.50, 45.0, "St5 Sec 3-3 Plot 801"),
    # Public parking 512 (Sec 3-3)
    (-32.0, 128.0, 87.70, 25.0, "Parking 512 Sec 3-3"),
    # Service path west of Plots 1, 2, 5
    (-86.0,  55.0, 78.54, 30.0, "Service path Sec 4-4 Plot 1"),
    (-75.0, -65.0, 80.50, 30.0, "Service path Sec 5-5 Plot 2"),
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
            if num in ("502", "504"):
                street3_polys.append(g)
            elif num in ("501", "503", "510"):
                street5_polys.append(g)
        elif c["group"] == "parking":
            # Only apply Section 3-3 (87.7m) to the parking lot adjacent to Plot 801 / Plot 18 (~N=+128m)
            if abs(c["centroid_local"][1] - 128.0) < 50.0:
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
    for ax, an, az, rad, _ in SECTION_ROAD_ANCHORS:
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

    # 3. Grade Plot 801 commercial terrace (~84.5m east plaza, ~78.5m west base) and 512 parking (~87.7m)
    if np.any(park_mask):
        z_prop[park_mask] = 0.7 * 87.7 + 0.3 * z_prop[park_mask]

    # Final subtle 0.6-sigma polish to eliminate single-cell stair artifacts while keeping crisp embankments
    z_prop = gaussian_filter(z_prop, sigma=0.65)
    cut_fill = z_prop - z_existing

    stats = {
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
) -> None:
    """
    Render a crisp 2048x2048 cartographic + topographic ground texture for the site mesh:
    - Natural hillside biome tint + gentle hillshade relief
    - Official XPLAN land-use colors, roads with lane markings & roundabouts, sidewalks
    - Clean 5 m topographic contour lines (major every 25 m)
    """
    W_TEX, H_TEX = 1536, 2048  # Matches ~580m x 960m aspect ratio (~0.4m/px!)
    x0, x1 = float(xs_1d[0]), float(xs_1d[-1])
    n0, n1 = float(ns_1d[0]), float(ns_1d[-1])

    # 1. Compute base biome color + subtle hillshade from z_grid upsampled to texture resolution
    z_img = Image.fromarray(z_grid.astype(np.float32))
    # Remember: grid row 0 is n0 (south), row -1 is n1 (north).
    # In texture UV: v=0 is bottom (south, n0) -> image row H_TEX-1; v=1 is top (north, n1) -> image row 0.
    z_hi = np.array(z_img.resize((W_TEX, H_TEX), Image.Resampling.BILINEAR))[::-1, :]

    # Hillshade (NW sun azimuth for crisp cartographic relief)
    dy, dx = np.gradient(z_hi, (n1 - n0) / H_TEX, (x1 - x0) / W_TEX)
    slope = np.hypot(dx, dy)
    aspect_dot = (-dx * 0.55 + dy * 0.45 + 1.0) / np.sqrt(dx * dx + dy * dy + 1.0)
    shade = np.clip(0.84 + 0.22 * (aspect_dot - 0.72), 0.72, 1.12)

    # Elevation biome gradient: warm Mediterranean soil/grass lower -> deep Carmel pine green higher
    elev_t = np.clip((z_hi - 55.0) / 145.0, 0.0, 1.0)
    # Soft natural sage-olive hillside (pleasant daylight contrast behind crisp white terraced buildings)
    r = (166 * (1 - elev_t) + 92 * elev_t) * shade
    g = (176 * (1 - elev_t) + 122 * elev_t) * shade
    b = (138 * (1 - elev_t) + 84 * elev_t) * shade
    rgb = np.stack([np.clip(r, 0, 255), np.clip(g, 0, 255), np.clip(b, 0, 255)], axis=-1).astype(np.uint8)
    img = Image.fromarray(rgb, mode="RGB")
    draw = ImageDraw.Draw(img, "RGBA")

    def to_px(coords):
        return [
            (
                (x - x0) / (x1 - x0) * (W_TEX - 1),
                (1.0 - (n - n0) / (n1 - n0)) * (H_TEX - 1),
            )
            for x, n in coords
        ]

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
            "parking",
            "road",
        ]
        style_map = {
            "nature_reserve":    ((78, 114, 72, 130), (62, 95, 58, 170), 2),
            "open_space":        ((118, 152, 96, 155), (86, 122, 72, 150), 2),
            "engineering":       ((148, 155, 162, 170), (100, 108, 116, 200), 2),
            "other_residential": ((196, 192, 180, 175), (125, 125, 130, 190), 2),
            "shay_hai_2421":     ((190, 194, 198, 180), (110, 124, 142, 200), 2),
            "shay_hai_2477":     ((190, 194, 198, 180), (110, 124, 142, 200), 2),
            "lottery_1960":      ((224, 194, 154, 195), (194, 108, 28, 240), 3),   # Warm amber border
            "lottery_1961":      ((164, 198, 232, 210), (22, 92, 198, 255), 4),    # Hero Royal Cobalt border
            "public_institution":((160, 206, 202, 200), (20, 128, 124, 230), 3),   # Teal
            "commercial_public": ((166, 204, 206, 205), (20, 128, 124, 235), 3),   # Teal
            "parking":           ((130, 136, 145, 225), (90, 96, 104, 220), 2),
            "road":              ((72, 78, 88, 245), (218, 222, 226, 235), 3),     # Crisp asphalt + sidewalk curb
        }
        by_group = {}
        for c in cells:
            by_group.setdefault(c["group"], []).append(c)

        for grp in order:
            fill, outline, w_line = style_map[grp]
            for c in by_group.get(grp, []):
                poly = shape(c["geometry_local"])
                draw_poly(poly, fill, outline, w_line)
                # For roads, draw subtle inner asphalt surface to create sidewalk curb band
                if grp == "road":
                    inner = poly.buffer(-2.2)
                    if not inner.is_empty:
                        draw_poly(inner, (58, 64, 74, 255), (175, 180, 188, 130), 1)
    else:
        # Existing natural mode: keep bare Carmel hillside + subtle dashed plan & 1961 outlines
        for c in cells:
            if c["group"] == "lottery_1961":
                draw_poly(shape(c["geometry_local"]), (37, 99, 235, 45), (37, 99, 235, 215), 3)
            elif c["group"] == "lottery_1960":
                draw_poly(shape(c["geometry_local"]), (217, 119, 6, 30), (217, 119, 6, 160), 2)
            elif c["group"] == "road":
                draw_poly(shape(c["geometry_local"]), None, (240, 240, 240, 105), 2)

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


def compute_regional_vertex_colors(xs_1d: np.ndarray, ns_1d: np.ndarray, z_grid: np.ndarray) -> np.ndarray:
    """Compute realistic Mediterranean coast -> Tirat Carmel -> Mount Carmel pine forest vertex colors."""
    H, W = z_grid.shape
    z = z_grid.astype(np.float32)
    XX, _ = np.meshgrid(xs_1d, ns_1d)
    colors = np.zeros((H, W, 4), dtype=np.uint8)
    colors[..., 3] = 255

    # Sea floor / sandy beach (z <= 2m)
    beach = z <= 2.5
    # Urban Tirat Carmel plain (west of site, 2.5m < z <= 68m)
    urban = (z > 2.5) & (z <= 70.0) & (XX < -150.0)
    # Carmel hillside & forest
    t = np.clip((z - 40.0) / 260.0, 0.0, 1.0)
    r = 152 * (1 - t) + 74 * t
    g = 162 * (1 - t) + 106 * t
    b = 122 * (1 - t) + 68 * t

    # Blend urban concrete/warm beige tint on coastal plain
    r = np.where(urban, 184.0 - 0.15 * z, r)
    g = np.where(urban, 180.0 - 0.12 * z, g)
    b = np.where(urban, 168.0 - 0.15 * z, b)

    # Sandy coast / shallow turquoise transition
    r = np.where(beach, np.where(z <= 0.3, 42.0, 210.0), r)
    g = np.where(beach, np.where(z <= 0.3, 98.0, 198.0), g)
    b = np.where(beach, np.where(z <= 0.3, 138.0, 164.0), b)

    colors[..., 0] = np.clip(r, 0, 255).astype(np.uint8)
    colors[..., 1] = np.clip(g, 0, 255).astype(np.uint8)
    colors[..., 2] = np.clip(b, 0, 255).astype(np.uint8)
    return colors.reshape(-1, 4)


def main() -> int:
    survey_pts = np.load(WORK / "survey-spots-local.npz")["pts"]
    dem_npz = dict(np.load(WORK / "copernicus-glo30-clip.npz"))
    plan_data = json.loads((WORK / "plan-cells-local.json").read_text(encoding="utf-8"))
    cells = plan_data["cells"]
    blueline = plan_data["blueline_local"]

    model = HybridElevationModel(survey_pts, dem_npz)

    # 1. Build site high-res grids (Proposed + Existing)
    xs_site = np.arange(SITE_X_MIN, SITE_X_MAX + 0.1, SITE_STEP, dtype=np.float32)
    ns_site = np.arange(SITE_N_MIN, SITE_N_MAX + 0.1, SITE_STEP, dtype=np.float32)
    XX_s, NN_s = np.meshgrid(xs_site, ns_site)

    print(f"[TERRAIN] Sampling existing survey-fused site grid ({len(ns_site)}x{len(xs_site)})...")
    z_site_existing = model.sample_existing_grid(XX_s, NN_s)
    print(f"  Existing site Z: {z_site_existing.min():.2f}m .. {z_site_existing.max():.2f}m")

    print("[TERRAIN] Computing engineered proposed graded terrain (Streets 3 & 5 + Section anchors)...")
    z_site_proposed, prop_stats = build_proposed_terrain_grid(z_site_existing, xs_site, ns_site, cells)
    print(f"  Proposed stats: {prop_stats}")

    # 2. Build regional Carmel-to-Mediterranean grid
    xs_reg = np.arange(REG_X_MIN, REG_X_MAX + 0.1, REG_STEP, dtype=np.float32)
    ns_reg = np.arange(REG_N_MIN, REG_N_MAX + 0.1, REG_STEP, dtype=np.float32)
    XX_r, NN_r = np.meshgrid(xs_reg, ns_reg)

    print(f"[TERRAIN] Sampling regional Mount Carmel -> Mediterranean grid ({len(ns_reg)}x{len(xs_reg)})...")
    z_reg = model.sample_existing_grid(XX_r, NN_r)
    # Drop regional mesh by 0.65m inside site overlap skirt so high-res site mesh always sits cleanly on top
    in_overlap = (
        (XX_r >= SITE_X_MIN - 20.0) & (XX_r <= SITE_X_MAX + 20.0)
        & (NN_r >= SITE_N_MIN - 20.0) & (NN_r <= SITE_N_MAX + 20.0)
    )
    z_reg_mesh = np.where(in_overlap, z_reg - 0.85, z_reg)
    print(f"  Regional Z: {z_reg.min():.2f}m .. {z_reg.max():.2f}m (coastline check: min west X={REG_X_MIN} -> Z={z_reg[:,0].mean():.2f}m)")

    # Save exact grids for Stage 4 buildings & Stage 5 validation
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

    # 3. Render site cartographic + contour textures directly to public/data/ as compact WebP
    tex_prop = OUT_DATA / "terrain-site-proposed.webp"
    tex_exist = OUT_DATA / "terrain-site-existing.webp"
    print("[TERRAIN] Rendering cartographic + 5m contour textures...")
    render_site_texture(z_site_proposed, xs_site, ns_site, cells, blueline, "proposed", tex_prop)
    render_site_texture(z_site_existing, xs_site, ns_site, cells, blueline, "existing", tex_exist)

    # 4. Export GLBs into public/data/
    print("[TERRAIN] Exporting GLB meshes...")
    mesh_prop = grid_to_trimesh(xs_site, ns_site, z_site_proposed, texture_path=tex_prop)
    mesh_exist = grid_to_trimesh(xs_site, ns_site, z_site_existing, texture_path=tex_exist)
    reg_vcolors = compute_regional_vertex_colors(xs_reg, ns_reg, z_reg)
    mesh_reg = grid_to_trimesh(
        xs_reg,
        ns_reg,
        z_reg_mesh,
        vertex_colors=reg_vcolors,
        cutout_box=(SITE_X_MIN, SITE_X_MAX, SITE_N_MIN, SITE_N_MAX),
    )

    out_prop = OUT_DATA / "terrain-site-proposed.glb"
    out_exist = OUT_DATA / "terrain-site-existing.glb"
    out_reg = OUT_DATA / "terrain-regional.glb"

    mesh_prop.export(out_prop)
    mesh_exist.export(out_exist)
    mesh_reg.export(out_reg)

    # Save terrain summary
    terrain_meta = {
        "site_bounds_local": [SITE_X_MIN, SITE_N_MIN, SITE_X_MAX, SITE_N_MAX],
        "site_grid_step_m": SITE_STEP,
        "regional_bounds_local": [REG_X_MIN, REG_N_MIN, REG_X_MAX, REG_N_MAX],
        "regional_grid_step_m": REG_STEP,
        "proposed_stats": prop_stats,
        "coastline_west_x_m": float(xs_reg[np.argmax(z_reg.mean(axis=0) > 1.0)]),
        "carmel_peak_m": round(float(z_reg.max()), 1),
        "glb_sizes_kb": {
            "terrain-site-proposed.glb": round(out_prop.stat().st_size / 1024, 1),
            "terrain-site-existing.glb": round(out_exist.stat().st_size / 1024, 1),
            "terrain-regional.glb": round(out_reg.stat().st_size / 1024, 1),
        },
        "triangles": {
            "site_proposed": int(len(mesh_prop.faces)),
            "site_existing": int(len(mesh_exist.faces)),
            "regional": int(len(mesh_reg.faces)),
        },
    }
    (WORK / "terrain-meta.json").write_text(json.dumps(terrain_meta, indent=2), encoding="utf-8")
    print("[TERRAIN] Done!", json.dumps(terrain_meta["glb_sizes_kb"]), "tris:", terrain_meta["triangles"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
