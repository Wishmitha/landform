"""Audit by default. Explicit --upload publishes the audited v1 snapshot to R2."""

import argparse
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public/bathymetry/v1"
BUCKET = "landform-bathymetry"
CACHE = ROOT / ".bathymetry-cache"
EXPECTED = "829b01db777ddfffb104b06e2fb2bcad89f1f208d98a985f0598ed0d3afc7f6e"


def inventory():
    manifest = json.loads((DATA / "manifest.json").read_bytes())
    size = manifest["size"]
    if manifest["version"] != 1 or size != 360:
        raise ValueError("Unexpected bathymetry format")
    expected = {"manifest.json": None, "features.json": None}
    for grid in manifest["grids"]:
        key = grid["key"]
        if not re.fullmatch("[a-z0-9]+", key):
            raise ValueError(key)
        for level, bits in enumerate(grid["levels"]):
            mask = base64.b64decode(bits, validate=True)
            w, h = grid["w"] >> level, grid["h"] >> level
            cols = (w + size - 1) // size
            for bit in range(cols * ((h + size - 1) // size)):
                if not mask[bit // 8] & (128 >> (bit % 8)):
                    continue
                y, x = divmod(bit, cols)
                cells = min(size, w - x * size) * min(size, h - y * size)
                expected[f"{key}/{1<<level}/{x}-{y}.gz"] = cells * (
                    3 if grid["type"] == "marine" else 2
                )
    if DATA.is_symlink() or DATA.parent.is_symlink():
        raise ValueError("Unexpected data symlink")
    for f in DATA.rglob("*"):
        if f.is_symlink() or (
            f.is_file() and f.relative_to(DATA).as_posix() not in expected
        ):
            raise ValueError(f"Unexpected entry {f}")
    hashes = {}
    total = 0
    digest = hashlib.sha256()
    for key, length in sorted(expected.items()):
        data = (DATA / key).read_bytes()
        if length and len(gzip.decompress(data)) != length:
            raise ValueError(f"Invalid block {key}")
        hashes[key] = hashlib.md5(data, usedforsecurity=False).hexdigest()
        digest.update(f"{key} {hashlib.sha256(data).hexdigest()}\n".encode())
        total += len(data)
    print(
        len(hashes),
        "objects,",
        total,
        "bytes, inventory SHA-256",
        digest.hexdigest(),
        flush=True,
    )
    if digest.hexdigest() != EXPECTED:
        raise ValueError(
            "Unreviewed dataset. Check sources and use a new version prefix."
        )
    return hashes


def publish(hashes, upload):
    binary = shutil.which("rclone") or str(CACHE / "tools/rclone")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AWS_", "RCLONE_"))}
    if os.getenv("R2_ENDPOINT"):
        cfg = dict(
            endpoint=os.environ["R2_ENDPOINT"],
            access=os.environ["R2_ACCESS_KEY_ID"],
            secret=os.environ["R2_SECRET_ACCESS_KEY"],
        )
    else:
        path = Path.home() / ".config/landform/r2-upload.json"
        if path.stat().st_mode & 0o077:
            raise PermissionError("Upload credentials must be private")
        cfg = json.loads(path.read_bytes())
    if not re.fullmatch(
        r"https://[a-f0-9]{32}\.r2\.cloudflarestorage\.com", cfg["endpoint"]
    ):
        raise ValueError("Expected the account R2 S3 endpoint")
    env.update(
        RCLONE_CONFIG_LF_TYPE="s3",
        RCLONE_CONFIG_LF_PROVIDER="Cloudflare",
        RCLONE_CONFIG_LF_ENDPOINT=cfg["endpoint"],
        RCLONE_CONFIG_LF_ACCESS_KEY_ID=cfg["access"],
        RCLONE_CONFIG_LF_SECRET_ACCESS_KEY=cfg["secret"],
        RCLONE_CONFIG_LF_REGION="auto",
    )
    remote = f"lf:{BUCKET}/v1"

    def run(*args, capture=False):
        return subprocess.run(
            [
                binary,
                "--config",
                os.devnull,
                "--s3-no-check-bucket",
                "--transfers",
                "6",
                "--checkers",
                "8",
                "--retries",
                "4",
                "--low-level-retries",
                "6",
                "--fast-list",
                *args,
            ],
            env=env,
            check=True,
            stdout=subprocess.PIPE if capture else None,
        ).stdout

    def compare():
        listing = json.loads(
            run(
                "lsjson",
                remote,
                "-R",
                "--files-only",
                "--no-modtime",
                "--no-mimetype",
                "--hash",
                "--hash-type",
                "MD5",
                capture=True,
            )
        )
        for item in listing:
            key = item["Path"]
            if key not in hashes or item.get("Hashes", {}).get("md5") != hashes[key]:
                raise ValueError(f"Unexpected or changed remote object {key}")
        return set(hashes) - {i["Path"] for i in listing}

    missing = compare()
    print("Missing objects", len(missing), flush=True)
    if not upload or not missing:
        return
    if "manifest.json" not in missing:
        raise ValueError("Published version incomplete. Review before repair.")
    with tempfile.TemporaryDirectory() as tmp:
        files = Path(tmp) / "keys"
        for suffix, mime in [
            (".gz", "application/octet-stream"),
            ("features.json", "application/json"),
            ("manifest.json", "application/json"),
        ]:
            keys = sorted(k for k in missing if k.endswith(suffix))
            if not keys:
                continue
            if suffix == "manifest.json" and compare() != {"manifest.json"}:
                raise ValueError("Payload verification failed")
            files.write_text("\n".join(keys) + "\n")
            run(
                "copy",
                str(DATA),
                remote,
                "--files-from-raw",
                str(files),
                "--checksum",
                "--immutable",
                "--header-upload",
                "Content-Type: " + mime,
                "--header-upload",
                "Cache-Control: public, max-age=31536000, immutable",
                "--stats",
                "30s",
                "--stats-log-level",
                "NOTICE",
            )
    if compare():
        raise ValueError("Incomplete upload")
    print("Verified all R2 object checksums")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate local data without credentials or network (default)",
    )
    mode.add_argument(
        "--check",
        action="store_true",
        help="Compare remote MD5 inventory without writing",
    )
    mode.add_argument(
        "--upload",
        action="store_true",
        help="Resume missing objects and publish manifest last",
    )
    args = parser.parse_args()
    hashes = inventory()
    if args.check or args.upload:
        publish(hashes, args.upload)
