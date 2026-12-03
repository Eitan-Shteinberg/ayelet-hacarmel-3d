"""
Stage 3b: Generate compact, tileable procedural PBR architectural textures (WebP)
strictly grounded in Takanon 355-0578310 §6.1.ה & §4.1.2.ב:
  1) carmel-stone.webp + carmel-stone-bump.webp  — Israeli sawn Carmel limestone (אבן נסורה)
  2) stucco-plaster.webp                         — Warm Mediterranean architectural mineral plaster
  3) vault-roof-tiles.webp                       — Terracotta-slate standing-seam / tiled Carmel roof
  4) balcony-deck.webp                           — Outdoor travertine / porcelain terrace pavers
"""
from __future__ import annotations

import pathlib
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter

ROOT = pathlib.Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "public" / "data" / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def make_carmel_stone() -> None:
    """Warm Jerusalem / Carmel sawn limestone ashlar coursing (512x512 tileable)."""
    W, H = 512, 512
    rng = np.random.default_rng(1961)
    albedo = Image.new("RGB", (W, H), (176, 166, 148))
    bump = Image.new("L", (W, H), 80)
    da = ImageDraw.Draw(albedo)
    db = ImageDraw.Draw(bump)

    # 8 horizontal courses of ashlar stone (64 px tall each)
    course_h = 64
    for row in range(H // course_h):
        y0 = row * course_h
        y1 = y0 + course_h - 3
        offset = (row % 2) * 64 + int(rng.integers(-12, 12))
        x = -offset
        while x < W:
            bw = int(rng.choice([96, 128, 160]))
            x0, x1 = x, x + bw - 3
            # Warm cream-buff Carmel limestone tonal variation
            base = int(rng.integers(208, 228))
            r = min(255, base + int(rng.integers(-4, 6)))
            g = min(255, base - 10 + int(rng.integers(-4, 5)))
            b = min(255, base - 28 + int(rng.integers(-5, 5)))
            for wrap in (0, W, -W):
                da.rectangle([x0 + wrap, y0, x1 + wrap, y1], fill=(r, g, b))
                db.rectangle([x0 + wrap, y0, x1 + wrap, y1], fill=int(rng.integers(195, 235)))
            x += bw

    # Add fine limestone mineral grain
    arr = np.array(albedo, dtype=np.float32)
    noise = rng.normal(0.0, 4.5, (H, W, 1))
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(TEX_DIR / "carmel-stone.webp", format="WEBP", quality=84)

    b_arr = np.array(bump.filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32)
    b_arr = np.clip(b_arr + rng.normal(0.0, 5.0, (H, W)), 0, 255).astype(np.uint8)
    Image.fromarray(b_arr, mode="L").save(TEX_DIR / "carmel-stone-bump.webp", format="WEBP", quality=82)


def make_stucco_plaster() -> None:
    """Warm Mediterranean mineral stucco plaster (256x256 tileable)."""
    W, H = 256, 256
    rng = np.random.default_rng(71087)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 244.0
    base[..., 1] = 239.0
    base[..., 2] = 229.0
    # Subtle multi-scale plaster trowel mottling
    coarse = rng.normal(0.0, 5.0, (H // 8, W // 8, 1))
    coarse_up = np.array(
        Image.fromarray(np.clip(coarse[:, :, 0] * 4 + 128, 0, 255).astype(np.uint8)).resize((W, H), Image.Resampling.BILINEAR),
        dtype=np.float32,
    )
    coarse_delta = (coarse_up - 128.0) / 4.0
    fine = rng.normal(0.0, 2.2, (H, W))
    for c in range(3):
        base[..., c] += coarse_delta + fine
    Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).save(
        TEX_DIR / "stucco-plaster.webp", format="WEBP", quality=84
    )


def make_vault_roof_tiles() -> None:
    """Architectural standing-seam / Mediterranean warm slate-terracotta roof (512x512 tileable)."""
    W, H = 512, 512
    rng = np.random.default_rng(3050783)
    # Warm Mediterranean zinc-slate / charcoal-terracotta tone matching Knafo Klimor render
    arr = np.zeros((H, W, 3), dtype=np.float32)
    arr[..., 0] = 148.0
    arr[..., 1] = 132.0
    arr[..., 2] = 118.0

    # Standing-seam vertical ribs every 32 px + horizontal tile course seams every 48 px
    for x in range(0, W, 32):
        arr[:, x : min(W, x + 3), :] -= 24.0
        arr[:, min(W - 1, x + 3) : min(W, x + 5), :] += 16.0
        # Slight per-panel weathering variation
        delta = rng.uniform(-6.0, 6.0)
        arr[:, x : min(W, x + 32), :] += delta
    for y in range(0, H, 48):
        arr[y : min(H, y + 2), :, :] -= 14.0

    arr += rng.normal(0.0, 3.0, (H, W, 1))
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(
        TEX_DIR / "vault-roof-tiles.webp", format="WEBP", quality=84
    )


def make_balcony_deck() -> None:
    """Outdoor light travertine / porcelain terrace paver tiles (256x256 tileable)."""
    W, H = 256, 256
    rng = np.random.default_rng(2026)
    img = Image.new("RGB", (W, H), (170, 162, 148))
    draw = ImageDraw.Draw(img)
    tile = 32
    for r in range(H // tile):
        for c in range(W // tile):
            v = int(rng.integers(212, 226))
            draw.rectangle(
                [c * tile + 1, r * tile + 1, (c + 1) * tile - 2, (r + 1) * tile - 2],
                fill=(v, v - 6, v - 16),
            )
    arr = np.array(img, dtype=np.float32) + rng.normal(0.0, 2.5, (H, W, 1))
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(
        TEX_DIR / "balcony-deck.webp", format="WEBP", quality=84
    )


def make_city_facade() -> None:
    """Illustrative 12.8 × 6.2 m repeat: four 3.2 m bays, two 3.1 m storeys."""
    w, h = 384, 186
    rng = np.random.default_rng(34968)
    plaster = np.array([233, 227, 213]) + rng.normal(0, 2.4, (h, w, 1))
    img = Image.fromarray(np.uint8(np.clip(plaster, 0, 255)))
    draw = ImageDraw.Draw(img)
    for row in range(2):
        y = row * 93
        draw.rectangle((0, y + 85, w, y + 88), fill="#c6bdab")
        for bay in range(4):
            x = bay * 96 + 22
            draw.rectangle((x, y + 19, x + 49, y + 65), fill="#bcb6a6")
            draw.rectangle((x + 3, y + 22, x + 46, y + 61), fill="#616e6f")
            draw.rectangle((x + 5, y + 24, x + 23, y + 59), fill="#8d9d9c")
            draw.rectangle((x + 26, y + 24, x + 44, y + 59), fill="#798989")
            shutter = (5, 18, 8, 3, 26, 4, 10, 15)[bay + row * 4]
            draw.rectangle((x + 3, y + 22, x + 46, y + 22 + shutter), fill="#d2cbb8")
            for slat in range(3, shutter, 4):
                draw.line((x + 3, y + 22 + slat, x + 46, y + 22 + slat), fill="#b9b29f")
            draw.rectangle((x - 3, y + 63, x + 51, y + 65), fill="#f3eddd")
            draw.line((x - 2, y + 66, x + 51, y + 66), fill="#a69e8c")
    img.save(TEX_DIR / "city-facade.webp", format="WEBP", quality=84, method=6)


def make_terrain_detail() -> None:
    """Periodic grit and shallow limestone relief; one tile represents 4 x 4 metres."""
    rng = np.random.default_rng(355)
    field = rng.standard_normal((256, 256)).astype(np.float32)
    broad = gaussian_filter(field, sigma=(4, 9), mode="wrap")
    grit = gaussian_filter(field, sigma=0.7, mode="wrap")
    height = 128 + 19*broad/broad.std() + 16*grit/grit.std() + field*5
    Image.fromarray(height.clip(0, 255).astype(np.uint8)).save(
        TEX_DIR / "terrain-detail-bump.webp", format="WEBP", quality=78)


def main() -> int:
    make_terrain_detail()
    make_carmel_stone()
    make_stucco_plaster()
    make_vault_roof_tiles()
    make_balcony_deck()
    make_city_facade()
    for p in sorted(TEX_DIR.glob("*.webp")):
        print(f"  Generated {p.name}: {p.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
