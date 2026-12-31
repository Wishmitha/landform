import { underseaLayer } from "./bathymetry";
import { riverLabel } from "./rivers";
import { featureLayers } from "./symbols";
import { borders, names, attribution } from "./boundaries";
import gl, {
  type StyleSpecification,
  type SymbolLayerSpecification,
  type FilterSpecification,
} from "maplibre-gl";
import contour from "maplibre-contour";

export const heights = [-10, 0, 100, 200, 500, 1000, 2000, 3000, 5000, 8000];
export const colors = [
  "#398576",
  "#62a875",
  "#9dca78",
  "#c7d981",
  "#f1df8d",
  "#e8b668",
  "#bd794c",
  "#8d5941",
  "#aaa49e",
  "#ffffff",
];
const url = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
const dem = new contour.DemSource({
  url,
  encoding: "terrarium",
  maxzoom: 12,
  worker: true,
  sparse: true,
});
dem.setupMaplibre(gl);
export async function elevationTile(
  z: number,
  x: number,
  y: number,
  controller?: AbortController,
) {
  const { data, width, height } = await dem.getDemTile(z, x, y, controller);
  return (u: number, v: number) => {
    const h = data[Math.floor(v * height) * width + Math.floor(u * width)];
    if (!Number.isFinite(h)) throw Error("Missing elevation");
    return Math.round(h);
  };
}
export async function inspect(point: gl.LngLat) {
  const { x, y } = gl.MercatorCoordinate.fromLngLat(point);
  const X = x * 4096,
    Y = y * 4096;
  const read = await elevationTile(12, Math.floor(X), Math.floor(Y));
  return read(X % 1, Y % 1);
}
const font = ["Noto Sans Regular"];
function label(
  id: string,
  sourceLayer: string,
  minzoom: number,
  size: number,
  filter?: FilterSpecification,
  color = "#24312c",
): SymbolLayerSpecification {
  return {
    id,
    type: "symbol",
    source: "atlas",
    "source-layer": sourceLayer,
    minzoom,
    ...(filter ? { filter } : {}),
    layout: {
      "text-field": [
        "coalesce",
        ["get", "name:en"],
        ["get", "name:latin"],
        ["get", "name"],
      ],
      "text-font": id === "seas" ? ["Noto Sans Italic"] : font,
      "text-size": size,
      "text-letter-spacing": id === "countries" ? 0.14 : 0.025,
      "text-transform": id === "countries" ? "uppercase" : "none",
      "symbol-sort-key": ["to-number", ["get", "rank"], 99],
    },
    paint: {
      "text-color": color,
      "text-halo-color": "rgba(255,253,236,.9)",
      "text-halo-width": 1.4,
    },
  };
}
export const groups = {
  Hillshade: ["shade"],
  Bathymetry: ["bathymetry", "undersea"],
  "Administrative borders": borders.map((l) => l.id),
  "Boundary-side labels": [],
  "Subdivision names": names.map((l) => l.id),
  Rivers: ["rivers", "riverNames"],
  "Feature labels": [],
  Peaks: ["peaks"],
  Waterfalls: ["falls"],
  "Volcanoes & passes": ["volcanoes", "passes"],
  "Ranges & deserts": ["regions"],
  Settlements: ["cities", "towns", "villages", "capitals"],
  Contours: ["lines", "altitudes"],
};
export const lakeZoom = 7;
const waterLabels = label(
  "seas",
  "water_name",
  1,
  14,
  ["in", "class", "ocean", "sea", "lake"],
  "#23648b",
);
export const style: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    seafloor: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    },
    lakeLabels: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      maxzoom: 16,
    },
    gazetteer: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      attribution:
        '<a href="/features/credits.html" target="_blank">UN WUP · GeoNames · Natural Earth · Wikidata</a>',
    },
    divisions: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      attribution,
    },
    divisionNames: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    },
    terrain: {
      type: "raster-dem",
      tiles: [url],
      tileSize: 512,
      maxzoom: 12,
      encoding: "terrarium",
      attribution:
        '<a href="https://mapterhorn.com/attribution/">© Mapterhorn</a>',
    },
    atlas: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    contours: {
      type: "vector",
      minzoom: 8,
      maxzoom: 14,
      tiles: [
        dem.contourProtocolUrl({
          thresholds: {
            8: [200, 1000],
            10: [50, 100],
            12: [20, 100],
            14: [10, 50],
          },
          contourLayer: "contours",
          elevationKey: "ele",
          levelKey: "level",
        }),
      ],
    },
  },
  layers: [
    {
      id: "paper",
      type: "background",
      paint: { "background-color": "#a6d4e6" },
    },
    {
      id: "relief",
      type: "color-relief",
      source: "terrain",
      paint: {
        "color-relief-color": [
          "interpolate",
          ["linear"],
          ["elevation"],
          ...heights.flatMap((h, i) => [h, colors[i]]),
        ],
      },
    },
    {
      id: "shade",
      type: "hillshade",
      source: "terrain",
      paint: {
        "hillshade-exaggeration": 0.32,
        "hillshade-shadow-color": "#443629",
      },
    },
    {
      id: "lines",
      type: "line",
      source: "contours",
      "source-layer": "contours",
      layout: { visibility: "none" },
      paint: {
        "line-color": "#68411f",
        "line-opacity": 0.5,
        "line-width": ["match", ["get", "level"], 1, 1, 0.45],
      },
    },
    ...borders,
    {
      id: "water",
      type: "fill",
      source: "atlas",
      "source-layer": "water",
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "ocean",
          "#a6d4e6",
          "#83c4df",
        ],
        "fill-outline-color": "#6aafca",
      },
    },
    {
      id: "rivers",
      type: "line",
      source: "atlas",
      "source-layer": "waterway",
      filter: ["==", "class", "river"],
      paint: {
        "line-color": "#4599c0",
        "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.55, 12, 2],
      },
    },
    ...names,
    {
      id: "altitudes",
      type: "symbol",
      source: "contours",
      "source-layer": "contours",
      filter: ["!=", "ele", 0],
      layout: {
        visibility: "none",
        "symbol-placement": "point",
        "text-padding": 24,
        "text-field": ["concat", ["to-string", ["get", "ele"]], " m"],
        "text-font": font,
        "text-size": 11,
      },
      paint: {
        "text-color": "#724e34",
        "text-halo-color": "#fff7da",
        "text-halo-width": 1,
      },
    },
    {
      ...label(
        "riverNames",
        "waterway",
        8,
        11,
        ["==", "class", "river"],
        "#23648b",
      ),
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 420,
        "text-field": riverLabel,
        "text-font": ["Noto Sans Italic"],
        "text-size": 11,
        "text-letter-spacing": 0.08,
      },
    },
    waterLabels,
    {
      id: "lakeLabels",
      type: "symbol",
      source: "lakeLabels",
      minzoom: lakeZoom,
      layout: { ...waterLabels.layout, "text-max-width": 100 },
      paint: waterLabels.paint,
    },
    underseaLayer,
    ...featureLayers,
    {
      ...label("countries", "place", 0, 13, ["==", "class", "country"]),
      maxzoom: 7,
    },
  ],
};
