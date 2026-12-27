import type { Map as Atlas, MapGeoJSONFeature } from "maplibre-gl";
import type { Position } from "geojson";
import { feature, neighbors } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import {
  contains,
  displayName,
  read,
  select,
  regions,
  type Part,
} from "./boundaries";

type Bounds = [number, number, number, number];
type Catalogue = {
  countries: [string, string, string, Bounds[]][];
  tiles: Record<string, Bounds[]>;
  metadata: Record<string, [string, string, number]>;
};
export type Track = {
  rank: number;
  sources: string[];
  points: Position[];
  required?: string[];
};
export function diagnostics() {
  return {
    visible: 0,
    levels: [] as number[],
    countries: [] as string[],
    requested: [] as string[],
    loaded: [] as string[],
    unavailable: [] as string[],
    failed: [] as string[],
    names: 0,
    anchors: 0,
    partial: [] as string[],
    rendered: [] as string[][],
    rejected: {} as Record<string, number>,
  };
}
export type Trace = ReturnType<typeof diagnostics>;
export function reject(d: Trace, reason: string) {
  d.rejected[reason] = (d.rejected[reason] ?? 0) + 1;
}
let catalogue: Catalogue | undefined;
async function world() {
  if (!catalogue) {
    const r = await fetch("/admin/world/index.json");
    if (!r.ok) throw Error("World coverage index " + r.status);
    catalogue = await r.json();
  }
  return catalogue!;
}

