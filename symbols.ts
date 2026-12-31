import type { SymbolLayerSpecification } from "maplibre-gl";

const serif = "Noto Serif Bold",
  regular = "Noto Sans Regular",
  italic = "Noto Sans Italic";
const bands = [
  {
    min: 1e6,
    title: "1,000,000+",
    diameter: 14,
    line: 1.4,
    centre: 9,
    font: serif,
    size: 17,
  },
  {
    min: 500000,
    title: "500,000–999,999",
    diameter: 12,
    line: 1.6,
    centre: 6.5,
    font: serif,
    size: 16,
  },
  {
    min: 100000,
    title: "100,000–499,999",
    diameter: 10,
    line: 1.4,
    centre: 5,
    font: serif,
    size: 14,
  },
  {
    min: 10000,
    title: "10,000–99,999",
    diameter: 8,
    line: 1.2,
    centre: 3.4,
    font: regular,
    size: 13,
  },
  {
    min: 1000,
    title: "1,000–9,999",
    diameter: 6,
    line: 1.1,
    centre: 0,
    font: italic,
    size: 12,
  },
  {
    min: 1,
    title: "Below 1,000",
    diameter: 4,
    line: 0.9,
    centre: 0,
    font: regular,
    size: 11,
  },
  {
    min: 0,
    title: "Unknown population",
    diameter: 5,
    line: 1,
    centre: 0,
    font: regular,
    size: 11,
  },
];
const capitalType = { font: serif, size: 17 };
export const settlement = (population: number | null, capital: boolean) =>
  (capital ? "capital" : "pop") +
  bands.findIndex((b) => (population ?? 0) >= b.min);

// Only redirect the settlement serif stack. Keep the existing glyph service for other scripts.
const ranges = new Set([0, 256, 512, 768, 1024, 7680, 7936, 8192]);
export function settlementGlyphs(url: string) {
  const match = url.match(
    /\/fonts\/Noto(?:%20| )Serif(?:%20| )Bold\/(\d+)-\d+\.pbf$/,
  );
  if (!match) return { url };
  return {
    url: ranges.has(+match[1])
      ? new URL("/serif/" + url.split("/").pop(), location.href).href
      : url.replace("Serif", "Sans"),
  };
}
export function legendType(id: string) {
  const capital = id.startsWith("capital");
  const type = capital ? capitalType : bands[Number(id.slice(3))];
  if (!type || (!capital && !id.startsWith("pop"))) return;
  return {
    color: ink,
    fontSize: type.size,
    fontFamily:
      type.font === serif
        ? '"Noto Serif", Georgia, serif'
        : '"Noto Sans", system-ui, sans-serif',
    fontWeight: type.font === serif ? 700 : 400,
    fontStyle: type.font === italic ? "italic" : "normal",
    textTransform: capital ? ("uppercase" as const) : ("none" as const),
  };
}
const ink = "#332f29";
export const icons = new Map<string, HTMLCanvasElement>();
export const key = new Map<string, string>();
function draw(
  id: string,
  title: string,
  render: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const c = canvas.getContext("2d")!;
  c.scale(2, 2);
  c.translate(12, 12);
  c.strokeStyle = "#fffced";
  c.fillStyle = ink;
  c.lineWidth = 1.4;
  render(c);
  icons.set(id, canvas);
  if (title) key.set(id, title);
}
bands.forEach(({ title, diameter, line, centre }, i) => {
  for (const capital of [false, true]) {
    draw((capital ? "capital" : "pop") + i, capital ? "" : title, (c) => {
      const paper = "#fffced";
      function shape(d: number) {
        c.beginPath();
        if (i === 0) c.rect(-d / 2, -d / 2, d, d);
        else c.arc(0, 0, d / 2, 0, Math.PI * 2);
      }
      shape(diameter);
      c.fillStyle = c.strokeStyle = paper;
      c.lineWidth = 2;
      c.fill();
      c.stroke();
      if (capital) {
        c.fillStyle = "#c62828";
        c.fill();
      }
      shape(diameter - line);
      c.strokeStyle = i === bands.length - 1 ? "#6b6861" : ink;
      c.lineWidth = line;
      c.stroke();
      if (centre) {
        shape(centre);
        c.fillStyle = ink;
        c.fill();
      }
    });
  }
});
key.set("capital2", "National capital");
for (const [id, label, path] of [
  ["peak", "Summit", "M-6 5L0 -6L6 5Z"],
  ["volcano", "Volcano", "M-7 5L-3 -5L0 -2L3 -5L7 5Z"],
  ["pass", "Mountain pass", "M-6 -5Q2 0 -6 5 M6 -5Q-2 0 6 5"],
  [
    "fall",
    "Waterfall",
    "M-7 -5H3Q6 -5 6 -2V4 M-7 -2H0Q2 -2 2 1V7 M-7 1H-4Q-2 1 -2 4V6",
  ],
])
  draw(id, label, (c) => {
    const shape = new Path2D(path);
    c.lineJoin = "round";
    c.lineCap = "round";
    c.lineWidth = 4;
    c.stroke(shape);
    c.fillStyle = c.strokeStyle = id === "fall" ? "#075e99" : "#493128";
    if (id === "peak" || id === "volcano") c.fill(shape);
    else {
      c.lineWidth = 1.8;
      c.stroke(shape);
    }
  });
