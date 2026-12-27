import type {
  Map as Atlas,
  GeoJSONSource,
  FilterSpecification,
} from "maplibre-gl";
import type { Feature, Point } from "geojson";
import { lakeZoom } from "./atlas";
import { featureNames, type Selection } from "./features";
import { atlasTile } from "./nearby";

type Info = ReturnType<typeof featureNames> & {
  sea: boolean;
  reservoir: boolean;
};
const names = new Map<number, Info>();
const parents = new Map<string, Map<number, Info>>();
function remember(id: number, p: Record<string, unknown>) {
  if (!["lake", "sea", "reservoir"].includes(String(p.class))) return;
  const info = featureNames(p);
  if (!info.name) return;
  if (!names.has(id) && names.size >= 512)
    names.delete(names.keys().next().value!);
  const value = {
    ...info,
    sea: p.class === "sea",
    reservoir: p.class === "reservoir" || p.water === "reservoir",
  };
  names.set(id, value);
  return value;
}

// A parent tile can carry the name when the visible fragments do not.
// Only use a sea label when its ID belongs to an actual inland polygon.
export async function lakeName(
  f: Pick<Selection, "x" | "y" | "lakeId">,
  zoom: number,
  signal: AbortSignal,
) {
  const id = f.lakeId!;
  if (names.has(id)) return names.get(id);
  for (const z of [9, 6, 4]) {
    if (z >= zoom) continue;
    signal.throwIfAborted();
    const n = 2 ** z;
    const i = Math.floor(((f.x + 180) * n) / 360),
      j = Math.floor(
        (n * (1 - Math.asinh(Math.tan((f.y * Math.PI) / 180)) / Math.PI)) / 2,
      );
    const key = [z, i, j].join("/");
    let labels = parents.get(key);
    if (!labels) {
      const layer = (await atlasTile(z, i, j, signal)).layers.water_name;
      labels = new Map();
      for (let k = 0; k < (layer?.length ?? 0); k++) {
        const label = layer.feature(k);
        if (label.id == null) continue;
        const info = remember(label.id, label.properties);
        if (info) labels.set(label.id, info);
      }
      if (parents.size >= 32) parents.delete(parents.keys().next().value!);
      parents.set(key, labels);
    }
    const match = labels.get(id);
    if (match) {
      if (names.size >= 512) names.delete(names.keys().next().value!);
      names.set(id, match);
      return match;
    }
  }
}

