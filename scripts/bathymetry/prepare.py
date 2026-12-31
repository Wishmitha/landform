"""Write a geographic, nearest-cell numeric pyramid. Run fetch.py first."""

import argparse
import base64
import gzip
import json
from pathlib import Path
import numpy as np
import rasterio
from scipy import ndimage
from shapely.geometry import shape

parser = argparse.ArgumentParser()
parser.add_argument("cache", nargs="?", type=Path, default=Path(".bathymetry-cache"))
parser.add_argument("--out", type=Path, default=Path("public/bathymetry/v1"))
parser.add_argument("--stride", type=int, choices=[1, 2, 4], default=1)
parser.add_argument(
    "--only", nargs="+", help="Build individual raw stems for staged preparation"
)
args = parser.parse_args()
root, out = args.cache, args.out
out.mkdir(parents=True, exist_ok=True)
size = 360
lakes = json.loads(Path(__file__).with_name("lakes.json").read_text())


def marine_mask(src, tid):
    # Connected negative cells at 2 arc minutes exclude inland depressions.
    # Retain an edge margin, still requiring a wet TID and the atlas ocean mask.
    assert src.shape == tid.shape == (43200, 86400)
    assert src.transform.almost_equals(tid.transform)
    assert np.allclose(src.bounds, [-180, -90, 180, 90])
    wet = np.empty((5400, 10800), dtype=bool)
    for y in range(0, 43200, 400):
        win = ((y, y + 400), (0, 86400))
        # A single centre sample can miss narrow connections such as the Bosporus.
        codes = tid.read(1, window=win)
        water = (src.read(1, window=win) < 0) & (codes > 0) & (codes < 127)
        wet[y // 8 : y // 8 + 50] = water.reshape(50, 8, 10800, 8).any(axis=(1, 3))
    labels, _ = ndimage.label(wet, structure=np.ones((3, 3)))
    main = np.bincount(labels.ravel())[1:].argmax() + 1
    return ndimage.binary_dilation(labels == main, iterations=2)


def pyramid(key, src, step, tid=None, mask=None):
    # Intermediate memory maps allow bounded row reads even for the global file.
    sea = tid is not None
    scale = 1 if sea else 10
    w, h = src.width // step, src.height // step
    array = np.memmap(root / (key + ".raw"), mode="w+", dtype="<i2", shape=(h, w))
    if sea:
        types = np.memmap(root / "tid.raw", mode="w+", dtype="u1", shape=(h, w))
    for y in range(0, h, 180):
        stop = min(h, y + 180)
        win = ((y * step, stop * step), (0, w * step))

        def read(grid):
            return grid.read(1, window=win)[step // 2 :: step, step // 2 :: step]

        z = read(src)
        if sea:
            ids = read(tid)
            inside = mask[(np.arange(y, stop) * step + step // 2) // 8][
                :, (np.arange(w) * step + step // 2) // 8
            ]
            good = inside & (ids > 0) & (ids < 127) & (z < 0) & (z >= -12000)
            types[y:stop] = np.where(good, ids, 0)
        else:
            # NOAA LLD elevations are negative, GLOBathy depths positive.
            if key.isnumeric():
                z = -z
            good = np.isfinite(z) & (z < 0) & (z >= -3000)
        array[y:stop] = np.where(good, np.minimum(-1, np.rint(z * scale)), -32768)
    levels = []
    factor = 1
    while True:
        rows, cols = h // factor, w // factor
        dst = out / key / str(factor)
        dst.mkdir(parents=True, exist_ok=True)
        present = []
        for j in range(0, rows, size):
            ys = slice(j * factor + factor // 2, min(j + size, rows) * factor, factor)
            for i in range(0, cols, size):
                xs = slice(
                    i * factor + factor // 2, min(i + size, cols) * factor, factor
                )
                tile = array[ys, xs]
                valid = bool(np.any(tile != -32768))
                present.append(valid)
                if not valid:
                    continue
                data = tile.astype("<i2", copy=False).tobytes()
                if sea:
                    data += types[ys, xs].tobytes()
                (dst / f"{i//size}-{j//size}.gz").write_bytes(
                    gzip.compress(data, compresslevel=1, mtime=0)
                )
        levels.append(base64.b64encode(np.packbits(present)).decode())
        print(key, factor, sum(present), "tiles", flush=True)
        if max(rows, cols) <= size * 2:
            break
        factor *= 2
    return dict(
        key=key,
        west=src.bounds.left,
        north=src.bounds.top,
        dx=src.res[0] * step,
        dy=src.res[1] * step,
        w=w,
        h=h,
        levels=levels,
        scale=scale,
    )


def gazetteer(src, tid, mask):
    records = {}
    for layer in range(3):
        fc = json.loads((root / f"{layer}.json").read_text())
        if fc.get("exceededTransferLimit") or fc.get("properties", {}).get(
            "exceededTransferLimit"
        ):
            raise ValueError("Catalogue requires pagination")
        for f in fc["features"]:
            p = f["properties"]
            if p["TYPE"] not in ("Trench", "Deep"):
                continue
            uid = str(p["FEATURE_ID"])
            record = records.setdefault(
                uid,
                dict(
                    id="scufn-" + uid,
                    name=p["NAME"] + " " + p["TYPE"],
                    kind=p["TYPE"].lower(),
                    geometries=[],
                ),
            )
            record["geometries"].append(f["geometry"])
            record.setdefault("attributes", []).append(p)
    for row in records.values():
        # Prefer a published point. Otherwise use a point on the longest line
        # or inside the largest polygon, never the deepest cell in a bounding box.
        g = shape(row["geometries"][0])
        if g.geom_type.startswith("Multi"):
            g = max(g.geoms, key=lambda p: p.length)
        point = (
            g.interpolate(0.5, normalized=True)
            if g.geom_type == "LineString"
            else g.representative_point()
        )
        if not g.distance(point) < 1e-6:
            raise ValueError(row["id"])
        x, y = point.x, point.y
        row.update(x=x, y=y, geometry=g.geom_type)
        j, i = src.index(x, y)
        if 0 <= j < src.height and 0 <= i < src.width and mask[j // 8, i // 8]:
            win = ((j, j + 1), (i, i + 1))
            value = int(src.read(1, window=win)[0, 0])
            code = int(tid.read(1, window=win)[0, 0])
            if -12000 <= value < 0 and 0 < code < 127:
                row.update(depth=-value, tid=code)
    (out / "features.json").write_text(
        json.dumps(list(records.values()), separators=(",", ":"))
    )


def build(key, info):
    if args.only and key not in args.only:
        return
    if key == "ocean":
        with rasterio.open(root / "GEBCO_2026.nc") as src, rasterio.open(
            root / "GEBCO_2026_TID.nc"
        ) as tid:
            mask = marine_mask(src, tid)
            gazetteer(src, tid, mask)
            result = pyramid(key, src, args.stride, tid, mask)
            result.update(
                source="GEBCO 2026", datum="Nominal mean sea level", type="marine"
            )
    else:
        survey = "grid" in info
        with rasterio.open(root / (key + (".grd" if survey else ".tif"))) as src:
            if survey:
                assert "SUB" in src.tags()["NC_GLOBAL#history"]
            else:
                assert src.crs.to_epsg() == 4326 and src.nodata == -9999
            result = pyramid(key, src, 1 if survey else 3)
            result.update(
                info,
                source="NOAA NCEI" if survey else "GLOBathy v1",
                type="survey" if survey else "model",
                datum="Lake low-water datum" if survey else "Modelled lake surface",
            )
    (root / (key + ".meta")).write_text(json.dumps(result))


keys = []
for lake in lakes:
    key = lake.get("grid", str(lake["hydro"]))
    keys.append(key)
    build(key, lake)
build("ocean", {})
grids = [
    json.loads((root / (k + ".meta")).read_text())
    for k in ["ocean", *keys]
    if (out / k).is_dir() and (root / (k + ".meta")).exists()
]
(out / "manifest.json").write_text(
    json.dumps(
        dict(
            version=1,
            size=size,
            grids=grids,
            gazetteer="IHO-IOC GEBCO SCUFN",
            mask="OpenFreeMap water",
        ),
        separators=(",", ":"),
    )
)
