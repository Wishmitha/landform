"""Build search-only hints and low-zoom outlines, leaving atlas shards untouched."""
import gzip
import json
from pathlib import Path
from shapely.geometry import shape, mapping, MultiLineString
from shapely import STRtree, set_precision

base = Path(".boundary-cache/features")
out = Path("public/features")


def write(name, data):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    (out / (name + ".gz")).write_bytes(gzip.compress(raw, mtime=0))


def rows(name):
    return json.loads((base / (name + ".geojson")).read_text())["features"]


def names(p, name):
    return sorted({v for k, v in p.items() if k.lower() in (
        "name", "name_alt", "name_en", "name_fr", "name_es", "name_de",
        "name_ru", "name_zh", "name_ar") and v and v != name})


ids = {r[4]: r[3] for i in [0, 1] for r in json.load(gzip.open(out / f"{i}.gz"))}
hints = {}
for line in (base / "filtered.tsv").open():
    a = line.split("\t")
    key = "g" + a[0]
    if key in ids:
        hints[key] = [a[8], list(dict.fromkeys(v for v in [a[2], *a[3].split(",")]
                                             if v and v != ids[key]))[:8]]
for f in rows("places"):
    p = f["properties"]
    key = "e" + str(p["NE_ID"])
    if key in ids:
        hints[key] = [p["ISO_A2"], names(p, ids[key])]

areas, countries, polygons = [], [], []
for path in sorted(Path("public/admin/countries").glob("*.json.gz")):
    parts = json.load(gzip.open(path))
    if not parts:
        continue
    shapes = [shape(g) for _, g, _ in parts]
    main = max(shapes, key=lambda g: g.area)
    name, _, iso = parts[0]
    areas.append(dict(kind="country", name=name, iso=iso, bounds=main.bounds,
                      xy=list(main.representative_point().coords[0])))
    polygons.extend(shapes)
    countries.extend([name] * len(shapes))
tree = STRtree(polygons)
def owners(geom):
    return sorted({countries[j] for j in tree.query(geom, predicate="intersects")})


rivers = {r["id"]: ", ".join(owners(MultiLineString(r["lines"])))
          for r in json.loads(Path("river-data.json").read_text())}
outlines = {}
for i, f in enumerate(rows("lakes")):
    p = f["properties"]
    name = p["name"] or p["name_en"]
    if not name:
        continue
    geom = shape(f["geometry"])
    main = max(getattr(geom, "geoms", [geom]), key=lambda g: g.area)
    region = owners(geom)
    kind = "reservoir" if p["featurecla"] == "Reservoir" else "lake"
    key = "lake-" + str(i)
    areas.append(dict(kind=kind, name=name, id=key, bounds=geom.bounds,
                      xy=list(main.representative_point().coords[0]),
                      region=", ".join(region), aliases=names(p, name)))
    outlines[key] = mapping(set_precision(geom.simplify(0.003), 0.0001))
write("search", dict(hints=hints, areas=areas, rivers=rivers))
write("outlines", outlines)
