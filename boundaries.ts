import type {
  Map as Atlas,
  LayerSpecification,
  GeoJSONSource,
  ExpressionSpecification,
  LngLat,
} from "maplibre-gl";
import type { Feature, Polygon, Position } from "geojson";

// OSM levels are cartographic priorities, not gbOpen ADM identifiers.
// No country key is present on most inland OpenMapTiles lines.
export const lineKey = [
  { label: "Country", color: "#514841", width: 2.25, dash: [] },
  { label: "First level", color: "#605953", width: 1.8, dash: [9, 3] },
  { label: "Second level", color: "#625d58", width: 1.4, dash: [3, 2] },
  { label: "Local", color: "#585653", width: 1.2, dash: [0.55, 3] },
  { label: "Disputed", color: "#86505a", width: 1.8, dash: [6, 2, 1, 2] },
];
const defaults = [
  { levels: [2], start: 3, rank: 0 },
  { levels: [3, 4], start: 5, rank: 1 },
  { levels: [5, 6], start: 9, rank: 2 },
  { levels: [7, 8], start: 10, rank: 3 },
  { levels: [9, 10, 11], start: 12, rank: 3 },
];
export const regions: Record<
  string,
  { country: string; units: string[]; zoom: number[]; osm: number[] }
> = {
  LKA: {
    country: "Sri Lanka",
    units: [
      "Province",
      "District",
      "Divisional Secretariat",
      "Grama Niladhari",
    ],
    zoom: [5, 9, 10, 12],
    osm: [4, 5],
  },
  GBR: {
    country: "United Kingdom",
    units: ["Country", "Local authority"],
    zoom: [5, 9],
    osm: [4, 6],
  },
  USA: {
    country: "United States",
    units: ["State or territory", "County equivalent"],
    zoom: [5, 9],
    osm: [4, 6],
  },
};
// Limit the local replacement to the island, keeping southern India in OSM.
const island: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [79.32, 5.7],
      [82.1, 5.7],
      [82.1, 10.05],
      [79.85, 10.05],
      [79.42, 9.23],
      [79.32, 8.9],
      [79.32, 5.7],
    ],
  ],
};
// Generate the native style filters from the same country policy used for
// adjacency. Mainland UK and US have the default priorities for 4 and 6.
// Where a country replaces local OSM linework, the scope is explicit.
const tiers = defaults.map((tier) => {
  const standard = tier.levels;
  const local =
    tier.rank === 0 ? [2] : regions.LKA.osm.slice(tier.rank - 1, tier.rank);
  const matches = (values: number[]): ExpressionSpecification =>
    values.length
      ? ["in", ["get", "admin_level"], ["literal", values]]
      : ["==", 1, 0];
  const filter: ExpressionSpecification =
    tier.rank === 0
      ? matches(standard)
      : ["case", ["within", island], matches(local), matches(standard)];
  return { ...tier, filter };
});
function fade(start: number, max: number): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], start, 0, start + 1, max];
}
const ink = "#614556";
function stroke(rank: number, start: number, disputed = false) {
  const { color, width, dash } = lineKey[disputed ? 4 : Math.min(3, rank)];
  const weight = rank > 3 ? 0.82 : 1;
  return {
    "line-color": color,
    "line-opacity": fade(
      start,
      disputed ? 0.9 : [0.9, 0.82, 0.78, 0.7, 0.59][rank],
    ),
    "line-width": [
      "interpolate",
      ["linear"],
      ["zoom"],
      start,
      width * 0.68,
      start + 3,
      width * weight,
      17,
      width * weight * 1.18,
    ] as ExpressionSpecification,
    ...(dash.length ? { "line-dasharray": dash } : {}),
  };
}
// OpenMapTiles assigns coincident ways the minimum admin_level. Partition
// by that field and dispute status, and keep the island replacement exclusive.
export const borders: LayerSpecification[] = tiers.flatMap(
  ({ filter, start, rank }, i) =>
    [false, true].map(
      (disputed): LayerSpecification => ({
        id: "boundary-" + i + (disputed ? "-disputed" : ""),
        type: "line",
        source: "atlas",
        "source-layer": "boundary",
        minzoom: start,
        filter: [
          "all",
          ["==", ["geometry-type"], "LineString"],
          filter,
          ["!=", ["get", "maritime"], 1],
          [disputed ? "==" : "!=", ["get", "disputed"], 1],
        ],
        layout: {
          "line-cap": rank === 3 && !disputed ? "round" : "butt",
          "line-join": "round",
        },
        paint: stroke(rank, start, disputed),
      }),
    ),
);
for (const level of [3, 4]) {
  const start = regions.LKA.zoom[level - 1] - 0.25;
  borders.push({
    id: "local-" + level,
    type: "line",
    source: "divisions",
    minzoom: start,
    filter: ["==", "level", level],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: stroke(level, start),
  });
}
borders.reverse();
export const names: LayerSpecification[] = [4, 3, 2, 1].map(
  (level): LayerSpecification => ({
    id: "division-name-" + level,
    type: "symbol",
    source: "divisionNames",
    filter: ["==", "level", level],
    layout: {
      visibility: "none",
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Regular"],
      "text-size": 15 - level,
      "text-letter-spacing": 0.07,
      "text-padding": 6,
      "text-variable-anchor": ["center", "top", "bottom", "left", "right"],
      "text-radial-offset": 0.4,
      "text-transform": level === 1 ? "uppercase" : "none",
    },
    paint: {
      "text-color": ink,
      "text-halo-width": 1.3,
      "text-halo-color": "rgba(255,253,235,.85)",
      "text-opacity": fade([0, 5, 9, 10, 12][level], 0.9),
    },
  }),
);
export const attribution =
  '<a href="/admin/credits.html" target="_blank">geoBoundaries · sources</a>';
