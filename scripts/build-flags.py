"""Rebuild the game's local SVG flag files from the pinned flag-icons release."""

import base64
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
from urllib.request import urlopen
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[1]
ATLAS = ROOT / "public" / "data" / "atlas.json"
DESTINATION = ROOT / "public" / "flags"
RELEASE = "7.6.0"
ARCHIVE_URL = f"https://registry.npmjs.org/flag-icons/-/flag-icons-{RELEASE}.tgz"
ARCHIVE_SHA512 = (
    "hir/PsXwr0EESyizKrXJzmkzpLIMf+1vlNKLqAfvdh+bsU94a7LYWTiubkHKqptGoCPzOUGcm6c4PfC9/BaGSQ=="
)
SVG_NAMESPACE = "http://www.w3.org/2000/svg"


def collect_files(codes):
    with urlopen(ARCHIVE_URL, timeout=30) as response:
        archive_bytes = response.read()
    checksum = base64.b64encode(hashlib.sha512(archive_bytes).digest()).decode("ascii")
    if checksum != ARCHIVE_SHA512:
        raise ValueError("The flag-icons archive does not match its pinned checksum.")

    with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode="r:gz") as archive:
        files = {"LICENSE.txt": archive.extractfile("package/LICENSE").read()}
        for code in sorted(codes):
            filename = f"{code.lower()}.svg"
            flag = archive.extractfile(f"package/flags/4x3/{filename}").read()
            if ElementTree.fromstring(flag).tag != f"{{{SVG_NAMESPACE}}}svg":
                raise ValueError(f"Unexpected SVG root in {filename}.")
            files[filename] = flag
    return files


def build_flags(codes):
    if len(codes) != 195 or len(set(codes)) != 195:
        raise ValueError("Expected 195 unique country codes in the atlas.")
    if any(not re.fullmatch(r"[A-Z]{2}", code) for code in codes):
        raise ValueError("The atlas must use two-letter uppercase country codes.")

    files = collect_files(codes)
    DESTINATION.mkdir(parents=True, exist_ok=True)
    for filename, contents in files.items():
        (DESTINATION / filename).write_bytes(contents)
    print(f"Wrote {len(codes)} flag SVGs and their license to {DESTINATION}.")


def main():
    countries = json.loads(ATLAS.read_text(encoding="utf-8"))["countries"]
    build_flags([country["id"] for country in countries])


if __name__ == "__main__":
    main()
