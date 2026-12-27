import osmium, json, re
from pathlib import Path

base = Path(".boundary-cache/features")
rows = []
for path in sorted(base.glob("*.osm.pbf")):
    stream = (
        osmium.FileProcessor(str(path), osmium.osm.NODE | osmium.osm.WAY)
        .with_locations("flex_mem")
        .with_filter(
            osmium.filter.TagFilter(
                ("waterway", "waterfall"),
                ("place", "city"),
                ("place", "town"),
                ("place", "village"),
                ("place", "hamlet"),
            )
        )
    )
    for o in stream:
        t = o.tags
        name = t.get("name:en") or t.get("name")
        fall = t.get("waterway") == "waterfall"
        if (
            not name
            or not fall
            and (not o.is_node() or not t.get("population", "").isdigit())
        ):
            continue
        if o.is_way() and not len(o.nodes):
            continue
        pos = o.location if o.is_node() else o.nodes[len(o.nodes) // 2].location
        if not pos.valid():
            continue
        h = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(m|ft)?", t.get("height", "").strip())
        val = (
            (round(float(h[1]) * (0.3048 if h[2] == "ft" else 1), 2) if h else None)
            if fall
            else int(t["population"])
        )
        rows.append(
            [
                "fall" if fall else "place",
                round(pos.lon, 6),
                round(pos.lat, 6),
                name,
                o.type_str() + str(o.id),
                val or None,
                t.get("wikidata") if fall else t.get("population:date"),
            ]
        )
    print(path, len(rows), flush=True)
(base / "osm.json").write_text(json.dumps(rows))