// OSM levels are priorities. Only try owner datasets with corresponding
// administrative depth. Region overrides take precedence over defaults.
const priorities: Record<number, number[]> = {
  3: [1],
  4: [1],
  5: [2, 1],
  6: [2],
  7: [3],
  8: [3, 4],
  9: [4],
  10: [4, 5],
  11: [5],
};
const thresholds = [7, 7, 9, 11, 13, 14];
export async function plan(m: Atlas, features: MapGeoJSONFeature[], d: Trace) {
  const b = m.getBounds(),
    z = m.getZoom();
  const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const intersects = ([x, y, X, Y]: Bounds) =>
    y <= n && Y >= s && Math.ceil((w - X) / 360) <= Math.floor((e - x) / 360);
  const [catalog, existing] = await Promise.all([
    world(),
    select("polygon", 0, w, s, e, n),
  ]);
  const aliases = new Map<string, string>();
  const national = new Set<string>();
  const files = new Map<string, string[]>();
  const nationalKey = (iso: string) => "countries/" + iso;
  for (const [iso, two, three, boxes] of catalog.countries) {
    for (const code of [two, three, iso])
      if (/^[A-Z]{2,3}$/.test(code)) aliases.set(code, iso);
    if (boxes.some(intersects)) national.add(iso);
  }
  for (const [key] of existing) {
    const layer = key.slice(0, 4);
    files.set(layer, [...(files.get(layer) ?? []), key]);
  }
  for (const [key, boxes] of Object.entries(catalog.tiles)) {
    const paths = boxes.flatMap((box, i) =>
      intersects(box) ? ["world/" + key + "_" + i] : [],
    );
    if (paths.length && !files.has(key)) files.set(key, paths);
  }
  // Include territories from polygon coverage even if their code differs
  // between the national and the regional datasets.
  const isos = new Set([...files.keys()].map((k) => k.slice(0, 3)));
  d.countries = [...new Set([...isos, ...national])];
  d.visible = features.length;
  d.levels = [
    ...new Set(
      features.map((f) => f.properties.admin_level ?? f.properties.level),
    ),
  ];
  const lines: Track[] = [];
  const seen = new Set<string>();
  const missing = new Set<string>();
  for (const f of features) {
    const g = f.geometry,
      p = f.properties;
    if (g.type !== "MultiLineString" && g.type !== "LineString") continue;
    if (p.disputed === 1 || p.maritime === 1) {
      reject(d, "disputed or maritime");
      continue;
    }
    const parts = g.type === "LineString" ? [g.coordinates] : g.coordinates;
    const add = (rank: number, sources: string[], required?: string[]) => {
      if (z < thresholds[rank]) {
        reject(d, "below label zoom");
        return;
      }
      for (const points of parts) {
        // Buffered adjacent tiles can return the exact same run in reverse.
        const a = points[0].join(),
          b = points[points.length - 1].join();
        const key = [
          rank,
          ...sources,
          ...[a, b].sort(),
          points.length,
          points[Math.floor(points.length / 2)].join(),
        ].join("|");
        if (seen.has(key)) {
          reject(d, "tile duplicate");
          continue;
        }
        seen.add(key);
        lines.push({ rank, sources, points, required });
      }
    };
    if (f.source === "divisions") {
      add(p.level, ["LKA" + p.level]);
      continue;
    }
    if (p.admin_level === 2) {
      const codes = [p.adm0_l, p.adm0_r]
        .filter(Boolean)
        .map((code) => aliases.get(String(code).toUpperCase()));
      if (
        codes.some((c) => !c) ||
        (codes.length === 2 && codes[0] === codes[1])
      ) {
        reject(d, "unknown or conflicting national codes");
        continue;
      }
      const required = codes as string[];
      const candidates =
        codes.length === 2
          ? required
          : [...new Set([...required, ...national])];
      if (candidates.length < 2) {
        reject(d, "no national neighbour");
        continue;
      }
      for (const c of candidates) files.set(nationalKey(c), [nationalKey(c)]);
      add(0, candidates.map(nationalKey), required);
      continue;
    }
    for (const iso of isos) {
      const config = regions[iso];
      const primary = config
        ? config.osm.indexOf(p.admin_level) + 1
        : undefined;
      const ranks = primary ? [primary] : (priorities[p.admin_level] ?? []);
      if (!ranks.length) reject(d, "unmapped administrative priority");
      // A first-order border may also divide two second-order units.
      // Keep the prominent pair first, then validate the child pair independently.
      const eligible = new Set(ranks);
      if (ranks[0] === 1 && z >= 9) eligible.add(2);
      // Some two-tier datasets end at municipalities. Only consider that
      // layer on local lines if its declared type matches and no ADM3 exists.
      const unit = catalog.metadata[iso + 2]?.[0]?.trim();
      if (
        p.admin_level === 8 &&
        z >= thresholds[3] &&
        !primary &&
        !catalog.metadata[iso + 3] &&
        unit &&
        /^(municipalit(y|ies)|municipios?)$/i.test(unit)
      )
        eligible.add(2);
      for (const rank of eligible) {
        const key = iso + rank;
        const meta = catalog.metadata[key];
        if (!files.has(key)) {
          if (z >= thresholds[rank])
            missing.add(
              key +
                " " +
                (catalog.tiles[key]
                  ? "outside shard extent"
                  : (meta?.[1] ?? "no layer")),
            );
          continue;
        }
        // Some releases repeat an administrative unit under two ADM numbers.
        // Do not present that repeat as an additional, deeper hierarchy.
        const parent = catalog.metadata[iso + (rank - 1)];
        if (
          meta?.[0] &&
          parent &&
          meta[0] === parent[0] &&
          meta[2] === parent[2]
        ) {
          reject(d, "repeated administrative layer");
          continue;
        }
        if (meta?.[1].startsWith("partial") && !d.partial.includes(key))
          d.partial.push(key);
        add(rank, [key]);
      }
    }
  }
  d.unavailable = [...missing];
  return { lines, files };
}

type Units = GeometryCollection<{ name: string }>;
type Tile = Topology<{ units: Units }>;
const decoded = new WeakMap<Tile, { parts: Part[]; pairs: Set<string> }>();
export function edgeKey(a: string, b: string) {
  return [a, b].sort().join("|");
}
export async function loadShard(key: string) {
  if (!key.startsWith("world/"))
    return { parts: await read<Part[]>(key), pairs: undefined };
  const t = await read<Tile>(key);
  const known = decoded.get(t);
  if (known) return known;
  const units = t.objects.units;
  const shapes = feature(t, units).features;
  if (shapes.some((f) => f.id == null || !f.properties))
    throw Error("Missing topology owners: " + key);
  const parts: Part[] = [];
  const pairs = new Set<string>();
  const links = neighbors(units.geometries);
  for (const [i, f] of shapes.entries()) {
    if (f.geometry.type !== "Polygon" || f.id == null) continue;
    const id = String(f.id);
    parts.push([f.properties.name, f.geometry, id]);
    for (const j of links[i])
      if (j > i) pairs.add(edgeKey(id, String(shapes[j].id)));
  }
  const entry = { parts, pairs };
  decoded.set(t, entry);
  return entry;
}

