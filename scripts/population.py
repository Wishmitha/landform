"""Produce a small, separately replaceable population overlay keyed by GeoNames ID."""

import re, csv, gzip, json, unicodedata
from collections import defaultdict, Counter
from decimal import Decimal
from math import radians, cos, hypot
from pathlib import Path

base = Path(".boundary-cache/pop")


def norm(name):
    return "".join(
        c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isalnum()
    )


def km(x, y, r):
    return 111.2 * hypot((x - r[1]) * cos(radians(y)), y - r[2])


units = {
    r["Indicator"].strip(): r["Unit"]
    for r in csv.DictReader((base / "WUP2025_Cities_Indicators.csv").open())
}
assert units["Pop"] == "thousands"
with gzip.open(next(base.glob("WUP2025-DB-*.csv.gz")), "rt", encoding="utf-8-sig") as f:
    cities = [r for r in csv.DictReader(f) if r["Year"] == "2025"]
print(len(cities), Counter(r["Pop_plausibility"] for r in cities))
assert len({r["City_Code"] for r in cities}) == len(cities)


def names(r):
    # Parenthetical alternative names, never split multi-city agglomerations.
    return {norm(n) for n in re.split(r"[()]", r["City_Name"]) if norm(n)}


keys = {(r["ISO2_Code"], name) for r in cities for name in names(r)}
# Publication-specific scope is deliberately separate from the entity's label.
sources = {
    "Q143047384": ("SE", 2025, "statistical locality · official statistics"),
    "Q112626509": ("LT", 2023, "city/town · resident statistics"),
    "Q137426716": ("ES", 2025, "municipality · register"),
    "Q42317745": ("CA", 2021, "settlement · census"),
}
claims = defaultdict(set)
for source, (country, year, scope) in sources.items():
    for record in json.loads((base / (source + ".json")).read_text())["results"][
        "bindings"
    ]:
        d = {k: v["value"] for k, v in record.items()}
        if (
            d["iso"] != country
            or int(d["date"][:4]) != year
            or not d["pos"].startswith("Point(")
        ):
            continue
        x, y = map(float, d["pos"][6:-1].split())
        pop = Decimal(d["pop"])
        if pop > 0 and pop == int(pop):
            claims[d["id"]].add(
                (country, x, y, int(pop), d["item"].split("/")[-1], source, year, scope)
            )
short_names = {}
by_name = defaultdict(list)
wd = defaultdict(list)
for line in (base.parent / "features/filtered.tsv").open():
    a = line.split("\t")
    if a[6] != "P":
        continue
    gid, c = a[0], a[8]
    row = [
        "capital" if a[7] == "PPLC" else "place",
        float(a[5]),
        float(a[4]),
        a[1],
        "g" + gid,
    ]
    short = a[1].removesuffix(" City")
    if short != a[1] and short in a[3].split(","):
        short_names[row[4]] = short
    for name in {norm(a[1]), norm(a[2])}:
        if (c, name) in keys:
            by_name[c, name].append(row)
    if gid in claims and len(claims[gid]) == 1:
        country, x, y, pop, q, source, year, scope = next(iter(claims[gid]))
        if c == country and km(x, y, row) <= 1:
            wd[q].append(
                row
                + [
                    pop,
                    None,
                    dict(
                        country=c,
                        source="Wikidata",
                        id=q,
                        reference=source,
                        year=year,
                        scope=scope.split(" · ")[0],
                        status=scope.split(" · ")[1],
                    ),
                ]
            )
matches = defaultdict(list)
for r in cities:
    if not r["ISO2_Code"] or not r["Pop"]:
        continue
    x, y = float(r["PWCent_Longitude"]), float(r["PWCent_Latitude"])
    # Permit a larger centroid offset only for spatially extensive urban centres.
    radius = min(25, max(3, float(r["AREA_km2"]) ** 0.5 * 0.6))
    candidates = list(
        {
            a[4]: a
            for name in names(r)
            for a in by_name[r["ISO2_Code"], name]
            if km(x, y, a) <= radius
        }.values()
    )
    if len(candidates) != 1:
        continue
    a = candidates[0]
    number = Decimal(r["Pop"]) * 1000
    assert int(number) == number and number > 0
    matches[a[4]].append(
        a
        + [
            int(number),
            None,
            dict(
                source="UN WUP",
                id=r["City_Code"],
                country=r["ISO2_Code"],
                year=2025,
                scope="urban centre",
                status="mid-year estimate",
                plausibility=r["Pop_plausibility"],
            ),
        ]
    )
output = {k: v[0] for k, v in matches.items() if len(v) == 1}
for batch in wd.values():
    if len(batch) == 1:
        output.setdefault(batch[0][4], batch[0])
print(
    "Unmatched among largest 30",
    [
        r["City_Name"]
        for r in sorted(cities, key=lambda r: -float(r["Pop"]))[:30]
        if not any(r["City_Code"] == a[7]["id"] for a in output.values())
    ],
)
for row in output.values():
    if row[4] in short_names:
        row[7]["alias"] = short_names[row[4]]
rows = sorted(output.values(), key=lambda a: a[4])
print(Counter(r[7]["source"] for r in rows))
assert len({r[7]["id"] for r in rows}) == len(rows)
Path("public/features/population.gz").write_bytes(
    gzip.compress(
        json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0
    )
)
