"""Use the same lossless meshopt buffers for CPU audits and the Drei viewer."""
from io import BytesIO
from pathlib import Path
import subprocess

import trimesh


def _codec(data, mode):
    return subprocess.run(["node", str(Path(__file__).with_name("city_glb_codec.cjs")), mode],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def export_city(scene, path):
    path.write_bytes(_codec(scene.export(file_type="glb"), "encode"))


def load_city(path):
    data = path.read_bytes()
    header = data[20:20+int.from_bytes(data[12:16], "little")]
    if b'"EXT_meshopt_compression"' in header:
        data = _codec(data, "decode")
    return trimesh.load_scene(BytesIO(data), file_type="glb", process=False)
