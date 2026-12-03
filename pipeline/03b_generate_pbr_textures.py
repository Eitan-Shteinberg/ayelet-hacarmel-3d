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


def main() -> int:
    make_carmel_stone()
    make_stucco_plaster()
    make_vault_roof_tiles()
    make_balcony_deck()
    for p in sorted(TEX_DIR.glob("*.webp")):
        print(f"  Generated {p.name}: {p.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
