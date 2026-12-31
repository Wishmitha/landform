import gl from "maplibre-gl";
import { featureNames, shard, featureFile, matchRadius } from "./features";
import rivers from "./river-data.json";

export const scaleWidth = 100;
type XY = [number, number];
export type Hit = {
  name: string;
  kind: string;
  xy: XY;
  region?: string;
  aliases?: string[];
  bounds?: [number, number, number, number];
  zoom?: number;
  id?: string;
  lines?: number[][][];
  waterId?: number;
  iso?: string;
  native?: boolean;
  countryCode?: string;
  qid?: string;
  linked?: string[];
};
const labels: Record<string, string> = {
  metro: "City",
  place: "Settlement",
  capital: "Capital",
  fall: "Waterfall",
  range: "Mountain range",
  peak: "Mountain",
  pass: "Mountain pass",
  mountain_pass: "Mountain pass",
  saddle: "Mountain pass",
  water: "Water body",
  administrative: "Region",
};
export function label(kind: string) {
  return (
    labels[kind] ?? kind[0].toUpperCase() + kind.slice(1).replaceAll("_", " ")
  );
}
const areas: Record<string, number> = {
  country: 5,
  state: 7,
  county: 9,
  region: 7,
  district: 9,
  municipality: 10,
  administrative: 8,
  range: 6,
  mountain_range: 6,
  desert: 6,
  river: 8,
  stream: 11,
  lake: 10,
  reservoir: 10,
  water: 10,
  sea: 5,
  ocean: 3,
  island: 9,
  bay: 9,
  peninsula: 8,
  archipelago: 6,
  glacier: 10,
  forest: 9,
};
export function pointResult(hit: Hit) {
  return !hit.bounds && !areas[hit.kind] && hit.zoom == null;
}
export function zoomFor(hit: Hit, map: gl.Map) {
  if (hit.zoom != null) return hit.zoom;
  if (areas[hit.kind]) return areas[hit.kind];
  const unit = gl.MercatorCoordinate.fromLngLat(
    hit.xy,
  ).meterInMercatorCoordinateUnits();
  return Math.min(
    map.getMaxZoom(),
    Math.max(map.getZoom(), Math.log2(scaleWidth / (500 * 512 * unit))),
  );
}
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const fold = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const key = (s: string) => fold(s).replaceAll(" ", "");
const valid = ([x, y]: XY) =>
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  Math.abs(x) <= 180 &&
  Math.abs(y) <= 90;
const settlements = new Set([
  "place",
  "metro",
  "capital",
  "city",
  "town",
  "village",
  "hamlet",
]);
function group(k: string) {
  if (settlements.has(k)) return "place";
  if (["lake", "water", "reservoir"].includes(k)) return "water";
  return label(k);
}
function sameName(a: Hit, b: Hit) {
  return (
    key(a.name) === key(b.name) ||
    !!a.aliases?.some((n) => key(n) === key(b.name)) ||
    !!b.aliases?.some((n) => key(n) === key(a.name))
  );
}

function nativeHit(p: GeoJSON.GeoJsonProperties): Hit | undefined {
  if (!p?.name || !p.kind || !Number.isFinite(p.x) || !Number.isFinite(p.y))
    return;
  return {
    native: true,
    kind: p.kind,
    name: p.name,
    id: p.id,
    xy: [p.x, p.y],
    qid: p.qid,
    countryCode: p.countryCode,
    aliases: p.aliasText?.split(";"),
    linked: p.searchIds?.split(";"),
  };
}
function identities(hit: Hit) {
  return new Set(
    [hit.id, ...(hit.linked ?? [])].filter((s): s is string => !!s),
  );
}
function compatible(a: string, b: string) {
  return (
    group(a) === group(b) ||
    (["volcano", "peak"].includes(a) && ["volcano", "peak"].includes(b))
  );
}

