"""Build spatial shards. Row = kind, longitude, latitude, name, source ID, measurement, optional metadata."""

from pathlib import Path
from collections import defaultdict, Counter
from math import cos, radians, floor, hypot
import gzip, json
from shapely.geometry import shape

base = Path(".boundary-cache/features")
out = Path("public/features")
out.mkdir(exist_ok=True)


def read(name):
    return json.loads((base / name).read_text())


tiers = defaultdict(list)
drops = defaultdict(set)
for row in read("falls.json")["results"]["bindings"]:
    b = {k: v["value"] for k, v in row.items()}
    if b["location"].startswith("Point("):
        x, y = map(float, b["location"][6:-1].split())
        drops[b["id"]].add((x, y, float(b["drop"]), b["item"].split("/")[-1]))

for row in read("osm.json"):
    if row[0] == "place" and not row[5]:
        continue
    tiers[6 if row[0] == "fall" or row[5] >= 10000 else 10].append(row)
for f in read("places.geojson")["features"]:
    p = f["properties"]
    if p["POP_MAX"] > 0:
        tiers[2].append(
            [
                "metro",
                *f["geometry"]["coordinates"][:2],
                p["NAME_EN"] or p["NAME"],
                "e" + str(p["NE_ID"]),
                p["POP_MAX"],
                p["ADM0CAP"],
            ]
        )
for f in read("physical.geojson")["features"]:
    p = f["properties"]
    if p["FEATURECLA"] in ("Range/mtn", "Desert"):
        geom = shape(f["geometry"])
        pt = max(
            getattr(geom, "geoms", [geom]), key=lambda g: g.area
        ).representative_point()
        tiers[2].append(
            [
                "range" if p["FEATURECLA"] == "Range/mtn" else "desert",
                round(pt.x, 5),
                round(pt.y, 5),
                p["NAME_EN"] or p["NAME"],
                "r" + str(p["NE_ID"]),
                None,
                p["MIN_LABEL"],
            ]
        )

highest = {}
for line in (base / "filtered.tsv").open():
    a = line.split("\t")
    code = a[7]
    kind = {
        "FLLS": "fall",
        "MT": "peak",
        "PK": "peak",
        "PASS": "pass",
        "VLC": "volcano",
        "PPLC": "capital",
    }.get(code)
    if not kind:
        if a[6] != "P":
            continue
        kind = "place"
    x, y = float(a[5]), float(a[4])
    value = int(a[14]) or None if a[6] == "P" else int(a[15]) if a[15] else None
    row = [kind, x, y, a[1], "g" + a[0], value]
    if kind == "fall":
        row[5] = None
        if len(drops[a[0]]) == 1:
            lon, lat, h, q = next(iter(drops[a[0]]))
            if hypot((x - lon) * cos(radians(y)), y - lat) < 0.009 and h > 0:
                row[5] = h
                row.append(q)
        tiers[6].append(row)
    elif a[6] == "P":
        tiers[
            2 if kind == "capital" or value >= 100000 else 6 if value >= 10000 else 10
        ].append(row)
    elif kind in ("peak", "volcano") and value is not None:
        cell = (floor(x / 2), floor(y / 2))
        if cell not in highest or highest[cell][5] < value:
            row = highest.get(cell)
            highest[cell] = [kind, x, y, a[1], "g" + a[0], value]
        if row:
            tiers[8].append(row)
    else:
        tiers[10].append(row)
tiers[4].extend(highest.values())

manifest = []


def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


def split(rows, z):
    xs = [r[1] for r in rows]
    ys = [r[2] for r in rows]
    w, s, e, n = min(xs), min(ys), max(xs), max(ys)
    if z >= 6 and len(rows) > 5000:
        axis = 1 if e - w > n - s else 2
        rows.sort(key=lambda r: r[axis])
        mid = len(rows) // 2
        split(rows[:mid], z)
        split(rows[mid:], z)
    else:
        (out / f"{len(manifest)}.gz").write_bytes(
            gzip.compress(dump(rows), compresslevel=6, mtime=0)
        )
        manifest.append([z, w, s, e, n])


for z in sorted(tiers):
    print(z, Counter(r[0] for r in tiers[z]), flush=True)
    split(tiers[z], z)
(out / "index.json").write_bytes(dump(manifest))
