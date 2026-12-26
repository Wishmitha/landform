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
const tiers = [
  { levels: [2], start: 3, width: 1.65, opacity: 0.82 },
  { levels: [3, 4], start: 5, width: 1.25, opacity: 0.72 },
  { levels: [5, 6], start: 9, width: 1.05, opacity: 0.64 },
  { levels: [7, 8], start: 10, width: 0.88, opacity: 0.56 },
  { levels: [9, 10, 11], start: 12, width: 0.72, opacity: 0.48 },
];
const regions: Record<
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
function fade(start: number, max: number): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], start, 0, start + 1, max];
}
const ink = "#614556";
export const borders: LayerSpecification[] = tiers.flatMap(
  ({ levels, start, width, opacity }, i) =>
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
          ["in", ["get", "admin_level"], ["literal", levels]],
          ["!=", ["get", "maritime"], 1],
          [disputed ? "==" : "!=", ["get", "disputed"], 1],
          [
            "any",
            [
              "in",
              ["get", "admin_level"],
              ["literal", [2, ...regions.LKA.osm]],
            ],
            ["!", ["within", island]],
          ],
        ],
        paint: {
          "line-color": ink,
          "line-opacity": fade(start, opacity),
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            start,
            width * 0.65,
            start + 3,
            width,
          ],
          ...(disputed ? { "line-dasharray": [3, 2] } : {}),
        },
      }),
    ),
);
for (const level of [3, 4]) {
  const start = regions.LKA.zoom[level - 1];
  borders.push({
    id: "local-" + level,
    type: "line",
    source: "divisions",
    minzoom: start - 0.25,
    filter: ["==", "level", level],
    paint: {
      "line-color": ink,
      "line-opacity": fade(start - 0.25, level === 3 ? 0.61 : 0.5),
      "line-width": level === 3 ? 0.98 : 0.73,
    },
  });
}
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
async function read<T>(key: string): Promise<T> {
  if (cache.has(key)) return cache.get(key) as T;
  const res = await fetch("/admin/" + key + ".json.gz");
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
async function select(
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
function displayName(name: string) {
  return name === "Galle4Gravets" ? "Galle Four Gravets" : name;
}
export async function hierarchy({ lng, lat }: LngLat) {
  const entries = await select("polygon", 0, lng, lat, lng, lat);
  const hits = await Promise.all(
    entries.map(async ([key]) => {
      const parts = await read<[string, Polygon][]>(key);
      const match = parts.find(
        ([, g]) =>
          inRing(lng, lat, g.coordinates[0]) &&
          !g.coordinates.slice(1).some((r) => inRing(lng, lat, r)),
      );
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
