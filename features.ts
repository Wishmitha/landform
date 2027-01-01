import { localShard } from "./assetPath";
import { riverLength } from "./rivers";
import type { Map as Atlas, GeoJSONSource, Point } from "maplibre-gl";
import { icons, settlement, featureLayers } from "./symbols";
type Population = {
  source: string;
  id: string;
  country: string;
  year: number;
  scope: string;
  status: string;
  alias?: string;
  plausibility?: string;
  reference?: string;
};
type Row = [
  string,
  number,
  number,
  string,
  string,
  number | null,
  (string | number | null)?,
  Population?,
];
const cache = new Map<number, Promise<Row[]>>();
export async function featureFile<T>(
  id: number | "population" | "search" | "outlines",
) {
  const res = await fetch(localShard("/features/" + id + ".gz"));
  if (!res.ok) throw Error("Feature shard " + id);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return (
    bytes[0] === 31
      ? new Response(
          new Blob([bytes])
            .stream()
            .pipeThrough(new DecompressionStream("gzip")),
        )
      : new Response(bytes)
  ).json() as Promise<T>;
}
export function shard(id: number) {
  const rows =
    cache.get(id) ??
    featureFile<Row[]>(id).catch((e) => {
      cache.delete(id);
      throw e;
    });
  cache.delete(id);
  cache.set(id, rows);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  return rows;
}
// Shared with point search. Keep these in sync with the atlas deduplication rules.
export function matchRadius(kind: string) {
  switch (kind) {
    case "city":
    case "capital":
    case "place":
    case "metro":
      return 3000;
    case "town":
      return 1200;
    case "village":
    case "hamlet":
      return 450;
    case "fall":
    case "waterfall":
      return 300;
    case "volcano":
    case "peak":
    case "pass":
    case "saddle":
      return 500;
    default:
      return 0;
  }
}

type PointBatch = GeoJSON.Feature<GeoJSON.Point>[];
// Publish exactly the rows handed to MapLibre, after deduplication and enrichment.
const observers = new WeakMap<Atlas, (features: PointBatch) => void>();
export function watchGazetteer(
  map: Atlas,
  listener: (features: PointBatch) => void,
) {
  observers.set(map, listener);
  return () => {
    if (observers.get(map) === listener) observers.delete(map);
  };
}

const normalize = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\p{M}\p{P}\p{Z}]/gu, "");
const distance = (a: Row, b: Row) =>
  111000 *
  Math.hypot((a[1] - b[1]) * Math.cos((a[2] * Math.PI) / 180), a[2] - b[2]);
