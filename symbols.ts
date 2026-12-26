import type { SymbolLayerSpecification } from "maplibre-gl";

const bands: [number, string, number][] = [
  [1e6, "1,000,000+", 11],
  [500000, "500,000–999,999", 11],
  [100000, "100,000–499,999", 9],
  [10000, "10,000–99,999", 7],
  [1000, "1,000–9,999", 5],
  [1, "Below 1,000", 3],
  [0, "Unknown population", 5],
];
export const settlement = (population: number | null, capital: boolean) =>
  (capital ? "capital" : "pop") +
  bands.findIndex(([min]) => (population || 0) >= min);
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
bands.forEach(([, title, size], i) => {
  for (const capital of [false, true]) {
    draw(
      (capital ? "capital" : "pop") + i,
      capital ? "" : title,
      (c) => {
        if (capital) {
          c.lineWidth = 3.5;
          c.strokeRect(-9, -9, 18, 18);
          c.strokeStyle = ink;
          c.lineWidth = 1.6;
          c.strokeRect(-9, -9, 18, 18);
        }
        c.strokeStyle = "#fffced";
        c.lineWidth = 2.4;
        if (i === 0) c.rect(-size / 2, -size / 2, size, size);
        else c.arc(0, 0, size / 2, 0, Math.PI * 2);
        c.stroke();
        if (i === bands.length - 1) {
          c.fillStyle = "#fffced";
          c.strokeStyle = ink;
          c.lineWidth = 1.3;
          c.stroke();
        }
        c.fill();
      },
    );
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
  return {
    id,
    type: "symbol",
    source: "gazetteer",
    filter: ["==", "layer", id],
    layout: {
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
            "text-offset": [0, capital ? 0.85 : 0.62],
          }),
      "text-field": ["get", "caption"],
      "text-font": [
        capital
          ? "Noto Sans Bold"
          : region
            ? "Noto Sans Italic"
            : "Noto Sans Regular",
      ],
      "text-letter-spacing": region ? 0.19 : 0.02,
      "text-transform": region ? "uppercase" : "none",
      "text-size": capital ? 15 : id === "cities" || region ? 13 : 11,
      "symbol-sort-key": ["get", "order"],
      "text-padding": 3,
    },
    paint: {
      "text-color": water
        ? "#145985"
        : ["regions", "peaks", "passes", "volcanoes"].includes(id)
          ? "#593626"
          : "#24312c",
      "text-halo-color": "rgba(255,253,236,.94)",
      "text-halo-width": 1.35,
    },
  };
});