function settlementLayout(
  capital: boolean,
): SymbolLayerSpecification["layout"] {
  function byBand(
    select: (b: (typeof bands)[number]) => unknown,
  ): import("maplibre-gl").ExpressionSpecification {
    return [
      "match",
      ["get", "icon"],
      ...bands.flatMap((b, i) => ["pop" + i, select(b)]),
      select(bands.at(-1)!),
    ] as unknown as import("maplibre-gl").ExpressionSpecification;
  }
  return {
    "icon-image": ["get", "icon"],
    "icon-padding": 1,
    "text-field": ["get", "caption"],
    "text-font": capital
      ? [capitalType.font]
      : byBand((b) => ["literal", [b.font]]),
    "text-transform": capital ? "uppercase" : "none",
    "text-size": capital ? capitalType.size : byBand((b) => b.size),
    "text-letter-spacing": capital ? 0.045 : 0.01,
    "text-variable-anchor": ["left", "right", "top", "bottom"],
    "text-radial-offset": capital
      ? 0.68
      : byBand((b) => (b.diameter / 2 + 4) / b.size),
    "text-padding": 3,
    "text-optional": false,
    "symbol-sort-key": ["get", "order"],
  };
}
draw("undersea", "Trench / deep · ≈ local grid depth", (c) => {
  const triangle = new Path2D("M-7 -5L0 7L7 -5Z");
  c.fillStyle = "#102e57";
  c.strokeStyle = "#eefaff";
  c.lineWidth = 2;
  c.stroke(triangle);
  c.fill(triangle);
});
export const featureLayers: SymbolLayerSpecification[] = [
  "regions",
  "villages",
  "passes",
  "towns",
  "peaks",
  "volcanoes",
  "falls",
  "cities",
  "capitals",
].map((id) => {
  const region = id === "regions",
    capital = id === "capitals",
    water = id === "falls";
  const place = capital || ["cities", "towns", "villages"].includes(id);
  return {
    id,
    type: "symbol",
    source: "gazetteer",
    filter: ["==", "layer", id],
    layout: place
      ? settlementLayout(capital)
      : {
          ...(region
            ? {}
            : {
                "icon-image": ["get", "icon"],
                "icon-size": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  2,
                  0.75,
                  10,
                  1,
                  16,
                  1.12,
                ],
                "icon-padding": 1,
                "text-optional": !["peaks", "passes"].includes(id),
                "text-anchor": "top",
                "text-offset": [0, 0.62],
              }),
          "text-field": ["get", "caption"],
          "text-font": [region ? "Noto Sans Italic" : "Noto Sans Regular"],
          "text-letter-spacing": region ? 0.19 : 0.02,
          "text-transform": region ? "uppercase" : "none",
          "text-size": region ? 13 : 11,
          "symbol-sort-key": ["get", "order"],
          "text-padding": 3,
        },
    paint: {
      "text-color": water
        ? "#145985"
        : ["regions", "peaks", "passes", "volcanoes"].includes(id)
          ? "#593626"
          : place
            ? ink
            : "#24312c",
      "text-halo-color": "rgba(255,253,236,.94)",
      "text-halo-width": 1.35,
    },
  };
});