type Box = { x: number; y: number; w: number; h: number; score: number };
type Body = {
  id: number;
  color: string;
  clipped: boolean;
  box?: Box;
  width: number;
};
// Union clipped tile fragments on a screen-space mask. Each body has its
// own opaque colour. Partially covered shore pixels cannot support text.
function interiors(m: Atlas, inland: Set<number>) {
  const fragments = m.queryRenderedFeatures({
    layers: ["water"],
    filter: ["in", "class", "lake", "reservoir"],
  });
  if (!fragments.length) return [];
  const { clientWidth: w, clientHeight: h } = m.getContainer();
  const step = Math.max(2, Math.ceil(Math.sqrt((w * h) / 450000)));
  const canvas = document.createElement("canvas");
  const W = (canvas.width = Math.ceil(w / step)),
    H = (canvas.height = Math.ceil(h / step));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.scale(1 / step, 1 / step);
  ctx.font = "italic 16px sans-serif";
  const bodies = new Map<number, Body>(),
    palette = new Map<number, Body>();
  const center = m.getCenter().lng;
  for (const f of fragments) {
    const id = f.id,
      g = f.geometry;
    if (
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      !(g.type === "Polygon" || g.type === "MultiPolygon")
    )
      continue;
    if (!bodies.has(id)) {
      if (f.properties.name) remember(id, f.properties);
      if (names.get(id)?.sea) inland.add(id);
      const name = names.get(id)?.name;
      // Odd multiplier gives distinct, well-separated 24-bit palette keys.
      const rgb = ((bodies.size + 1) * 2654435761) & 0xffffff;
      const body = {
        id,
        clipped: false,
        color: "#" + rgb.toString(16).padStart(6, "0"),
        width: name ? ctx.measureText(name).width + name.length * 0.6 + 16 : 60,
      };
      bodies.set(id, body);
      palette.set(rgb, body);
    }
    const body = bodies.get(id)!;
    ctx.fillStyle = body.color;
    for (const rings of g.type === "Polygon"
      ? [g.coordinates]
      : g.coordinates) {
      ctx.beginPath();
      for (const ring of rings) {
        const wrap = 360 * Math.round((center - ring[0][0]) / 360);
        for (let i = 0; i < ring.length; i++) {
          const p = m.project([ring[i][0] + wrap, ring[i][1]]);
          if (p.x <= 0 || p.x >= w || p.y <= 0 || p.y >= h) body.clipped = true;
          if (i) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
        }
        ctx.closePath();
      }
      ctx.fill("evenodd");
    }
  }
  if (!bodies.size) return [];
  // The elevation legend covers part of the map on narrow screens.
  const legend = document.querySelector("aside")?.getBoundingClientRect();
  if (legend) {
    const viewport = m.getContainer().getBoundingClientRect();
    ctx.clearRect(
      legend.left - viewport.left,
      legend.top - viewport.top,
      legend.width,
      legend.height,
    );
  }
  const pixels = ctx.getImageData(0, 0, W, H).data;
  const columns = new Uint32Array(W),
    heights = new Uint32Array(W);
  const starts = new Uint32Array(W),
    sizes = new Uint32Array(W);
  // Largest inscribed rectangles in a histogram, restarting at ID changes.
  for (let y = 0; y < H; y++) {
    let last = 0,
      depth = 0;
    for (let x = 0; x <= W; x++) {
      const i = 4 * (y * W + x);
      const key =
        x < W && pixels[i + 3] === 255
          ? (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
          : 0;
      const height = key === columns[x] ? heights[x] + 1 : 1;
      let start = x;
      while (depth && (last !== key || sizes[depth - 1] > height)) {
        start = starts[--depth];
        const rw = (x - start) * step,
          rh = sizes[depth] * step;
        const body = palette.get(last);
        if (!body || rh < 26 || rw < body.width) continue;
        const cx = ((start + x) * step) / 2,
          cy = (y + 1) * step - rh / 2;
        const score =
          Math.min(rw - body.width, rh - 26) +
          0.12 * Math.min(rw, rh) -
          0.06 * Math.hypot(cx - w / 2, cy - h / 2);
        if (!body.box || score > body.box.score)
          body.box = { x: cx, y: cy, w: rw, h: rh, score };
      }
      if (key && (!depth || sizes[depth - 1] < height)) {
        starts[depth] = last === key ? start : x;
        sizes[depth++] = height;
      }
      columns[x] = last = key;
      heights[x] = height;
    }
  }
  return [...bodies.values()]
    .filter((b): b is Body & { box: Box } => !!b.box)
    .sort((a, b) => b.box.score - a.box.score);
}

export function connectLakes(m: Atlas) {
  let timer = 0,
    filterKey = "world",
    last = "[]",
    controller: AbortController | undefined;
  const inland = new Set<number>();
  const previous = new Map<number, [number, number]>();
  function cancel() {
    clearTimeout(timer);
    controller?.abort();
  }
  function updateFilter() {
    const close = m.getZoom() >= lakeZoom;
    const key = close ? "close" + [...inland].join(",") : "world";
    if (key === filterKey) return;
    filterKey = key;
    const filter: FilterSpecification = close
      ? inland.size
        ? [
            "all",
            ["in", "class", "sea", "ocean"],
            ["!in", "$id", ...[...inland].sort((a, b) => a - b)],
          ]
        : ["in", "class", "sea", "ocean"]
      : ["in", "class", "ocean", "sea", "lake"];
    m.setFilter("seas", filter);
  }
  function publish(features: Feature<Point>[]) {
    const key = JSON.stringify(features);
    if (key === last) return;
    last = key;
    m.getSource<GeoJSONSource>("lakeLabels")?.setData({
      type: "FeatureCollection",
      features,
    });
  }
  async function place(signal: AbortSignal) {
    if (m.getZoom() < lakeZoom) {
      updateFilter();
      publish([]);
      return;
    }
    for (const f of m.querySourceFeatures("atlas", {
      sourceLayer: "water_name",
    })) {
      if (typeof f.id === "number") remember(f.id, f.properties);
    }
    const bodies = interiors(m, inland);
    const features: Feature<Point>[] = [];
    const missing = [];
    for (const { id, box, width, clipped } of bodies) {
      const { lng: x, lat: y } = m.unproject([box.x, box.y]).wrap();
      const info = names.get(id);
      if (!info) {
        if (clipped && box.w >= 110 && box.h >= 40)
          missing.push({ x, y, lakeId: id });
        continue;
      }

      // Retain an anchor through small pans only while its full footprint still fits.
      let anchor: [number, number] = [x, y];
      const old = previous.get(id);
      if (old) {
        const p = m.project(old);
        if (
          Math.abs(p.x - box.x) <= Math.min(50, (box.w - width) / 2) &&
          Math.abs(p.y - box.y) <= Math.min(32, (box.h - 26) / 2)
        )
          anchor = old;
      }
      features.push({
        type: "Feature",
        id,
        geometry: { type: "Point", coordinates: anchor },
        properties: {
          name: info.name,
          class: "lake",
          inlandSea: info.sea,
          reservoir: info.reservoir,
          rank: features.length,
        },
      });
    }
    previous.clear();
    for (const f of features)
      previous.set(f.id as number, f.geometry.coordinates as [number, number]);
    updateFilter();
    publish(features);
    let changed = false;
    for (const f of missing.slice(0, 2)) {
      if (signal.aborted) return;
      if (await lakeName(f, m.getZoom(), signal).catch(() => undefined))
        changed = true;
    }
    if (changed && !signal.aborted) schedule();
  }
  function schedule() {
    if (m.isMoving()) return;
    cancel();
    timer = window.setTimeout(() => {
      controller = new AbortController();
      place(controller.signal).catch((e) => {
        if (import.meta.env.DEV) console.warn("Lake labels", e);
      });
    }, 130);
  }
  m.on("movestart", cancel);
  m.on("moveend", schedule);
  m.on("sourcedata", (e) => {
    if (e.sourceId === "atlas" && e.isSourceLoaded) schedule();
  });
  m.on("load", schedule);
  m.on("remove", cancel);
}
