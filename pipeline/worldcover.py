"""Windowed ESA WorldCover/Sentinel-2 ingestion for the modeled ITM region."""
import io
import re
import zlib

import numpy as np
import requests
import tifffile
from pyproj import Transformer
from scipy.ndimage import map_coordinates

MAP_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N30E033_Map.tif"
S2_URL = "https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/N32/ESA_WorldCover_10m_2021_v200_N32E034_S2RGBNIR.tif"
CREDIT = "ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. CC BY 4.0."


def byte_range(session, url, start, size, etag=None):
    headers = {"Range": f"bytes={start}-{start + size - 1}", "Accept-Encoding": "identity"}
    if etag:
        headers["If-Match"] = etag
    with session.get(url, headers=headers, stream=True, timeout=(15, 75)) as r:
        r.raise_for_status()
        if r.status_code != 206 or not re.fullmatch(rf"bytes {start}-{start+size-1}/\d+", r.headers.get("Content-Range", "")):
            raise ValueError(f"{url}: server did not return requested range {headers['Range']}")
        data = r.content
        if len(data) != size:
            raise ValueError(f"Truncated COG range at {start}")
        return data, r.headers["ETag"]


def sample_cog(session, url, lon, lat, bands):
    # Both products' full-resolution IFD and tile index fit in their first 64 KiB.
    header, etag = byte_range(session, url, 0, 65536)
    with tifffile.TiffFile(io.BytesIO(header)) as tif:
        p = tif.pages[0]
        if not (p.is_tiled and p.compression == 8 and p.samplesperpixel == bands
                and p.planarconfig == 1 and p.predictor == (2 if bands == 4 else 1)):
            raise ValueError(f"Unexpected ESA tile encoding: {url}")
        if bands == 4 and "Band 1: B04 (Red), Band 2: B03 (Green), Band 3: B02 (Blue), Band 4: B08" not in p.tags["GDAL_METADATA"].value:
            raise ValueError("Unrecognized Sentinel-2 band order")
        sx, sy, _ = p.tags["ModelPixelScaleTag"].value
        _, _, _, west, north, _ = p.tags["ModelTiepointTag"].value
        # Both exports are PixelIsArea; interpolation coordinates are pixel centers.
        col, row = (lon-west)/sx - 0.5, (north-lat)/sy - 0.5
        x0, x1 = int(np.floor(col.min())), int(np.ceil(col.max())) + 1
        y0, y1 = int(np.floor(row.min())), int(np.ceil(row.max())) + 1
        if min(x0, y0) < 0 or x1 > p.imagewidth or y1 > p.imagelength:
            raise ValueError("Requested ITM region crosses ESA tile coverage")
        tw, th = p.tilewidth, p.tilelength
        across = (p.imagewidth + tw-1)//tw
        dtype = p.dtype.newbyteorder(tif.byteorder)
        patch = np.zeros((y1-y0, x1-x0, bands), dtype=dtype)
        ntiles, nbytes = 0, len(header)
        for ty in range(y0//th, (y1-1)//th+1):
            for tx in range(x0//tw, (x1-1)//tw+1):
                idx = ty*across+tx
                blob, _ = byte_range(session, url, p.dataoffsets[idx], p.databytecounts[idx], etag)
                tile = np.frombuffer(zlib.decompress(blob), dtype=dtype).reshape(th, tw, bands)
                if p.predictor == 2:
                    tile = np.cumsum(tile, axis=1, dtype=dtype)
                l, t, r, b = max(x0, tx*tw), max(y0, ty*th), min(x1, (tx+1)*tw), min(y1, (ty+1)*th)
                patch[t-y0:b-y0, l-x0:r-x0] = tile[t-ty*th:b-ty*th, l-tx*tw:r-tx*tw]
                nbytes += len(blob)
                ntiles += 1
        coords = np.array([row-y0, col-x0])
        sampled = np.stack([map_coordinates(patch[:, :, k], coords, order=int(bands != 1), mode="nearest")
                            for k in range(bands)], axis=-1)
        return sampled, {"url": url, "etag": etag, "tile_count": ntiles, "range_bytes": nbytes, "attribution": CREDIT}


def fetch_worldcover(work, provenance):
    xs = np.arange(-3500, 2001, 10, dtype=np.int16)
    ns = np.arange(-2200, 2241, 10, dtype=np.int16)
    xx, nn = np.meshgrid(xs.astype(float), ns.astype(float))
    lon, lat = Transformer.from_crs(2039, 4326, always_xy=True).transform(xx+198193, nn+739794)
    with requests.Session() as session:
        labels, map_info = sample_cog(session, MAP_URL, lon, lat, 1)
        spectral, s2_info = sample_cog(session, S2_URL, lon, lat, 4)
    labels = labels[:, :, 0]
    ocean = np.median(spectral[(labels == 80) & (xx < -2800)], axis=0)
    forest = np.median(spectral[(labels == 10) & (xx > 350)], axis=0)
    if not (forest[3] > forest[1] > forest[0] > forest[2] and ocean[2] > ocean[1] > ocean[0] and ocean[3] < forest[3]):
        raise ValueError(f"Unexpected water/forest RGBNIR signatures: {ocean}, {forest}")
    print(f"[ESA] Median ocean/forest RGBNIR: {ocean.tolist()} / {forest.tolist()}")
    # ESA encodes surface reflectance x 10000. Use one exposure for all bands
    # and both mesh scales; don't independently stretch channels or tiles.
    rgb = np.clip((spectral[:, :, :3].astype(np.float32)/3400).clip(0, 1)**(1/2.2)*255, 0, 255).astype(np.uint8)
    np.savez_compressed(work / "worldcover-local.npz", xs=xs, ns=ns, classes=labels, rgb=rgb)
    provenance["sources"].update(worldcover=map_info, sentinel2=s2_info)
    print(f"[ESA] {labels.shape} grid; {map_info['tile_count']} map + {s2_info['tile_count']} RGBNIR tiles, "
          f"{map_info['range_bytes']+s2_info['range_bytes']:,} bytes")