type RegionalMetadata = {
  boundaryISO: string;
  boundaryType: string;
  boundaryCanonical: string;
  admUnitCount: string;
};
let regionalSources: Promise<RegionalMetadata[]> | undefined;
// Point inspection uses all intersecting polygon levels, independently of line visibility.
export async function hierarchy(
  { lng, lat }: { lng: number; lat: number },
  signal?: AbortSignal,
) {
  const catalog = await world();
  const covers = ([w, s, e, n]: Bounds) =>
    lng >= w && lng <= e && lat >= s && lat <= n;
  async function owners(paths: string[]) {
    const matches = new Map<string, string>();
    for (const path of paths) {
      signal?.throwIfAborted();
      const { parts } = await loadShard(path);
      for (const [name, polygon, id] of parts) {
        if (!name || !contains(polygon, lng, lat)) continue;
        // Do not choose an arbitrary owner on a shared edge.
        if (
          ![
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ].every(([x, y]) => contains(polygon, lng + x * 1e-8, lat + y * 1e-8))
        )
          return;
        matches.set(id, name);
      }
    }
    if (matches.size === 1) return displayName([...matches.values()][0]);
  }
  const candidates = catalog.countries.filter((row) => row[3].some(covers));
  const hits = (
    await Promise.all(
      candidates.map(async ([iso, code]) => {
        const name = await owners(["countries/" + iso]);
        return name ? { iso, code, name } : null;
      }),
    )
  ).filter((c) => !!c);
  if (hits.length !== 1) return;
  const { iso, code, name } = hits[0];
  const regional = regions[iso];
  const original = await select("polygon", 0, lng, lat, lng, lat).catch(
    () => [],
  );
  const units = [{ type: "Country", name: regional?.country || name }];
  for (let level = 1; level <= 5; level++) {
    signal?.throwIfAborted();
    const key = iso + level,
      meta = catalog.metadata[key],
      prev = catalog.metadata[iso + (level - 1)];
    if (meta?.[0] && meta[0] === prev?.[0] && meta[2] === prev[2]) continue;
    // The global catalogue omits levels packaged in the original regional index.
    if (meta?.[0] && !prev && regional?.units[level - 2]) {
      const sources = await (regionalSources ??= fetch("/admin/sources.json")
        .then((r) => r.json() as Promise<RegionalMetadata[]>)
        .catch(() => {
          regionalSources = undefined;
          return [];
        }));
      if (
        sources.some(
          (row) =>
            row.boundaryISO === iso &&
            row.boundaryType === "ADM" + (level - 1) &&
            row.boundaryCanonical === meta[0] &&
            Number(row.admUnitCount) === meta[2],
        )
      )
        continue;
    }
    const local = original
      .filter(([id]) => id.startsWith(key))
      .map(([id]) => id);
    const paths = local.length
      ? local
      : (catalog.tiles[key] ?? []).flatMap((b, i) =>
          covers(b) ? ["world/" + key + "_" + i] : [],
        );
    if (!paths.length) continue;
    const unit = await owners(paths).catch(() => undefined);
    if (!unit || /^(unknown|null|nan|not available)$/i.test(unit)) continue;
    const label = regional?.units[level - 1] || meta?.[0]?.trim();
    const type =
      label &&
      label.length < 36 &&
      label.replace(/[’']/g, "") !== name.replace(/[’']/g, "") &&
      !/[,;/]|unknown|not specified|^adm\d/i.test(label)
        ? label
        : "ADM " + level;
    units.push({ type, name: unit });
  }
  return {
    country: units[0].name,
    code: /^[A-Z]{2}$/.test(code) ? code : iso,
    units,
  };
}