function collect(
  m: Atlas,
  rows: Row[],
  near: (x: number, y: number) => boolean,
) {
  const z = m.getZoom(),
    points: GeoJSON.Feature<GeoJSON.Point>[] = [];
  const places = new Map<string, Row[]>();
  const natural: Row[] = [];
  const claims = new Map<string, number>();
  const pending: (() => void)[] = [];
  const upgraded = new Set(rows.filter((r) => r[7]).map((r) => r[4]));
  for (const row of rows) {
    if (["place", "capital", "metro"].includes(row[0])) {
      if (!row[7] && upgraded.has(row[4])) continue;
      for (const k of new Set(
        [row[3], row[7]?.alias ?? row[3]].map(normalize),
      )) {
        const list = places.get(k) ?? [];
        list.push(row);
        places.set(k, list);
      }
    } else natural.push([...row]);
  }
  const searchLinks = new Map<string, string[]>();
  const countries = new Map<string, string>();
  const links = new Map<string, Partial<Selection>>();
  function add(
    row: Row,
    layer: string,
    icon: string,
    order: number,
    source: string,
    measure = "",
    capital = false,
    extra: Record<string, unknown> = {},
  ) {
    const [kind, x, y, name, id] = row;
    const detail = [
      name +
        " · " +
        (capital
          ? "National capital"
          : kind === "fall"
            ? "Waterfall"
            : kind === "range"
              ? "Mountain range"
              : kind),
      y.toFixed(5) + "°, " + x.toFixed(5) + "°",
      measure,
      source,
    ]
      .filter(Boolean)
      .join("\n");
    points.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [x, y] },
      properties: {
        id,
        layer,
        name,
        icon,
        order,
        detail,
        kind,
        x,
        y,
        source,
        measure,
        capital,
        searchIds: searchLinks.get(id)?.join(";"),
        countryCode: countries.get(id),
        ...links.get(id),
        ...extra,
        caption:
          name +
          (measure &&
          !["cities", "capitals", "villages", "towns"].includes(layer)
            ? "\n" + measure.split(" · ")[0]
            : ""),
      },
    });
  }
  const seen = new Set<string>();
  for (const sourceLayer of ["place", "mountain_peak"]) {
    if (sourceLayer === "mountain_peak" && z < 7) continue;
    for (const f of m.querySourceFeatures("atlas", { sourceLayer })) {
      if (f.geometry.type !== "Point") continue;
      const [x, y] = f.geometry.coordinates,
        p = f.properties;
      const name = p["name:en"] || p["name:latin"] || p.name;
      if (!name || !near(x, y)) continue;
      const type = p.class,
        rank = Number(p.rank ?? 99);
      const id = sourceLayer + ":" + (f.id ?? [x, y, name].join("/"));
      if (seen.has(id)) continue;
      seen.add(id);
      if (p.iso_a2) countries.set(id, p.iso_a2);
      const { qid, wiki, aliases } = featureNames(p);
      const alternatives = aliases.filter((a) => a !== name);
      if (qid || wiki || alternatives.length)
        links.set(id, { qid, wiki, aliasText: alternatives.join(";") });
      if (sourceLayer === "mountain_peak") {
        const kind = type === "saddle" ? "pass" : type;
        if (["peak", "pass", "volcano"].includes(kind))
          natural.push([
            kind,
            x,
            y,
            name,
            id,
            p.ele != null && Number.isFinite(+p.ele) ? +p.ele : null,
            rank,
          ]);
        continue;
      }
      if (!["city", "town", "village", "hamlet"].includes(type)) continue;
      const row: Row = [type, x, y, name, id, null];
      const candidates = [
        ...new Set(
          [name, p.name, p["name:latin"]]
            .filter(Boolean)
            .flatMap((n) => places.get(normalize(n)) ?? []),
        ),
      ].filter(
        (r) =>
          (!r[7] || !p.iso_a2 || r[7].country === p.iso_a2) &&
          distance(row, r) <
            (r[7]?.source === "UN WUP" &&
            r[0] === "capital" &&
            Number(p.capital) === 2
              ? 8000
              : matchRadius(type)),
      );
      function unique(prefix: string) {
        const matches = candidates.filter((r) => r[4].startsWith(prefix));
        return matches.length === 1 ? matches[0] : undefined;
      }
      const osm = unique("n"),
        gn = unique("g"),
        ne = unique("e");
      const linked = [osm, gn, ne].flatMap((r) => (r ? [r[4]] : []));
      if (linked.length) searchLinks.set(id, linked);
      const capital =
        Number(p.capital) === 2 || gn?.[0] === "capital" || ne?.[6] === 1;
      // Reject competing claims even when one of the labels will be hidden by collisions.
      const stat = gn?.[7] ? gn : (osm ?? (gn?.[5] ? gn : ne));
      if (stat) claims.set(stat[4], (claims.get(stat[4]) ?? 0) + 1);
      pending.push(() => {
        const selected = stat && claims.get(stat[4]) === 1 ? stat : undefined;
        const info = selected?.[7];
        const pop = selected?.[5] ?? null;
        const min = capital
          ? 2
          : pop
            ? pop >= 1e6
              ? 3
              : pop >= 500000
                ? 4
                : pop >= 100000
                  ? 5
                  : pop >= 10000
                    ? 7
                    : pop >= 1000
                      ? 9
                      : 11
            : type === "city"
              ? rank <= 3
                ? 4
                : 6
              : type === "town"
                ? 8
                : type === "village"
                  ? 11
                  : 13;
        if (z < min) return;
        const scope = info
          ? [
              info.source + " " + info.id,
              info.year,
              info.scope,
              info.status,
              info.plausibility && info.plausibility + " plausibility",
              info.reference && "reference " + info.reference,
            ]
              .filter(Boolean)
              .join(" · ")
          : selected === osm
            ? "OSM place · scope unspecified · " +
              (osm?.[6] || "year unknown") +
              " · method unknown"
            : selected === gn
              ? "GeoNames place · scope unspecified · year and method unknown"
              : "Natural Earth metro estimate · year unknown";
        add(
          row,
          capital
            ? "capitals"
            : type === "city"
              ? "cities"
              : type === "town"
                ? "towns"
                : "villages",
          settlement(pop, capital),
          pop ? -pop : rank,
          "OSM · OpenFreeMap",
          pop
            ? pop.toLocaleString("en") + " people · " + scope
            : "Population unknown",
          capital,
          {
            pop,
            populationSource:
              info?.source ??
              (selected === osm
                ? "OSM"
                : selected === gn
                  ? "GeoNames"
                  : "Natural Earth"),
            year:
              info?.year ??
              (selected && selected === osm ? osm?.[6] : undefined),
            scope,
            ...(info?.source === "Wikidata" ? { qid: info.id } : {}),
          },
        );
      });
    }
  }
  for (const render of pending) render();
  // Prefer tile anchors for summits, tagged extracts for falls. Never transfer a nearby unnamed measurement.
  const enriched = new WeakSet<Row>();
  const volcanoClass = new WeakSet<Row>();
  const groups = new Map<string, Row[]>();
  const fallsByItem = new Map<string, Row>();
  const priority = (r: Row) =>
    r[4].startsWith("mountain")
      ? 0
      : r[5]
        ? r[4].startsWith("g")
          ? 2
          : 1
        : r[4].startsWith("g")
          ? 4
          : 3;
  function linkDuplicate(owner: Row, duplicate: Row) {
    const ids = searchLinks.get(owner[4]) ?? [];
    ids.push(duplicate[4]);
    searchLinks.set(owner[4], ids);
  }
  natural.sort((a, b) => priority(a) - priority(b));
  for (const r of natural) {
    const [kind, , , name, id, val, meta] = r;
    const region = kind === "range" || kind === "desert";
    if (region && (z < Number(meta) || z > 8)) continue;
    const k = (kind === "volcano" ? "peak" : kind) + normalize(name);
    const list = groups.get(k) ?? [];
    if (kind === "fall" && typeof meta === "string" && /^Q\d+$/.test(meta)) {
      const same = fallsByItem.get(meta);
      if (same && distance(same, r) < 500) {
        linkDuplicate(same, r);
        continue;
      }
      fallsByItem.set(meta, r);
    }
    const previous = list.find(
      (a) => distance(a, r) < (region ? 500000 : matchRadius(kind)),
    );
    if (previous) {
      linkDuplicate(previous, r);
      if (
        kind === "volcano" &&
        previous[0] === "peak" &&
        distance(previous, r) < 150
      ) {
        previous[0] = "volcano";
        volcanoClass.add(previous);
      }
      if (
        previous[5] == null &&
        val != null &&
        distance(previous, r) < 150 &&
        previous[4].startsWith("mountain") &&
        id.startsWith("g")
      ) {
        previous[5] = val;
        enriched.add(previous);
      }
      continue;
    }
    list.push(r);
    groups.set(k, list);
  }
  // Fixed Mercator cells keep a regional selection stable while panning.
  const cells = new Set<string>();
  const scale = (512 * 2 ** Math.floor(z)) / (z < 10 ? 105 : 72);
  const candidates = Array.from(groups.values())
    .flat()
    .sort((a, b) => (b[5] ?? -1000) - (a[5] ?? -1000));
  for (const row of candidates) {
    const [kind, , , , id, val, meta] = row;
    const tile = id.startsWith("mountain"),
      gn = id.startsWith("g"),
      fall = kind === "fall";
    const region = kind === "range" || kind === "desert";
    const rank = tile ? Number(meta) : 0;
    if (fall && z < (val && val >= 50 ? 6 : val ? 8 : 10)) continue;
    if (tile && z < 10 && rank > Math.pow(3, Math.floor(z) - 6)) continue;
    if (kind === "peak" && z < 12) {
      const cell =
        Math.floor((row[1] * scale) / 360) +
        "/" +
        Math.floor(
          (Math.asinh(Math.tan((row[2] * Math.PI) / 180)) * scale) /
            (2 * Math.PI),
        );
      if (cells.has(cell)) continue;
      cells.add(cell);
    }
    const source = region
      ? "Natural Earth"
      : tile
        ? "OSM · OpenFreeMap"
        : gn
          ? "GeoNames " + id.slice(1)
          : "OSM " + id;
    const measurement =
      val == null
        ? ""
        : val.toLocaleString("en") +
          " m · " +
          (fall
            ? "vertical drop" + (gn ? " · Wikidata " + meta : "")
            : "elevation" + (enriched.has(row) ? " · GeoNames" : ""));
    add(
      row,
      region
        ? "regions"
        : kind === "pass"
          ? "passes"
          : kind === "volcano"
            ? "volcanoes"
            : kind + "s",
      region ? "" : kind,
      rank - (val ?? 0) / 10000,
      source + (volcanoClass.has(row) ? " · GeoNames volcano" : ""),
      measurement,
      false,
      {
        height: val,
        ...(fall && typeof meta === "string" && /^Q\d+$/.test(meta)
          ? { qid: meta }
          : {}),
      },
    );
  }
  return points;
}
let manifestRequest: Promise<number[][]> | undefined;
export function featureIndex() {
  return (manifestRequest ??= fetch("/features/index.json")
    .then((r) => r.json() as Promise<number[][]>)
    .catch((e) => {
      manifestRequest = undefined;
      throw e;
    }));
}
export function connectFeatures(m: Atlas, fail: () => void) {
  let timer = 0,
    revision = 0;
  let population: Promise<Row[]> | undefined;
  async function update(version: number) {
    const b = m.getBounds(),
      z = m.getZoom();
    const pad = 0.04;
    const s = b.getSouth() - pad,
      n = b.getNorth() + pad,
      w = b.getWest() - pad,
      e = b.getEast() + pad;
    const overlaps = (left: number, right: number) =>
      left + 360 * Math.ceil((w - right) / 360) <= e;
    const near = (x: number, y: number) => y >= s && y <= n && overlaps(x, x);
    const manifest = await featureIndex();
    if (!manifest) return fail();
    const selected = manifest.flatMap(([min, l, b, r, t], i) =>
      min <= z && t >= s && b <= n && overlaps(l, r) ? [i] : [],
    );
    const rows: Row[] = [];
    if (z >= 2)
      population ??= featureFile<Row[]>("population").catch(() => {
        fail();
        return [];
      });
    for (let i = 0; i < selected.length; i += 6) {
      if (version !== revision) return;
      const batch = await Promise.all(
        selected.slice(i, i + 6).map((id) =>
          shard(id).catch(() => {
            fail();
            return [];
          }),
        ),
      );
      for (const part of batch)
        for (const row of part) if (near(row[1], row[2])) rows.push(row);
    }
    if (version !== revision) return;
    if (z >= 2 && population)
      for (const row of await population)
        if (
          row[2] >= s - 0.04 &&
          row[2] <= n + 0.04 &&
          overlaps(row[1] - 0.14, row[1] + 0.14)
        )
          rows.push(row);
    if (version !== revision) return;
    const features = collect(m, rows, near);
    m.getSource<GeoJSONSource>("gazetteer")?.setData({
      type: "FeatureCollection",
      features,
    });
    if (!m.isMoving() && m.isSourceLoaded("atlas"))
      observers.get(m)?.(features);
  }
  function schedule() {
    clearTimeout(timer);
    const version = ++revision;
    timer = window.setTimeout(
      () =>
        update(version).catch((e) => {
          console.error(e);
          fail();
        }),
      100,
    );
  }
  m.once("style.load", () => {
    for (const [key, canvas] of icons)
      m.addImage(key, canvas.getContext("2d")!.getImageData(0, 0, 48, 48), {
        pixelRatio: 2,
      });
    m.on("moveend", schedule);
    m.on("sourcedata", (e) => {
      if (e.sourceId === "atlas" && e.isSourceLoaded && !m.isMoving())
        schedule();
    });
    schedule();
  });
  m.on("remove", () => {
    revision++;
    clearTimeout(timer);
  });
}
export function featureAt(m: Atlas, p: Point) {
  const marker = m.queryRenderedFeatures(p, {
    layers: [...featureLayers.map((l) => l.id), "undersea"],
  })[0]?.properties as Selection | undefined;
  if (marker) return marker;
  const hits = m.queryRenderedFeatures(p, {
    layers: ["seas", "lakeLabels", "riverNames", "rivers", "water"],
  });
  let hit = hits.find(
    (h) =>
      h.layer.id === "lakeLabels" ||
      (h.layer.id === "seas" && h.properties.class === "lake") ||
      (["riverNames", "rivers"].includes(h.layer.id) && h.properties.name),
  );
  const lake = hits.find(
    (h) => h.layer.id === "water" && h.properties.class === "lake",
  );
  if (!hit && !lake) {
    const nearby = m
      .queryRenderedFeatures(
        [
          [p.x - 3, p.y - 3],
          [p.x + 3, p.y + 3],
        ],
        { layers: ["rivers"] },
      )
      .filter((h) => h.properties.name);
    if (new Set(nearby.map((h) => h.properties.name)).size === 1)
      hit = nearby[0];
  }
  hit ??= lake;
  if (!hit) return;
  const kind = hit.properties.class;
  const lakeId =
    kind === "lake" && typeof hit.id === "number" ? hit.id : undefined;
  const label =
    lakeId && (!hit.properties.name || hit.layer.id === "lakeLabels")
      ? m.querySourceFeatures("atlas", {
          sourceLayer: "water_name",
          filter: ["==", ["id"], lakeId],
        })[0]
      : undefined;
  const props = { ...hit.properties, ...label?.properties };
  const info = featureNames(props);
  if (!info.name && !lakeId) return;
  const { lng: x, lat: y } = m.unproject(p).wrap();
  return {
    id: kind + "/" + (hit.id ?? [x, y]),
    kind,
    layer: hit.layer.id,
    capital: false,
    measure: "",
    x,
    y,
    ...info,
    lakeId,
    // OpenMapTiles encodes relation features as osm_id * 10 + 3.
    relation:
      lakeId &&
      lakeId % 10 === 3 &&
      lake?.id === lakeId &&
      lake.properties.id === Math.floor(lakeId / 10)
        ? String(lake.properties.id)
        : undefined,
    sea: props.class === "sea" || props.inlandSea === true,
    reservoir:
      props.class === "reservoir" ||
      props.water === "reservoir" ||
      props.reservoir === true,
    riverLength: kind === "river" ? riverLength(m, p, hit) : undefined,
    waterId: hit.id,
    source: "OSM · OpenFreeMap",
  } as Selection;
}
export function featureNames(p: Record<string, unknown>) {
  const name = String(p["name:en"] || p.name || p.name_int || "");
  const aliases = [
    ...new Set(
      [
        name,
        p.name,
        p.name_int,
        p.name_en,
        p["name:latin"],
        p.alt_name,
        p.loc_name,
      ].filter((n): n is string => typeof n === "string" && !!n),
    ),
  ];
  return {
    name,
    aliases,
    qid: typeof p.wikidata === "string" ? p.wikidata : undefined,
    wiki:
      typeof p.wikipedia === "string"
        ? p.wikipedia
        : typeof p["wikipedia:en"] === "string"
          ? "en:" + p["wikipedia:en"]
          : undefined,
  };
}

export type Selection = {
  depth?: number;
  tid?: number;
  geometry?: string;
  id: string;
  kind: string;
  name: string;
  x: number;
  y: number;
  layer: string;
  capital: boolean;
  pop?: number;
  year?: number | string;
  populationSource?: string;
  scope?: string;
  source: string;
  height?: number;
  measure: string;
  qid?: string;
  wiki?: string;
  aliases?: string[];
  aliasText?: string;
  sea?: boolean;
  reservoir?: boolean;
  riverLength?: string;
  waterId?: number | string;
  lakeId?: number;
  relation?: string;
};
