"""Replay the two registrations on the shipped, existing terrain (no renderer or network)."""
import json
import math
import unittest
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image
from pyproj import Transformer

from crest_skyline import Skyline

ROOT = Path(__file__).resolve().parent.parent
REGISTRATION = json.loads((ROOT / "pipeline" / "photo-registration.json").read_text(encoding="utf-8"))
ITM = Transformer.from_crs(4326, 2039, always_xy=True)


def pixel_angles(study, pixel):
    w, h = study["pixel_basis"]
    # Square pixels and no crop: the source width determines both projection axes.
    fx = w * study["lens"]["focalMm"] / study["lens"]["sensorWidthMm"]
    dx, dy = (pixel[0] - w / 2) / fx, (h / 2 - pixel[1]) / fx
    yaw, pitch = (math.radians(study["pose"][key]) for key in ("heading", "pitch"))
    forward = math.cos(pitch) - dy * math.sin(pitch)
    az = math.degrees(yaw + math.atan2(dx, forward))
    elevation = math.degrees(math.atan2(math.sin(pitch) + dy * math.cos(pitch), math.hypot(forward, dx)))
    return az, elevation


class ReferencePhotoTests(unittest.TestCase):
    def test_file_framing_station_and_independent_control(self):
        for key, file in (("east", "choresh-2.webp"), ("west", "nahal-galim.webp")):
            study = REGISTRATION[key]
            with Image.open(ROOT / "public" / "photo-references" / file) as photo:
                self.assertEqual(photo.size, (768, 576))
                self.assertEqual(photo.format, "WEBP")
            s = study["station"]
            x, n = ITM.transform(s["lon"], s["lat"])
            self.assertLess(math.dist((x-198193, n-739794), (s["east"], s["north"])), .02)
            self.assertEqual(study["pose"]["roll"], 0)
            self.assertTrue(set(map(tuple, study["fit"]["pixels"])).isdisjoint(map(tuple, study["check_rim_pixels"])))
        east = REGISTRATION["east"]
        ctrl, st = east["fit"], east["station"]
        e, n = ITM.transform(ctrl["lon"], ctrl["lat"])
        de, dn = e-198193-st["east"], n-739794-st["north"]
        az, elevation = pixel_angles(east, ctrl["pixels"][0])
        self.assertAlmostEqual(az, math.degrees(math.atan2(de, dn)), delta=.025)
        self.assertAlmostEqual(elevation, math.degrees(math.atan2(ctrl["asl"]-east["pose"]["eyeASL"], math.hypot(de,dn))), delta=.025)

    def test_held_out_rim_residuals(self):
        surfaces = []
        for name in ("terrain-site-existing", "terrain-regional", "terrain-carmel-crest"):
            mesh = trimesh.load(ROOT / "public" / "data" / f"{name}.glb", force="mesh", process=False)
            # The west trace is the dry-land/sea rim, not the distant plane or illustrative submerged shelf.
            mesh.update_faces(mesh.triangles[:, :, 1].min(axis=1) >= .045)
            surfaces.append(Skyline(mesh))
        for key, (mean, peak) in {"east": (.447, .593), "west": (.148, .232)}.items():
            study = REGISTRATION[key]
            eye = (study["station"]["east"], study["pose"]["eyeASL"], -study["station"]["north"])
            errors = []
            for px in study["check_rim_pixels"]:
                az, elevation = pixel_angles(study, px)
                highest = max(surface.hit(eye, az)[0] for surface in surfaces)
                errors.append(abs(elevation-highest))
            self.assertEqual(len(errors), 10)
            self.assertAlmostEqual(np.mean(errors), mean, delta=.003)
            self.assertAlmostEqual(max(errors), peak, delta=.003)
