"""Rebuild the two optional photographic references from licensed original JPEGs. No fetch."""
import argparse
import hashlib
import io
from pathlib import Path

from PIL import Image, ImageCms

OUT = Path(__file__).resolve().parent.parent / "public" / "photo-references"
SOURCES = {
    "choresh-2": ((2048, 1536), "35bdc0ffbc75b8a65a246df784ab48f78982a7d4d69d2f716ad2241a29a8c4c4"),
    "nahal-galim": ((2592, 1944), "85469957ad672500deb4bf1347c787d75224d82390bffc493f007f6e4432f60e"),
}


def resize(name, original):
    size, digest = SOURCES[name]
    data = original.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"{name}: original does not match the attributed Commons revision")
    with Image.open(io.BytesIO(data)) as image:
        if image.size != size or image.getexif().get(274, 1) != 1:
            raise ValueError(f"{name}: unexpected framing or EXIF orientation")
        icc = image.info.get("icc_profile")
        rgb = (ImageCms.profileToProfile(image, ImageCms.ImageCmsProfile(io.BytesIO(icc)),
                                         ImageCms.createProfile("sRGB"), outputMode="RGB")
               if icc else image.convert("RGB"))
        rgb.resize((768, 576), Image.Resampling.LANCZOS).save(OUT / f"{name}.webp", quality=38, method=4)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("east_jpeg", type=Path)
    parser.add_argument("west_jpeg", type=Path)
    args = parser.parse_args()
    resize("choresh-2", args.east_jpeg)
    resize("nahal-galim", args.west_jpeg)
