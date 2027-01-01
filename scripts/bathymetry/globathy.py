"""Extract only selected HydroLAKES IDs from GLOBathy v1 via HTTP ranges."""

import pathlib, subprocess, struct, sys, zlib

url = "https://ndownloader.figshare.com/files/28919850"
root = pathlib.Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)


def fetch(path, span, limit):
    if not path.exists():
        tmp = path.with_suffix(".part")
        if span.endswith("-") or span.startswith("-"):
            subprocess.run(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "--max-filesize",
                    str(limit),
                    "--range",
                    span,
                    url,
                    "-o",
                    str(tmp),
                ],
                check=True,
            )
        else:
            start, end = map(int, span.split("-"))
            with tmp.open("ab") as out:
                while start + out.tell() <= end:
                    a = start + out.tell()
                    b = min(a + 100_000_000 - 1, end)
                    chunk = subprocess.check_output(
                        [
                            "curl",
                            "-fsSL",
                            "--max-filesize",
                            str(b - a + 1),
                            "--range",
                            f"{a}-{b}",
                            url,
                        ]
                    )
                    if len(chunk) != b - a + 1:
                        raise ValueError("Bad GLOBathy range")
                    out.write(chunk)
        tmp.replace(path)


# This fixed release is ZIP64. Read its directory once, never the whole archive.
fetch(root / "tail", "-65536", 65536)
tail = (root / "tail").read_bytes()
size, offset = struct.unpack_from("<QQ", tail, tail.rindex(b"PK\x06\x06") + 40)
fetch(root / "directory", f"{offset}-", size + 1024)
directory = (root / "directory").read_bytes()
for arg in sys.argv[2:]:
    target = root / f"{int(arg)}.tif"
    if target.exists():
        continue
    match = directory.index(f"/{int(arg)}_bathymetry.tif".encode())
    pos = directory.rindex(b"PK\x01\x02", 0, match)
    crc, packed, length, n, extra = struct.unpack_from("<IIIHH", directory, pos + 16)
    (start,) = struct.unpack_from("<I", directory, pos + 42)
    if start == 0xFFFFFFFF:
        fields = directory[pos + 46 + n : pos + 46 + n + extra]
        (start,) = struct.unpack_from(
            "<Q", fields, fields.index(b"\x01\x00\x08\x00") + 4
        )
    archive = root / f"{arg}.deflate"
    print("Fetching", arg, packed, flush=True)
    fetch(archive, f"{start}-{start+packed+1023}", packed + 1024)
    with archive.open("rb") as src, target.with_suffix(".tmp").open("wb") as out:
        header = src.read(30)
        if not header.startswith(b"PK\x03\x04"):
            raise ValueError("Expected a ZIP local header")
        a, b = struct.unpack_from("<HH", header, 26)
        src.read(a + b)
        decoder = zlib.decompressobj(-15)
        checksum = 0
        while chunk := src.read(1048576):
            data = decoder.decompress(chunk)
            checksum = zlib.crc32(data, checksum)
            out.write(data)
        if not decoder.eof or out.tell() != length or checksum != crc:
            raise ValueError("Incomplete GLOBathy raster " + arg)
    target.with_suffix(".tmp").replace(target)