// Group repeated tile fragments by identity. Different candidates with equal
// evidence are ambiguous, regardless of which happens to be nearer.
export function resolvePoint(
  hit: Hit,
  features: GeoJSON.Feature[],
  previous?: Hit,
) {
  const ids = identities(hit);
  const pinned = previous && identities(previous);
  const candidates = new Map<string, Hit>();
  let best = 0;
  const origin = gl.LngLat.convert(hit.xy);
  for (const { properties: p } of features) {
    if (!p?.kind || !compatible(hit.kind, p.kind)) continue;
    const row = nativeHit(p);
    if (!row) continue;
    if (
      hit.countryCode &&
      row.countryCode &&
      hit.countryCode !== row.countryCode
    )
      continue;
    if (hit.qid && row.qid && hit.qid !== row.qid) continue;
    const rowIds = [...identities(row)];
    const retained =
      previous &&
      (rowIds.some((id) => pinned?.has(id)) ||
        (previous.qid && previous.qid === row.qid));
    const linked = rowIds.some((id) => ids.has(id));
    const qid = hit.qid && hit.qid === row.qid;
    if (previous && !retained && !linked && !qid) continue;
    const metres = origin.distanceTo(gl.LngLat.convert(row.xy));
    // Even stable IDs must be local (the largest atlas linkage is 8 km).
    if (metres > 8000) continue;
    let score;
    if (retained) score = 6;
    else if (hit.id && hit.id === row.id) score = 5;
    else if (qid) score = 4;
    else if (linked) score = 3;
    else {
      const radius = Math.min(matchRadius(hit.kind), matchRadius(row.kind));
      if (metres > radius || !sameName(hit, row)) continue;
      score = key(hit.name) === key(row.name) ? 2 : 1;
    }
    if (score < best) continue;
    if (score > best) candidates.clear();
    best = score;
    candidates.set(row.qid || row.id || row.xy.join(","), row);
  }
  if (candidates.size === 1) return candidates.values().next().value;
}
function index(rows: Hit[]) {
  const buckets = new Map<string, Set<Hit>>();
  for (const r of rows) {
    for (const name of [r.name, ...(r.aliases ?? [])]) {
      for (const token of fold(name).split(" ")) {
        const prefix = token.slice(0, 2);
        if (!buckets.has(prefix)) buckets.set(prefix, new Set());
        buckets.get(prefix)!.add(r);
      }
    }
  }
  return (q: string) => {
    const term = key(q);
    const bucket = buckets.get(fold(q).split(" ")[0].slice(0, 2));
    if (!bucket || !term) return [];
    return [...bucket].filter((r) =>
      [r.name, ...(r.aliases ?? [])].some((n) =>
        fold(n)
          .split(" ")
          .some((_, i, a) => a.slice(i).join("").startsWith(term)),
      ),
    );
  };
}
let globalIndex: Promise<ReturnType<typeof index>> | undefined;
export async function localIndex(map: gl.Map) {
  globalIndex ??= Promise.all([
    shard(0),
    shard(1),
    featureFile<{
      hints: Record<string, [string, string[]]>;
      areas: Hit[];
      rivers: Record<string, string>;
    }>("search"),
  ])
    .then(([places, peaks, { hints, areas, rivers: riverRegions }]) => {
      const entries: Hit[] = [...areas];
      for (const [kind, x, y, name, id] of [...places, ...peaks]) {
        const [code, aliases] = hints[id] ?? ["", []];
        if (kind === "peak") aliases.push(name.replace(/^mount |^mt\. +/i, ""));
        entries.push({
          kind,
          xy: [x, y],
          name,
          id,
          aliases,
          countryCode: /^[A-Z]{2}$/.test(code) ? code : undefined,
          region: /^[A-Z]{2}$/.test(code) ? regions.of(code) : undefined,
        });
      }
      for (const r of rivers) {
        const pts = r.lines.flat();
        const bounds = new gl.LngLatBounds();
        for (const p of pts) bounds.extend(p as XY);
        entries.push({
          name: r.names[0],
          region: riverRegions[r.id],
          aliases: r.names,
          kind: "river",
          xy: pts[Math.floor(pts.length / 2)] as XY,
          lines: r.lines,
          bounds: bounds.toArray().flat() as Hit["bounds"],
        });
      }
      return index(entries);
    })
    .catch((e) => {
      globalIndex = undefined;
      throw e;
    });
  const nearby: Hit[] = [];
  const ocean = await map.getSource<gl.GeoJSONSource>("seafloor")?.getData();
  if (ocean?.type === "FeatureCollection")
    for (const f of ocean.features) {
      if (!f.properties) continue;
      const { id, name, x, y, kind } = f.properties;
      nearby.push({
        id,
        name,
        kind,
        xy: [x, y],
        zoom: kind === "deep" ? 8 : 6,
        region: "IHO-IOC GEBCO",
      });
    }
  const data = await map.getSource<gl.GeoJSONSource>("gazetteer")?.getData();
  if (data?.type === "FeatureCollection")
    for (const f of data.features) {
      const row = nativeHit(f.properties);
      if (row) nearby.push(row);
    }
  const bounds = map.getBounds();
  for (const layer of ["water_name", "waterway", "place"]) {
    for (const f of map.querySourceFeatures("atlas", { sourceLayer: layer })) {
      const kind = f.properties.class;
      if (
        ![
          "country",
          "state",
          "lake",
          "sea",
          "ocean",
          "river",
          "reservoir",
        ].includes(kind)
      )
        continue;
      const { name, aliases } = featureNames(f.properties);
      if (!name) continue;
      const g = f.geometry;
      const line =
        g.type === "LineString"
          ? g.coordinates
          : g.type === "MultiLineString"
            ? g.coordinates[0]
            : null;
      const xy =
        g.type === "Point"
          ? g.coordinates
          : line?.[Math.floor(line.length / 2)];
      if (!xy || !bounds.contains(xy as XY)) continue;
      nearby.push({
        name,
        aliases,
        kind,
        xy: xy as XY,
        waterId:
          layer !== "place" && typeof f.id === "number" ? f.id : undefined,
      });
    }
  }
  const local = index(nearby),
    global = await globalIndex;
  return (q: string) => [...local(q), ...global(q)];
}