type Entry = [string, string, number, number, number, number];
let manifest: Entry[] | undefined;
const cache = new Map<string, unknown>();
const pending = new Map<string, Promise<unknown>>();
export async function read<T>(key: string): Promise<T> {
  if (!pending.has(key)) {
    pending.set(
      key,
      load(key).finally(() => pending.delete(key)),
    );
  }
  return pending.get(key) as Promise<T>;
}
async function load<T>(key: string): Promise<T> {
  if (cache.has(key)) return cache.get(key) as T;
  const url = "/admin/" + key + ".json.gz";
  // A failed tile arriving after MapLibre's idle event otherwise stays
  // missing until another interaction. Share one retry via pending.
  let res = await fetch(url).catch((error: unknown) => {
    if (error instanceof TypeError) return undefined;
    throw error;
  });
  if (!res || res.status === 408 || res.status >= 500) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    res = await fetch(url, { cache: "reload" });
  }
  if (!res.ok || !res.body) throw Error(key);
  // Vite sends Content-Encoding: gzip, while plain static hosts may serve raw bytes.
  const bytes = new Uint8Array(await res.arrayBuffer());
  const parsed =
    bytes[0] === 31 && bytes[1] === 139
      ? await new Response(
          new Blob([bytes])
            .stream()
            .pipeThrough(new DecompressionStream("gzip")),
        ).json()
      : JSON.parse(new TextDecoder().decode(bytes));
  if (cache.size >= 20) cache.delete(cache.keys().next().value!);
  cache.set(key, parsed);
  return parsed;
}
export async function select(
  kind: string,
  z: number,
  w: number,
  s: number,
  e: number,
  n: number,
) {
  if (!manifest) {
    const response = await fetch("/admin/index.json");
    if (!response.ok) throw Error("Index unavailable");
    manifest = (await response.json()) as Entry[];
  }
  return manifest.filter(
    ([key, type, x, y, X, Y]) =>
      type === kind &&
      (kind === "polygon" ||
        z >=
          regions[key.slice(0, 3)].zoom[+key[3] - 1] -
            (kind === "line" ? 0.25 : 0)) &&
      y <= n &&
      Y >= s &&
      Math.ceil((w - X) / 360) <= Math.floor((e - x) / 360),
  );
}
export function connectBoundaries(m: Atlas, notice: (s: string) => void) {
  let generation = 0;
  const previous: Record<string, string> = {};
  async function update() {
    const token = ++generation;
    const b = m.getBounds(),
      z = m.getZoom();
    const enabled = (id: string) =>
      m.getLayoutProperty(id, "visibility") !== "none";
    try {
      notice("");
      await Promise.all(
        ["line", "name"].map(async (kind) => {
          const lines = kind === "line";
          const source = lines ? "divisions" : "divisionNames";
          const active = lines
            ? enabled("local-3") && z >= 9.75
            : enabled("division-name-1") && z >= 5;
          const entries = active
            ? await select(
                kind,
                z,
                b.getWest(),
                b.getSouth(),
                b.getEast(),
                b.getNorth(),
              )
            : [];
          if (token !== generation) return;
          const signature = entries.map((a) => a[0]).join();
          if (signature === (previous[source] ?? "")) return;
          if (entries.length) notice("Loading boundaries…");
          const groups = await Promise.all(
            entries.map(async ([key]) => {
              const level = +key[3];
              if (lines) {
                const coordinates = await read<Position[][]>(key);
                return [
                  {
                    type: "Feature",
                    properties: { level },
                    geometry: { type: "MultiLineString", coordinates },
                  } as Feature,
                ];
              }
              const points = await read<[string, number, number][]>(key);
              return points.map(
                ([name, x, y]): Feature => ({
                  type: "Feature",
                  properties: { name: displayName(name), level },
                  geometry: { type: "Point", coordinates: [x, y] },
                }),
              );
            }),
          );
          if (token !== generation) return;
          m.getSource<GeoJSONSource>(source)?.setData({
            type: "FeatureCollection",
            features: groups.flat(),
          });
          previous[source] = signature;
        }),
      );
      if (token === generation) notice("");
    } catch (error) {
      console.error(error);
      if (token === generation) notice("Boundary data unavailable. Retry");
    }
  }
  m.on("load", update);
  m.on("moveend", update);
  m.on("remove", () => {
    generation++;
  });
  return update;
}
function inRing(x: number, y: number, ring: Position[]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = ring[i - 1],
      [c, d] = ring[i];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside;
  }
  return inside;
}
export function displayName(name: string) {
  return name === "Galle4Gravets" ? "Galle Four Gravets" : name;
}
export type Part = [string, Polygon, string];
export function contains(g: Polygon, lng: number, lat: number) {
  return (
    inRing(lng, lat, g.coordinates[0]) &&
    !g.coordinates.slice(1).some((r) => inRing(lng, lat, r))
  );
}
export async function hierarchy({ lng, lat }: LngLat) {
  const entries = await select("polygon", 0, lng, lat, lng, lat);
  const hits = await Promise.all(
    entries.map(async ([key]) => {
      const parts = await read<Part[]>(key);
      const match = parts.find(([, g]) => contains(g, lng, lat));
      if (match)
        return { iso: key.slice(0, 3), level: +key[3], name: match[0] };
    }),
  );
  const found = hits.filter((h) => !!h).sort((a, b) => a.level - b.level);
  if (!found.length) return "";
  const region = regions[found[0].iso];
  return [
    region.country,
    ...found
      .filter(
        (h, i) => h.iso === found[0].iso && h.level !== found[i - 1]?.level,
      )
      .map(
        (h) =>
          displayName(h.name) +
          (h.level > 2 ? " (" + region.units[h.level - 1] + ")" : ""),
      ),
  ].join("\n");
}
