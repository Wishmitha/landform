"""Build the small worldwide major river supplement. See README for refresh instructions."""

import hashlib, json, math, re, subprocess, time
from itertools import chain
from pathlib import Path
from collections import defaultdict
from urllib.parse import urlencode
from shapely.geometry import shape, Point, MultiLineString

base = Path(".boundary-cache/features")
base.mkdir(parents=True, exist_ok=True)
agent = "LandformAtlas/1.0 (https://github.com/Wishmitha/landform)"


def download(url, path):
    if not path.exists():
        time.sleep(1.2)
        data = subprocess.check_output(
            ["curl", "-fsSL", "--compressed", "-A", agent, url]
        )
        result = json.loads(data)
        if "error" in result:
            raise ValueError(result["error"])
        path.write_bytes(data)
    return json.loads(path.read_bytes())


def api(host, **params):
    url = "https://" + host + "/w/api.php?" + urlencode(dict(format="json", **params))
    return download(
        url, base / ("river-" + hashlib.sha256(url.encode()).hexdigest() + ".json")
    )


def batches(seq, n):
    for i in range(0, len(seq), n):
        yield "|".join(seq[i : i + n])


def normal(s):
    return re.sub(r"^river | river$", "", s.strip().lower())


def candidates(extra=False):
    data = download(
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_rivers_lake_centerlines.geojson",
        base / "rivers.geojson",
    )
    lines = defaultdict(list)
    titles = set()
    eligible = set()
    for f in data["features"]:
        p = f["properties"]
        if p["featurecla"] != "River" or not p["name_en"]:
            continue
        name = p["name_en"]
        lines[normal(name)].append((p, shape(f["geometry"])))
        if (p["scalerank"] > 6) != extra:
            continue
        eligible.add(normal(name))
        titles.update([name, name + " River", "River " + name])
    found = {}
    for batch in batches(sorted(titles), 45):
        query = api(
            "en.wikipedia.org",
            action="query",
            formatversion=2,
            redirects=1,
            prop="pageprops",
            ppprop="wikibase_item|disambiguation",
            titles=batch,
        )["query"]
        for page in query["pages"]:
            props = page.get("pageprops", {})
            qid = props.get("wikibase_item")
            name = normal(page["title"].split(" (")[0])
            if not qid or "disambiguation" in props or name not in eligible:
                continue
            found[qid] = lines[name]
    print(len(found), "title candidates", flush=True)
    for batch in batches(sorted(found), 10):
        entities = api(
            "www.wikidata.org",
            action="wbgetentities",
            ids=batch,
            props="claims|labels",
            languages="en",
        )["entities"]
        for qid, item in entities.items():
            points = [
                s["mainsnak"]["datavalue"]["value"]
                for s in item["claims"].get("P625", [])
                if s["rank"] != "deprecated" and s["mainsnak"]["snaktype"] == "value"
            ]
            # Some rivers have separately ranked but contiguous named reaches.
            # Join connected records only. Disjoint namesakes stay separate.
            groups = []
            for p, g in found[qid]:
                joined = [g]
                for group in groups[:]:
                    if group.distance(g) < 0.002:
                        groups.remove(group)
                        joined.append(group)
                groups.append(
                    MultiLineString(
                        [
                            part
                            for line in joined
                            for part in (
                                line.geoms
                                if line.geom_type == "MultiLineString"
                                else [line]
                            )
                        ]
                    )
                )
            near = [
                g
                for g in groups
                if any(
                    g.distance(Point(c["longitude"], c["latitude"])) < 0.18
                    for c in points
                )
            ]
            if len(near) == 1:
                aliases = {
                    p[k]
                    for p, g in found[qid]
                    if near[0].distance(g) < 0.002
                    for k in ("name", "name_en")
                    if p[k]
                }
                yield qid, item, found[qid][0][0]["name_en"], aliases, near[0]


# Only convert explicit units. Do not use values for part of a watercourse,
# linked systems, disputed measurements or deprecated statements.
FACTORS = {"Q828224": 1, "Q11573": 0.001, "Q253276": 1.609344}


def measurement(claims):
    values = [s for s in claims.get("P2043", []) if s["rank"] != "deprecated"]
    if any(s["rank"] == "preferred" for s in values):
        values = [s for s in values if s["rank"] == "preferred"]
    choices = set()
    verified = []
    for s in values:
        if set(s.get("qualifiers", {})) - {"P585", "P1480"}:
            return
        value = s["mainsnak"].get("datavalue", {}).get("value", {})
        unit = value.get("unit", "").split("/")[-1]
        if unit not in FACTORS:
            return
        amount = float(value["amount"]) * FACTORS[unit]
        if not 0 < amount < 10000:
            return
        choices.add(round(amount, 3))
        refs = [
            r for r in s.get("references", []) if {"P248", "P854"} & r["snaks"].keys()
        ]
        if refs or s["rank"] == "preferred":
            verified.append((round(amount, 3), s["id"], unit))
    if len(choices) == 1 and verified:
        return verified[0]


def build():
    records = []
    seen = set()
    for qid, item, name, aliases, g in chain(candidates(), candidates(True)):
        if qid in seen:
            continue
        seen.add(qid)
        claims = item["claims"]
        classes = {
            s["mainsnak"].get("datavalue", {}).get("value", {}).get("id")
            for s in claims.get("P31", [])
            if s["rank"] != "deprecated"
        }
        if "Q4022" not in classes:
            continue
        value = measurement(claims)
        if not value:
            continue
        label = item["labels"].get("en", {}).get("value")
        if not label or normal(label) != normal(name):
            continue
        length, statement, unit = value
        parts = list(g.geoms) if g.geom_type == "MultiLineString" else [g]
        lines = [
            [[round(x, 3), round(y, 3)] for x, y in line.simplify(0.012).coords]
            for line in parts
        ]
        # Reject implausible spatial matches. This coarse check never supplies the displayed length.
        extent = sum(
            math.hypot((x2 - x) * math.cos(math.radians(y)), y2 - y) * 111
            for line in lines
            for (x, y), (x2, y2) in zip(line, line[1:])
        )
        if not 0.22 * length <= extent <= 1.35 * length:
            continue
        records.append(
            dict(
                id=qid,
                names=sorted(aliases | {label}),
                km=length,
                unit=unit,
                statement=statement,
                lines=lines,
            )
        )
    records.sort(key=lambda r: r["id"])
    print(len(seen), "unique spatial matches")
    if not records:
        raise ValueError("No verified rivers")
    Path("river-data.json").write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    print(len(records), "verified rivers")


if __name__ == "__main__":
    build()
