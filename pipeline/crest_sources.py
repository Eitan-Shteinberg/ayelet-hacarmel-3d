"""Read just the intersecting full-resolution GLO-30 / Sentinel-2 blocks across 35°E."""
import io
import re
import zlib

import numpy as np
import requests
import tifffile
from pyproj import Transformer
from scipy.ndimage import map_coordinates
from worldcover import S2_URL


ORIGIN = (198193., 739794.)
TO_WGS84 = Transformer.from_crs(2039, 4326, always_xy=True)
MAX_BYTES_PER_OBJECT = 24 * 1024**2


def range_get(session, url, start, size, etag=None):
    if not (start >= 0 and 0 < size <= 5 * 1024**2):
        raise ValueError("Unbounded source range")
    headers = {"Range": f"bytes={start}-{start+size-1}", "Accept-Encoding": "identity"}
    if etag:
        headers["If-Match"] = etag
    with session.get(url, headers=headers, stream=True, timeout=(15, 75)) as r:
        r.raise_for_status()
        match = re.fullmatch(rf"bytes {start}-{start+size-1}/(\d+)", r.headers.get("Content-Range", ""))
        tag = r.headers.get("ETag")
        # Reject an ignored range *before* reading the body.
        if (r.status_code != 206 or not match or int(match[1]) <= start+size-1
                or not tag or etag and etag != tag or r.headers.get("Content-Encoding", "identity") != "identity"):
            raise ValueError(f"{url}: inconsistent HTTP range or object version")
        data = r.raw.read(size+1)
        if len(data) != size:
            raise ValueError(f"{url}: incorrect range body length")
        return data, tag, int(match[1])


def dsm_url(degree):
    name = f"Copernicus_DSM_COG_10_N32_00_E{degree:03}_00_DEM"
    return f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"


def _decode(blob, page, image):
    h, w = page.tilelength, page.tilewidth
    raw = zlib.decompress(blob)
    if image:
        deltas = np.frombuffer(raw, '<u2').reshape(h, w, 4)
        return np.cumsum(deltas, axis=1, dtype=np.uint16)
    # TIFF floating-point predictor: undo horizontal byte deltas, then unshuffle MSB-first.
    planes = np.cumsum(np.frombuffer(raw, np.uint8).reshape(h, w*4), axis=1, dtype=np.uint8)
    return planes.reshape(h, 4, w).transpose(0, 2, 1).copy().view(">f4")


def read_mosaic(session, xs, ns, image=False):
    xx, nn = np.meshgrid(xs, ns)
    lon, lat = TO_WGS84.transform(xx + ORIGIN[0], nn + ORIGIN[1])
    samples, bands = (12000, 4) if image else (3600, 1)
    # Both rasters start at (degree, 33); DSM tiepoints ARE samples. S2 tiepoints
    # mark cell corners. Assemble a single halo across the meridian, then interpolate.
    offset = .5 if image else 0
    col, row = (lon-34)*samples-offset, (33-lat)*samples-offset
    l, r = int(np.floor(col.min())), int(np.ceil(col.max()))+1
    t, b = int(np.floor(row.min())), int(np.ceil(row.max()))+1
    if l < 0 or r > 2*samples or t < 0 or b > samples or (r-l)*(b-t) > 1_000_000:
        raise ValueError("Sampling exceeds the bounded N32 E034/E035 source window")
    patch = np.full((b-t, r-l, bands), np.nan, np.float32)
    records = []
    for degree in (34, 35):
        first = (degree-34)*samples
        x0, x1 = max(l-first, 0), min(r-first, samples)
        if x1 <= x0:
            continue
        url = S2_URL.replace("E034", f"E{degree:03}") if image else dsm_url(degree)
        header, etag, total = range_get(session, url, 0, 65536)
        info = dict(url=url, etag=etag, object_bytes=total, range_bytes=len(header), tile_count=0)
        with tifffile.TiffFile(io.BytesIO(header)) as tif:
            p = tif.pages[0]
            tags = p.geotiff_tags
            if not (tif.byteorder == '<' and p.is_tiled and p.tilewidth == p.tilelength == 1024
                    and p.imagewidth == p.imagelength == samples and p.samplesperpixel == bands
                    and p.compression == 8 and p.predictor == (2 if image else 3)
                    and p.dtype == (np.uint16 if image else np.float32)
                    and tags["GeographicTypeGeoKey"] == 4326 and tags["GTRasterTypeGeoKey"] == (1 if image else 2)
                    and np.allclose(tags["ModelPixelScale"][:2], 1/samples, rtol=0, atol=1e-14)
                    and tags["ModelTiepoint"] == [0, 0, 0, degree, 33, 0]):
                raise ValueError(f"Unexpected full-resolution geotransform or encoding: {url}")
            if image and (p.planarconfig != 1 or "Band 1: B04 (Red), Band 2: B03 (Green), Band 3: B02 (Blue)"
                          not in p.tags["GDAL_METADATA"].value):
                raise ValueError("Unexpected RGBNIR band order")
            w = p.tilewidth
            across = (samples+w-1)//w
            for j in range(t//w, (b-1)//w+1):
                for i in range(x0//w, (x1-1)//w+1):
                    k = j*across+i
                    off, size = p.dataoffsets[k], p.databytecounts[k]
                    if info["range_bytes"]+size > MAX_BYTES_PER_OBJECT or off+size > total:
                        raise ValueError("Source tile exceeds request budget or recorded object length")
                    blob, _, length = range_get(session, url, off, size, etag)
                    if length != total:
                        raise ValueError("Inconsistent COG object length")
                    tile = _decode(blob, p, image)
                    x, y = max(x0, i*w), max(t, j*w)
                    xe, ye = min(x1, (i+1)*w), min(b, (j+1)*w)
                    patch[y-t:ye-t, first+x-l:first+xe-l] = tile[y-j*w:ye-j*w, x-i*w:xe-i*w]
                    info["range_bytes"] += size
                    info["tile_count"] += 1
        records.append(info)
    if not np.isfinite(patch).all() or np.any(patch <= 0):
        raise ValueError("Missing or invalid inland source pixels; refusing edge-clamped terrain")
    coords = np.array([row-t, col-l])
    result = np.stack([map_coordinates(patch[:, :, k], coords, order=1, mode="constant", cval=np.nan)
                       for k in range(bands)], axis=-1)
    if not np.isfinite(result).all():
        raise ValueError("Source mosaic does not contain every bilinear neighbor")
    return result, records


def fetch_grids(xs, ns, color_x, color_n):
    with requests.Session() as session:
        heights, dsm = read_mosaic(session, xs, ns)
        spectral, s2 = read_mosaic(session, color_x, color_n, image=True)
    rgb = np.rint(np.clip(spectral[:, :, :3]/3400, 0, 1)**(1/2.2)*255).astype(np.uint8)
    return heights[:, :, 0], rgb, {"dsm": dsm, "sentinel2": s2}