const endpoint =
  import.meta.env.VITE_PHOTON_URL || "https://photon.komoot.io/api/";
const cache = new Map<string, Hit[]>();
type Photon = {
  geometry: { coordinates: XY };
  properties: {
    name: string;
    osm_key: string;
    osm_value: string;
    osm_id: number;
    osm_type: string;
    type: string;
    extent?: number[];
    country?: string;
    countrycode?: string;
    extra?: { wikidata?: string };
    state?: string;
    county?: string;
  };
};
function photon({ geometry, properties: p }: Photon): Hit[] {
  if (!p?.name || !geometry?.coordinates || !valid(geometry.coordinates))
    return [];
  const kind =
    p.osm_key === "mountain_pass"
      ? "pass"
      : p.osm_value === "administrative"
        ? p.type === "other"
          ? "administrative"
          : p.type
        : p.osm_value;
  if (
    !kind ||
    (p.osm_key === "natural" &&
      ![
        "peak",
        "volcano",
        "water",
        "bay",
        "sea",
        "saddle",
        "glacier",
        "mountain_range",
        "cape",
        "peninsula",
        "strait",
        "valley",
        "hill",
        "island",
        "desert",
      ].includes(kind))
  )
    return [];
  if (
    p.osm_key === "waterway" &&
    !["river", "stream", "waterfall", "canal"].includes(kind)
  )
    return [];
  const h: Hit = {
    kind,
    name: p.name,
    xy: geometry.coordinates,
    id: p.osm_type + p.osm_id,
    countryCode: p.countrycode?.toUpperCase(),
    qid: p.extra?.wikidata,
    linked:
      p.osm_type === "N"
        ? [
            "n" + p.osm_id,
            "place:" + (p.osm_id * 10 + 1),
            "mountain_peak:" + (p.osm_id * 10 + 1),
          ]
        : undefined,
    region: [
      ...new Set(
        [p.county, p.state, p.country].filter((v) => v && v !== p.name),
      ),
    ].join(", "),
  };
  if (p.extent && areas[kind]) {
    const [w, n, e, s] = p.extent;
    if (valid([w, s]) && valid([e, n]) && w < e && s < n)
      h.bounds = [w, s, e, n];
  }
  if (
    ["water", "lake", "reservoir", "river"].includes(kind) &&
    ["R", "W"].includes(p.osm_type)
  )
    h.waterId = p.osm_id * 10 + (p.osm_type === "R" ? 3 : 2);
  return [h];
}
type Place = {
  name: string;
  longitude: number;
  latitude: number;
  country: string;
  admin1: string;
  feature_code: string;
  country_code?: string;
  id: number;
};
function geonames(p: Place): Hit[] {
  const code = p.feature_code ?? "";
  const kind = code.startsWith("PCL")
    ? "country"
    : code.startsWith("ADM")
      ? "region"
      : code.startsWith("PPL")
        ? "place"
        : (
            {
              MT: "peak",
              PK: "peak",
              MTS: "range",
              VLC: "volcano",
              PASS: "pass",
              FLLS: "fall",
              LK: "lake",
              RSV: "reservoir",
              STM: "river",
              SEA: "sea",
            } as Record<string, string>
          )[code];
  const xy: XY = [p.longitude, p.latitude];
  return kind && p.name && valid(xy)
    ? [
        {
          kind,
          xy,
          name: p.name,
          id: "g" + p.id,
          countryCode: p.country_code,
          region: [p.admin1, p.country].filter(Boolean).join(", "),
        },
      ]
    : [];
}
export async function remote(q: string, signal: AbortSignal, explicit = false) {
  const url = new URL(
    explicit ? "https://geocoding-api.open-meteo.com/v1/search" : endpoint,
    location.href,
  );
  url.searchParams.set(explicit ? "name" : "q", q);
  url.searchParams.set(explicit ? "count" : "limit", "16");
  url.searchParams.set(explicit ? "language" : "lang", "en");
  if (!explicit)
    for (const tag of [
      "place",
      "natural",
      "boundary:administrative",
      "waterway",
      "mountain_pass",
      "landuse:reservoir",
    ])
      url.searchParams.append("osm_tag", tag);
  const id = url.href;
  if (cache.has(id)) return cache.get(id)!;
  const res = await fetch(url, { signal });
  if (!res.ok) throw Error("Search unavailable");
  const json = await res.json();
  const hits: Hit[] = explicit
    ? (json.results ?? []).flatMap(geonames)
    : json.features.flatMap(photon);
  signal.throwIfAborted();
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(id, hits);
  return hits;
}
export function rank(q: string, rows: Hit[], center: gl.LngLat) {
  const term = key(q);
  const prominent: Record<string, number> = {
    capital: 17,
    country: 14,
    city: 11,
    peak: 10,
    volcano: 10,
    waterfall: 9,
    fall: 9,
    place: 7,
    town: 5,
    metro: 4,
  };
  const sorted = rows
    .map((h, i) => {
      const words = [h.name, ...(h.aliases ?? [])].map(key);
      const score =
        (words.includes(term)
          ? 100
          : words.some((w) => w.startsWith(term))
            ? 50
            : 0) +
        (h.iso || h.lines || h.id?.startsWith("lake-") ? 18 : 0) +
        (prominent[h.kind] ?? 0) +
        (h.native ? 5 : 0) +
        (h.kind === "peak" && h.id?.startsWith("g") ? 5 : 0) +
        (h.region ? 2 : 0) +
        (h.bounds ? 2 : 0) +
        6 / (1 + center.distanceTo(gl.LngLat.convert(h.xy)) / 80000) -
        Math.min(i, 50) * 0.03;
      return { h, score };
    })
    .sort((a, b) => b.score - a.score);
  const out: Hit[] = [];
  for (const { h } of sorted) {
    const match = out.find((r) => {
      if (
        (r.id && r.id === h.id) ||
        (r.waterId != null &&
          r.waterId === h.waterId &&
          group(r.kind) === group(h.kind))
      )
        return true;
      if (group(r.kind) !== group(h.kind) || !sameName(r, h)) return false;
      const box = r.bounds;
      if (
        box &&
        ["river", "water", "country"].includes(group(r.kind).toLowerCase()) &&
        h.xy[0] >= box[0] &&
        h.xy[0] <= box[2] &&
        h.xy[1] >= box[1] &&
        h.xy[1] <= box[3]
      )
        return true;
      return (
        gl.LngLat.convert(r.xy).distanceTo(gl.LngLat.convert(h.xy)) <
        (settlements.has(h.kind) ? (h.kind === "metro" ? 5000 : 1800) : 250)
      );
    });
    if (!match && out.length < 8) out.push({ ...h });
    else if (match && !match.lines && !match.iso) {
      match.region ||= h.region;
      // Keep aliases across records only when an identifier agrees.
      if (match.id && match.id === h.id) {
        match.aliases = [
          ...new Set([...(match.aliases ?? []), ...(h.aliases ?? []), h.name]),
        ];
        match.countryCode ??= h.countryCode;
        match.qid ??= h.qid;
      }
    }
  }
  return out;
}
export function unambiguous(q: string, hits: Hit[]) {
  const exact = hits.filter((h) =>
    [h.name, ...(h.aliases ?? [])].some((n) => key(n) === key(q)),
  );
  return exact.length === 1 ? exact[0] : undefined;
}
