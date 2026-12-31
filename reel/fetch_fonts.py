"""Fetch the font makers' public files for local rendering, outside Git."""

import subprocess
import sys
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

from fontTools.ttLib import TTFont


def download(url, digest):
    data = subprocess.check_output(
        [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "--location",
            "--max-time",
            "45",
            "--proto",
            "=https",
            url,
        ]
    )
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Font source changed. Review the file and its licence before updating {url}")
    return data


def prepare_fonts(destination):
    dest = Path(destination)
    dest.mkdir(parents=True, exist_ok=True)
    # Noonnu's distribution of Yareu by Disset. The font outlines are unchanged.
    licence = download(
        "https://bydisset.com/licenses/yareu.txt",
        "d481e251512f943d5ddbc4e5b236b1950f707474f91c2b2a96bf7b6cf5ac2249",
    )
    (dest / "Yareu-OFL.txt").write_bytes(licence)
    for weight, digest in (
        ("B", "19ee2326fc4e6f98722c195fa41f6af3d0001edf84a2a19cb0a0e25aefdd5671"),
        ("R", "b886c04e66c627810acd98c60151830105a6ab31a677e949e6177888c5bef9d6"),
    ):
        url = "https://raw.githubusercontent.com/Project-Noonnu/2611101345/r/r/"
        data = download(url + quote(f"야르체{weight}.woff2"), digest)
        with TTFont(BytesIO(data), recalcTimestamp=False) as font:
            font.flavor = None
            font.save(dest / f"Yareu{weight}.ttf")

    # Preserve the publisher's original TTF byte for byte.
    archive = download(
        "https://fontdown.chosun.com/100/ChosunGu.zip",
        "ad1449ce785fe1b476f7693ff2f41b98e63aed74e754febbc219612d4e0a8872",
    )
    with ZipFile(BytesIO(archive)) as bundle:
        (dest / "ChosunGu.ttf").write_bytes(bundle.read("ChosunGu.TTF"))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python fetch_fonts.py <output-directory>")
    prepare_fonts(sys.argv[1])
