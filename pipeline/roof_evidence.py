"""Appearance evidence on original footprints, before fitting boxes or making GLBs.

annotate_roofs(buildings, origin_itm) is offline and abstains without a source.
For an optional local crop, pass manifest_path pointing to JSON, for example:

  {"file":"crop.tif","sha256":"<64 lowercase hex digits>","source":"Survey name",
   "attribution":"Public attribution from the rights holder","license":"CC-BY-4.0",
   "rights_reference":"https://.../item-specific-license-or-written-grant",
   "offline_processing_and_public_derivatives":true,"cloud_free_true_ortho_rgb":true,
   "acquisition_date":"2025-08-12","native_gsd_m":0.25,"registration_error_m":1.0}

The operator must verify the grant for this specific photograph, not just a portal's
terms. A written permission can be named LicenseRef-DocumentedPermission. Use only
public attribution and a shareable grant reference in the manifest. The date
and registration bound must apply across the supplied crop; split mixed-date
coverage upstream. Registration error includes alignment of roofs with footprints.
Supply an unrotated, north-up, pixel-is-area EPSG:2039 or UTM 36N TIFF, one
8-bit RGB image with optional alpha / embedded scalar GDAL nodata. Convert other
formats *only under the source license*. No imagery is fetched, copied or written.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date
import hashlib
import json
from math import ceil, floor, hypot, isfinite
from pathlib import Path
import re

import numpy as np
from pyproj import Transformer
from shapely import contains_xy, transform
from shapely.affinity import translate
from shapely.geometry import Polygon, box
import tifffile


REVIEW = Path(__file__).with_name("roof_evidence_sources.json")
CLASSES = ("terracotta", "light_flat", "grey_flat")
LOW_RISE_M = 11.5
RESIDENTIAL_OR_UNSPECIFIED = {
    "yes", "building", "residential", "apartments", "house", "detached",
    "semidetached_house", "terrace", "bungalow",
}


def _number(meta, key):
    n = meta.get(key)
    if isinstance(n, bool) or not isinstance(n, (int, float)) or not isfinite(n):
        raise ValueError(f"Missing or invalid {key}")
    return n


def _rights(meta):
    for key in ("source", "attribution", "rights_reference"):
        if not isinstance(meta.get(key), str) or not meta[key].strip():
            raise ValueError(f"Missing {key} for this specific raster")
    if (meta.get("license") not in {"CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "LicenseRef-DocumentedPermission"}
            or meta.get("offline_processing_and_public_derivatives") is not True
            or meta.get("cloud_free_true_ortho_rgb") is not True):
        raise ValueError("A verified grant for offline processing and public derived features, and clear ortho RGB, are required")
    # Neither the standard basemap nor its SDK export / editing permissions are
    # grants for this pipeline. A directly licensed product needs its own grant.
    if any(token in meta["rights_reference"].lower() for token in
           ("10df2279f9684e4a9f6a7f08febac2a9", "226d23f076da478bba4589e7eae95952",
            "8e90a00a0a6845a49262e0b756f57a10", "/world_imagery/", "govmap.gov.il")):
        raise ValueError("A basemap/portal reference is not an offline derivation license")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(meta.get("acquisition_date", ""))):
        raise ValueError("Require a single acquisition date, not a release date or site-only sample")
    date.fromisoformat(meta["acquisition_date"])
    if not (0 < _number(meta, "native_gsd_m") <= 1 and _number(meta, "registration_error_m") >= 0):
        raise ValueError("Require native GSD <= 1 metre and a documented co-registration bound")
    if not re.fullmatch(r"[0-9a-f]{64}", str(meta.get("sha256", ""))):
        raise ValueError("Require the SHA-256 of the actual local GeoTIFF")


@dataclass
class RoofPhoto:
    pixels: np.ndarray
    epsg: int
    west: float
    north: float
    sx: float
    sy: float
    nodata: int | None
    meta: dict

    def __post_init__(self):
        self.project = Transformer.from_crs(2039, self.epsg, always_xy=True)

    @classmethod
    def load(cls, manifest_path):
        manifest = Path(manifest_path)
        meta = json.loads(manifest.read_text(encoding="utf-8"))
        _rights(meta)  # Before opening or hashing any pixels.
        name = meta.get("file")
        if not isinstance(name, str) or not re.fullmatch(r"[^/\\:]+\.tiff?", name, re.I):
            raise ValueError("Supply a GeoTIFF basename next to the local rights manifest")
        path = manifest.parent / name
        if any(Path(str(path) + ext).exists() for ext in (".msk", ".aux.xml")):
            raise ValueError("Use embedded georeferencing and nodata/alpha; external masks are not supported")
        with path.open("rb") as src:
            if src.seek(0, 2) > 256 * 1024**2:
                raise ValueError("Supply a bounded local crop (<=256 MiB)")
            src.seek(0)
            if hashlib.file_digest(src, "sha256").hexdigest() != meta["sha256"]:
                raise ValueError("GeoTIFF hash differs from the rights-cleared source")
            src.seek(0)
            with tifffile.TiffFile(src) as tif:
                return cls.decode(tif, meta)

    @classmethod
    def decode(cls, tif, meta):
        page = tif.pages[0]
        if (len(tif.pages) != 1 or page.subifds or page.dtype != np.uint8
                or page.photometric != 2 or page.planarconfig != 1 or page.samplesperpixel not in (3, 4)
                or page.samplesperpixel == 4 and tuple(page.extrasamples) not in ((1,), (2,))
                or page.imagewidth * page.imagelength > 48_000_000
                or page.axes != "YXS" or int(page.tags.valueof("Orientation", 1)) != 1):
            raise ValueError("Require one bounded, upright, 8-bit RGB or RGBA crop (<= 48 million pixels)")
        geo = tif.geotiff_metadata or {}
        epsg = geo.get("ProjectedCSTypeGeoKey")
        if (epsg not in (2039, 32636) or geo.get("GTRasterTypeGeoKey") != 1
                or geo.get("GTModelTypeGeoKey") != 1 or geo.get("ProjLinearUnitsGeoKey", 9001) != 9001
                or "ModelTransformationTag" in page.tags
                or "ModelPixelScaleTag" not in page.tags or "ModelTiepointTag" not in page.tags):
            raise ValueError("Require native, north-up pixel-is-area GeoTIFF in ITM or UTM zone 36N")
        sx, sy, _ = page.tags["ModelPixelScaleTag"].value
        i, j, _, x, y, _ = page.tags["ModelTiepointTag"].value
        if not all(isfinite(v) for v in (i, j, x, y, sx, sy)) or not (0 < sx <= 1 and 0 < sy <= 1):
            raise ValueError("Invalid native pixel scale or tiepoint")
        nodata = page.tags.valueof("GDAL_NODATA")
        if nodata is not None:
            nodata = int(nodata)
            if not 0 <= nodata <= 255:
                raise ValueError("Invalid uint8 GDAL nodata value")
        return cls(page.asarray(), int(epsg), x - i*sx, y + j*sy, sx, sy, nodata, meta)

    def classify(self, poly):
        if self.epsg != 2039:
            poly = transform(poly, self.project.transform, interleaved=False)
        gsd = max(self.meta["native_gsd_m"], self.sx, self.sy)
        interior = poly.buffer(-max(1.5, 2*gsd, self.meta["registration_error_m"] + gsd*2**-.5))
        if interior.is_empty:
            return None, "no_eroded_interior"
        rows, cols, _ = self.pixels.shape
        if not box(self.west, self.north-rows*self.sy, self.west+cols*self.sx, self.north).covers(interior):
            return None, "partial_or_outside_crop"
        w, s, e, n = interior.bounds
        # Anchor to the TIFF grid. Upsampling must not multiply the effective independent samples.
        dx = ceil(gsd/self.sx - 1e-9)
        dy = ceil(gsd/self.sy - 1e-9)
        c0, r0 = max(0, floor((w-self.west)/self.sx)), max(0, floor((self.north-n)/self.sy))
        cc = np.arange(c0 + (-c0 % dx), min(cols, ceil((e-self.west)/self.sx)), dx)
        rr = np.arange(r0 + (-r0 % dy), min(rows, ceil((self.north-s)/self.sy)), dy)
        if len(cc) * len(rr) > 1_000_000:
            return None, "not_an_ordinary_roof_window"
        xx, yy = self.west + (cc+.5)*self.sx, self.north - (rr+.5)*self.sy
        iy, ix = np.where(contains_xy(interior, xx[None, :], yy[:, None]))
        if len(ix) < 25 or len(np.unique(ix)) < 3 or len(np.unique(iy)) < 3:
            return None, "insufficient_native_support"
        pix = self.pixels[rr[iy], cc[ix]]
        rgb = pix[:, :3]
        valid = np.ones(len(pix), dtype=bool)
        if pix.shape[1] == 4:
            valid &= pix[:, 3] == 255
        if self.nodata is not None:
            valid &= ~np.all(rgb == self.nodata, axis=1)
        if np.count_nonzero(valid) < 25 or np.mean(valid) < .85:
            return None, "insufficient_valid_support"
        # Unknown, shadow, vegetation and chromatic outliers stay in the denominator.
        r, g, b = rgb.astype(np.int16).T
        brightness = (.2126*r + .7152*g + .0722*b)
        chroma = np.max(rgb, axis=1) - np.min(rgb, axis=1)
        neutral = (chroma <= np.minimum(32, brightness*.19)) & (brightness < 248)
        red = ((r >= 90) & (r <= 245) & (r-g >= 20) & (g-b >= 8)
               & (g >= .43*r) & (b >= .23*r) & (g-b <= 1.7*(r-g)))
        votes = [valid & red, valid & neutral & (brightness >= 175),
                 valid & neutral & (brightness >= 82) & (brightness < 175)]
        best = int(np.argmax([m.sum() for m in votes]))
        supported = votes[best]
        # Reject concentration in one corner (plant, equipment, deep shadow) or mixed finishes.
        quadrants = (xx[ix] >= (w+e)/2).astype(int) + 2*(yy[iy] >= (n+s)/2)
        spread = sum(np.sum(quadrants == q) >= 4 and np.mean(supported[quadrants == q]) >= .60 for q in range(4))
        if np.mean(supported) < .75 or spread < 3:
            return None, "mixed_or_ambiguous_colour"
        return CLASSES[best], "classified"


def annotate_roofs(buildings, origin_itm, *, manifest_path=None):
    """Mutate only orthophoto_roof_color; returns pre-mesh counts and provenance.

    Pass original city dictionaries AFTER their final height/standing evidence joins.
    Above 11.5 m: neutral roof colours can be sampled, but never infer clay/pitch. Mapped shapes
    win even when unsupported by the renderer. Colour does not prove pitch or tile,
    solar equipment, materials or an as-built height.
    """
    photo = RoofPhoto.load(manifest_path) if manifest_path is not None else None
    counts, classes = Counter(), Counter()
    for b in buildings:
        b.pop("orthophoto_roof_color", None)  # A repeat run must not retain stale evidence.
        h = b.get("height_m")
        if b.get("roof_shape"):
            reason = "mapped_shape_precedence"
        elif isinstance(h, bool) or not isinstance(h, (int, float)) or not isfinite(h) or h <= 0:
            reason = "unknown_height"
        elif b.get("btype") not in RESIDENTIAL_OR_UNSPECIFIED:
            reason = "nonresidential_or_out_of_scope"
        elif photo is None:
            reason = "no_rights_cleared_roof_imagery"
        else:
            p = Polygon(b["ring"], b.get("holes"))
            if p.is_empty or not p.is_valid or p.area <= 0:
                reason = "invalid_original_footprint"
            else:
                color, reason = photo.classify(translate(p, origin_itm["E0"], origin_itm["N0"]))
                if color == "terracotta" and h > LOW_RISE_M:
                    reason = "warm_colour_on_multi_storey_not_used"
                elif color:
                    b["orthophoto_roof_color"] = color
                    classes[color] += 1
        counts[reason] += 1
    return {"method": "native-rgb-eroded-v1", "low_rise_max_m": LOW_RISE_M, "input_count": sum(counts.values()),
            "decisions_before_mesh": dict(sorted(counts.items())), "classified": sum(classes.values()),
            "colour_counts": {k: classes[k] for k in CLASSES},
            "interpretation": "Modeled height gate. At least 25 native-spaced interior pixels, 85% valid, 75% colour "
                              "agreement and support across at least three quadrants. Colour does not measure pitch or materials.",
            "photo": {k: photo.meta[k] for k in ("source", "attribution", "acquisition_date", "license",
                                                  "rights_reference", "sha256", "native_gsd_m",
                                                  "registration_error_m")} if photo else None,
            "source_review": json.loads(REVIEW.read_text(encoding="utf-8"))}
