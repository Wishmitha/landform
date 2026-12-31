"""Build one-to-one settlement links. Run from repository root with Shapely 2 and pycountry."""

import csv, gzip, json, sqlite3, unicodedata, math
from collections import defaultdict, Counter
from pathlib import Path
import pycountry, shapely

base = Path(".population-cache/guppd-v1")
db = sqlite3.connect(f"file:{base}/urbanspatial-guppd-v1-gpkg.gpkg?mode=ro", uri=True)
iso = {c.alpha_3: c.alpha_2 for c in pycountry.countries}
iso["XKO"] = "XK"


def norm(s):
    return "".join(
        c
        for c in unicodedata.normalize("NFKD", s.lower())
        if unicodedata.category(c)[0] not in "MPZ"
    )


def band(n):
    return next((k for k in (1000000, 500000, 100000, 10000, 1000, 1) if n >= k), 0)


def geom(blob):
    return shapely.from_wkb(blob[8 + [0, 32, 48, 48, 64][(blob[3] >> 1) & 7] :])


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


areas = {}
index = defaultdict(list)
conflicts = set()
query = """SELECT p.SMOD_ID,p.ISO,p.CIESIN_NAME_ADJ,p.CIESIN_NAME_TL,p.ADJ,p.JRC_NAME_MAIN,
p.GHSPOP_R23_2025,p.Shape,g.Shape FROM urbanspatial_guppd_v1_points p
JOIN urbanspatial_guppd_v1_polygons g USING(SMOD_ID) ORDER BY p.SMOD_ID"""
with (base / "snapshot.jsonl").open("wb") as out:
    for sid, country, name, tl, adjusted, jrc, n, point, shape in db.execute(query):
        assert sid not in areas and math.isfinite(n) and n >= 0
        pt = geom(point)
        out.write(encode([sid, country, name, pt.x, pt.y, n]) + b"\n")
        cc = iso.get(country, country)
        areas[sid] = (cc, round(n), name)
        if round(n) <= 0:
            continue
        # An adjusted primary name can supersede a different constituent city.
        names = [name] if adjusted else [name, tl, jrc]
        if "[" in (jrc or ""):
            main, secondary = jrc.split("[", 1)
            if norm(name) != norm(main):
                # Conflicting representatives of a merged area. Retain the
                # contenders for the ambiguity report, never publish its count.
                conflicts.add(sid)
                names = [name, main, secondary.rstrip("]")]
            else:
                names = [name]
        poly = geom(shape)
        for key in sorted(
            {
                norm(a.strip())
                for v in names
                if v
                for a in v.split(",")
                if a.strip() not in ("N/A", "")
            }
        ):
            index[cc, key].append((sid, poly, poly.bounds))
assert len(areas) == 123034
legacy = {}
for file in Path("public/features").glob("[0-9]*.gz"):
    for r in json.loads(gzip.decompress(file.read_bytes())):
        if r[0] in ("place", "capital") and r[4].startswith("g"):
            legacy[int(r[4][1:])] = r[5] or 0
places = {}
links = defaultdict(dict)
with Path(".boundary-cache/features/filtered.tsv").open() as f:
    for line in f:
        a = line.rstrip("\n").split("\t")
        if a[6] != "P":
            continue
        gid = int(a[0])
        if gid not in legacy:
            continue
        cc = a[8]
        x, y = float(a[5]), float(a[4])
        places[gid] = (cc, legacy[gid])  # comparison only
        # The frozen identity extract retains the validated short City alias.
        short = a[1].removesuffix(" City")
        aliases = [a[1], a[2]]
        if short in a[3].split(","):
            aliases.append(short)
        for alias in dict.fromkeys(aliases):
            if not alias:
                continue
            key = norm(alias)
            for sid, poly, (w, s, e, n) in index.get((cc, key), ()):
                if not (w - 0.005 <= x <= e + 0.005 and s - 0.005 <= y <= n + 0.005):
                    continue
                if poly.distance(shapely.Point(x, y)) > 0.005:
                    continue
                # A disc wholly within the footprint can accommodate displaced
                # OSM anchors without accepting a nearest town outside the area.
                point = shapely.Point(x, y)
                interior = poly.boundary.distance(point) if poly.contains(point) else 0
                links[sid].setdefault(
                    gid,
                    [
                        gid,
                        x,
                        y,
                        a[1],
                        alias,
                        min(0.1, math.floor(interior * 10000) / 10000),
                    ],
                )
assert len(places) == len(legacy)
counts = Counter(g for group in links.values() for g in group)
matched = set()
rows = []
stats = defaultdict(Counter)


def record(source, cc, n, status):
    for group in [
        (source, cc, band(n)),
        (source, "ALL", band(n)),
        (source, "ALL", "all"),
    ]:
        stats[group][status] += 1


for sid, (cc, n, name) in areas.items():
    group = links.get(sid, {})
    status = "ambiguous" if group or sid in conflicts else "unmatched"
    if len(group) == 1 and sid not in conflicts:
        gid, r = next(iter(group.items()))
        if counts[gid] == 1:
            status = "matched"
            matched.add(gid)
            rows.append([*r[:4], sid, cc, n, r[4] if r[4] != r[3] else "", r[5]])
    record("GUPPD", cc, n, status)
for gid, (cc, n) in places.items():
    record(
        "GeoNames",
        cc,
        n,
        "matched" if gid in matched else "ambiguous" if gid in counts else "unmatched",
    )
with Path("scripts/population/coverage.csv").open("w") as f:
    writer = csv.writer(f, lineterminator="\n")
    writer.writerow(
        ["catalogue", "country", "band_min", "matched", "ambiguous", "unmatched"]
    )
    for key, v in sorted(stats.items(), key=lambda item: str(item[0])):
        writer.writerow([*key, v["matched"], v["ambiguous"], v["unmatched"]])
        if key[1] == "ALL":
            print(key, v)
assert len(rows) == len(matched) > 0
Path("public/features/guppd-v1-2025.gz").write_bytes(
    gzip.compress(encode(rows), mtime=0)
)
