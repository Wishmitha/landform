import gl, {
  type GeoJSONSource,
  type SymbolLayerSpecification,
} from "maplibre-gl";
import { featureLayers } from "./symbols";
import { atlasTile } from "./nearby";

export const depthCredit =
  '<a href="/depth-sources.html" target="_blank">GEBCO · NOAA · GLOBathy</a>';

export const depths = [
  0, 50, 100, 200, 500, 1000, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 11000,
];
export const blues = [
  "#c7ede5",
  "#ade5e3",
  "#96d9e3",
  "#7bcbdc",
  "#72c1da",
  "#68b4d5",
  "#60a8ce",
  "#589cc7",
  "#508fc0",
  "#4884b9",
  "#3e75a9",
  "#254c80",
  "#102345",
  "#0b1833",
];
export function depthColor(depth: number) {
  const i = depths.findIndex((v) => v >= depth);
  if (i <= 0) return i === 0 ? blues[0] : blues.at(-1)!;
  const t = (depth - depths[i - 1]) / (depths[i] - depths[i - 1]);
  return (
    "#" +
    [1, 3, 5]
      .map((k) => {
        const a = parseInt(blues[i - 1].slice(k, k + 2), 16),
          b = parseInt(blues[i].slice(k, k + 2), 16);
        return Math.round(a + (b - a) * t)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}
const ink = new Uint8ClampedArray(11001 * 3);
for (let i = 0; i <= 11000; i++) {
  const value = parseInt(depthColor(i).slice(1), 16);
  ink.set([value >> 16, (value >> 8) & 255, value & 255], i * 3);
}

type Grid = {
  key: string;
  source: string;
  datum: string;
  type: "survey" | "model" | "marine";
  west: number;
  north: number;
  dx: number;
  dy: number;
  w: number;
  h: number;
  scale: number;
  osm?: number;
  hydro?: number;
  name?: string;
  levels: string[];
};
type Manifest = { version: number; size: number; grids: Grid[] };
export type Water = { class?: string; id?: number };
export type DepthReading = {
  depth: number;
  source: string;
  datum: string;
  method: string;
  tid?: number;
  bedElevation?: number;
  surfaceElevation?: number;
};
type CellBlock = { width: number; values: DataView; count: number };
const base = (import.meta.env.VITE_BATHYMETRY_URL || "/bathymetry/v1").replace(
  /\/$/,
  "",
);
let catalog: Promise<Manifest | undefined> | undefined;
function manifest() {
  return (catalog ??= fetch(base + "/manifest.json", {
    signal: AbortSignal.timeout(6000),
  })
    .then((r) => (r.ok ? r.json() : undefined))
    .then((m: Manifest | undefined) =>
      m?.version === 1 && m.size === 360 && Array.isArray(m.grids)
        ? m
        : undefined,
    )
    .catch(() => undefined));
}
export function method(tid: number) {
  if (tid >= 10 && tid <= 17) return "Survey-derived grid";
  if (tid === 40) return "Altimetry prediction";
  if (tid === 45) return "Airborne prediction";
  if (tid === 41) return "Interpolated grid";
  if (tid === 42 || tid === 43) return "Chart contours";
  return tid === 70 ? "Compiled grid · mixed sources" : "Grid estimate";
}
// Some generalized tiles contain both a marine fill and the inland polygon.
// A named lake or river takes precedence even if it has no depth coverage.
export function waterAt(map: gl.Map, p: gl.Point) {
  const hits = map
    .queryRenderedFeatures(p, { layers: ["water"] })
    .map((f) => f.properties);
  return (
    hits.find((f) => f.class === "river") ??
    hits.find((f) => f.class !== "ocean") ??
    hits[0]
  );
}
function owner(m: Manifest, water: Water) {
  if (water.class === "ocean") return m.grids.find((g) => g.type === "marine");
  if (water.class === "lake" || water.class === "reservoir")
    return m.grids.find((g) => g.osm != null && g.osm === water.id);
}

// Queued readers share decoded blocks. Dropping one consumer never aborts
// another tile or point inspection still using the same request.
const cache = new Map<string, CellBlock>();
const pending = new Map<
  string,
  { promise: Promise<CellBlock>; users: number; abort: AbortController }
>();
const queue: (() => void)[] = [];
let active = 0;
async function limited<T>(signal: AbortSignal, fn: () => Promise<T>) {
  if (active >= 6) await new Promise<void>((resolve) => queue.push(resolve));
  else active++;
  try {
    signal.throwIfAborted();
    return await fn();
  } finally {
    const next = queue.shift();
    if (next) next();
    else active--;
  }
}
function block(
  g: Grid,
  level: number,
  x: number,
  y: number,
  size: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const factor = 2 ** level,
    w = Math.floor(g.w / factor),
    h = Math.floor(g.h / factor);
  const col = x * size,
    row = y * size;
  if (col < 0 || row < 0 || col >= w || row >= h) return;
  const bit = y * Math.ceil(w / size) + x;
  if (!(atob(g.levels[level]).charCodeAt(bit >> 3) & (128 >> (bit % 8))))
    return;
  const key = [g.key, factor, x + "-" + y + ".gz"].join("/");
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  let job = pending.get(key);
  if (!job) {
    const abort = new AbortController();
    const promise = limited(abort.signal, async () => {
      const res = await fetch(base + "/" + key, {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
      });
      if (!res.ok) throw Error("Missing bathymetry block");
      let bytes = await res.arrayBuffer();
      if (new DataView(bytes).getUint16(0) === 0x1f8b) {
        const stream = new Blob([bytes])
          .stream()
          .pipeThrough(new DecompressionStream("gzip"));
        bytes = await new Response(stream).arrayBuffer();
      }
      const width = Math.min(size, w - col),
        count = width * Math.min(size, h - row);
      if (bytes.byteLength !== count * (g.type === "marine" ? 3 : 2))
        throw Error("Invalid bathymetry block");
      const result = { width, count, values: new DataView(bytes) };
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, result);
      return result;
    }).finally(() => {
      if (pending.get(key)?.abort === abort) pending.delete(key);
    });
    job = { promise, abort, users: 0 };
    pending.set(key, job);
  }
  const shared = job;
  shared.users++;
  const release = () => {
    if (!--shared.users && pending.get(key) === shared) {
      pending.delete(key);
      shared.abort.abort();
    }
  };
  signal.addEventListener("abort", release, { once: true });
  return shared.promise.finally(() => {
    signal.removeEventListener("abort", release);
    if (!signal.aborted) release();
  });
}

export async function sampleDepth(
  point: gl.LngLat,
  water: Water,
  signal: AbortSignal,
): Promise<DepthReading | undefined> {
  const m = await manifest();
  if (!m) return;
  const g = owner(m, water);
  if (!g) return;
  const cell = gridCell(g, point);
  if (!cell) return;
  const { x, y } = cell;
  const tile = await block(
    g,
    0,
    Math.floor(x / m.size),
    Math.floor(y / m.size),
    m.size,
    signal,
  );
  if (tile) return reading(g, tile, x, y, m.size);
}

function gridCell(g: Grid, point: gl.LngLat) {
  const x = Math.floor(
    (((((point.lng + 180) % 360) + 360) % 360) - 180 - g.west) / g.dx,
  );
  const y = Math.floor((g.north - point.lat) / g.dy);
  if (x < 0 || y < 0 || x >= g.w || y >= g.h) return;
  return { x, y };
}

// Keep short routes at native resolution. On long crossings use the finest
// overview that fits the block budget, reading each block only once.
export async function profileDepths(
  points: { point: gl.LngLat; body?: Water }[],
  signal: AbortSignal,
) {
  const results = new Map<number, DepthReading>();
  const m = await manifest();
  if (!m) return results;
  const cells = points.flatMap(({ point, body }, index) => {
    const g = body && owner(m, body);
    if (!g) return [];
    const cell = gridCell(g, point);
    return cell ? [{ g, index, ...cell }] : [];
  });
  const size = m.size;
  for (let overview = 0; ; overview++) {
    signal.throwIfAborted();
    const jobs = new Map<
      string,
      {
        g: Grid;
        level: number;
        col: number;
        row: number;
        items: { x: number; y: number; index: number }[];
      }
    >();
    for (const { g, index, x, y } of cells) {
      const level = Math.min(overview, g.levels.length - 1),
        factor = 2 ** level;
      const col = Math.floor(x / factor / size),
        row = Math.floor(y / factor / size);
      const key = g.key + "/" + col + "/" + row;
      let job = jobs.get(key);
      if (!job) jobs.set(key, (job = { g, level, col, row, items: [] }));
      job.items.push({
        x: Math.floor(x / factor),
        y: Math.floor(y / factor),
        index,
      });
    }
    if (
      jobs.size > 24 &&
      overview < Math.max(...m.grids.map((g) => g.levels.length - 1))
    )
      continue;
    await Promise.all(
      [...jobs.values()]
        .slice(0, 24)
        .map(async ({ g, level, col, row, items }) => {
          try {
            const tile = await block(g, level, col, row, size, signal);
            if (!tile) return;
            for (const { x, y, index } of items) {
              const v = reading(g, tile, x, y, size);
              if (v) results.set(index, v);
            }
          } catch {
            signal.throwIfAborted();
          }
        }),
    );
    signal.throwIfAborted();
    return results;
  }
}

function reading(
  g: Grid,
  tile: CellBlock,
  x: number,
  y: number,
  size: number,
): DepthReading | undefined {
  const index = (y % size) * tile.width + (x % size);
  if (x % size >= tile.width || index >= tile.count) return;
  const v = tile.values.getInt16(index * 2, true);
  if (v === -32768 || v >= 0) return;
  const depth = -v / g.scale;
  const origin = { source: g.source, datum: g.datum, depth };
  if (g.type === "marine") {
    const tid = tile.values.getUint8(tile.count * 2 + index);
    return { ...origin, tid, method: method(tid), bedElevation: -depth };
  }
  return {
    ...origin,
    method: g.type === "survey" ? "Survey-based grid" : "Modelled estimate",
  };
}

const pixels = 512;
function axis(size: number, count: number, coord: (i: number) => number) {
  const bands = new Map<number, [number, number][]>();
  for (let i = 0; i < pixels; i++) {
    const v = Math.floor(coord(i));
    if (v < 0 || v >= count) continue;
    const k = Math.floor(v / size);
    if (!bands.has(k)) bands.set(k, []);
    bands.get(k)!.push([i, v % size]);
  }
  return bands;
}
async function paint(
  g: Grid,
  id: number,
  mask: Uint8ClampedArray,
  image: ImageData,
  size: number,
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
) {
  const n = 2 ** z;
  const level = Math.min(
    g.levels.length - 1,
    Math.max(0, Math.floor(Math.log2(360 / (pixels * n * g.dx)))),
  );
  const factor = 2 ** level;
  const cols = axis(
    size,
    Math.floor(g.w / factor),
    (i) =>
      (((x + (i + 0.5) / pixels) / n - 0.5) * 360 - g.west) / (g.dx * factor),
  );
  const rows = axis(size, Math.floor(g.h / factor), (i) => {
    const lat =
      (Math.atan(
        Math.sinh(Math.PI * (1 - (2 * (y + (i + 0.5) / pixels)) / n)),
      ) *
        180) /
      Math.PI;
    return (g.north - lat) / (g.dy * factor);
  });
  const dst = image.data;
  const jobs: Promise<void>[] = [];
  for (const [tx, xx] of cols)
    for (const [ty, yy] of rows) {
      // A block covered entirely by land or another water body is not needed.
      if (
        !yy.some(([j]) => xx.some(([i]) => mask[(j * pixels + i) * 4] === id))
      )
        continue;
      const data = block(g, level, tx, ty, size, signal);
      if (!data) continue;
      jobs.push(
        Promise.resolve(data).then((tile) => {
          signal.throwIfAborted();
          for (const [j, v] of yy)
            for (const [i, u] of xx) {
              const p = (j * pixels + i) * 4;
              if (mask[p + 3] !== 255 || mask[p] !== id || mask[p + 1] !== 255)
                continue;
              const value = tile.values.getInt16(
                2 * (v * tile.width + u),
                true,
              );
              if (value >= 0 || value === -32768) continue;
              const k = Math.min(11000, Math.round(-value / g.scale)) * 3;
              dst[p] = ink[k];
              dst[p + 1] = ink[k + 1];
              dst[p + 2] = ink[k + 2];
              dst[p + 3] = 255;
            }
        }),
      );
    }
  await Promise.allSettled(jobs);
}

async function render(url: string, signal: AbortSignal) {
  const [z, x, y] = url.slice("depth://".length).split("/").map(Number);
  const canvas = new OffscreenCanvas(pixels, pixels);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const m = await manifest();
  if (m) {
    const water = (await limited(signal, () => atlasTile(z, x, y, signal)))
      .layers.water;
    const grids = new Map<Grid, number>();
    // Paint the marine mask first. Inland geometry and rivers overrule it.
    const polygons: ReturnType<typeof water.feature>[] = [];
    for (let i = 0; i < (water?.length ?? 0); i++) {
      const f = water.feature(i);
      if (f.type === 3) polygons.push(f);
    }
    const priority = (f: (typeof polygons)[number]) =>
      f.properties.class === "ocean"
        ? 0
        : f.properties.class === "river"
          ? 2
          : 1;
    polygons.sort((a, b) => priority(a) - priority(b));
    // Use the same buffered vector rings as the atlas, including islands.
    for (const f of polygons) {
      const grid = owner(m, f.properties);
      if (grid && !grids.has(grid)) grids.set(grid, grids.size + 1);

      const s = pixels / f.extent;
      ctx.beginPath();
      for (const ring of f.loadGeometry()) {
        ctx.moveTo(ring[0].x * s, ring[0].y * s);
        for (const p of ring) ctx.lineTo(p.x * s, p.y * s);
        ctx.closePath();
      }
      ctx.fillStyle = grid ? "rgb(" + grids.get(grid) + ",255,0)" : "black";
      ctx.fill("evenodd");
      ctx.strokeStyle = "black";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const mask = ctx.getImageData(0, 0, pixels, pixels).data;
    const image = ctx.createImageData(pixels, pixels);
    await Promise.all(
      [...grids].map(([g, id]) =>
        paint(g, id, mask, image, m.size, z, x, y, signal),
      ),
    );
    signal.throwIfAborted();
    ctx.putImageData(image, 0, 0);
  }
  return (await canvas.convertToBlob()).arrayBuffer();
}

type Undersea = {
  id: string;
  name: string;
  kind: "trench" | "deep";
  x: number;
  y: number;
  geometry: string;
  depth?: number;
  tid?: number;
};
let records: Promise<Undersea[]> | undefined;
export function undersea() {
  return (records ??= manifest()
    .then(async (m) => {
      if (!m?.grids.some((g) => g.type === "marine")) return [];
      const r = await fetch(base + "/features.json", {
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return [];
      return (await r.json()) as Undersea[];
    })
    .catch(() => []));
}
export const underseaLayer: SymbolLayerSpecification = {
  id: "undersea",
  type: "symbol",
  source: "seafloor",
  filter: ["<=", ["get", "start"], ["zoom"]],
  layout: {
    ...featureLayers.find((layer) => layer.id === "peaks")!.layout,
    "icon-image": "undersea",
  },
  paint: {
    "text-color": "#102e57",
    "text-halo-color": "#e4f7ff",
    "text-halo-width": 1.6,
  },
};
export function connectDepth(map: gl.Map, ready: (available: boolean) => void) {
  gl.addProtocol("depth", async ({ url }, { signal }) => {
    try {
      return { data: await render(url, signal) };
    } catch {
      signal.throwIfAborted();
      return {
        data: await (
          await new OffscreenCanvas(1, 1).convertToBlob()
        ).arrayBuffer(),
      };
    }
  });
  map.on("remove", () => gl.removeProtocol("depth"));
  const metadata = manifest();
  map.once("load", async () => {
    const m = await metadata;
    if (
      !m?.grids.length ||
      !map.getSource("seafloor") ||
      typeof OffscreenCanvas === "undefined"
    )
      return;
    ready(true);
    map.addSource("depth-grid", {
      type: "raster",
      tiles: ["depth://{z}/{x}/{y}"],
      tileSize: 512,
      maxzoom: 14,
      attribution: depthCredit,
    });
    // Match the zoom of the OpenFreeMap vector masks, including fractional zooms.
    map.getSource<gl.RasterTileSource>("depth-grid")!.roundZoom = false;
    map.addLayer(
      {
        id: "bathymetry",
        type: "raster",
        source: "depth-grid",
        layout: {
          visibility:
            map.getLayoutProperty("undersea", "visibility") === "none"
              ? "none"
              : "visible",
        },
        paint: { "raster-fade-duration": 0, "raster-resampling": "nearest" },
      },
      "rivers",
    );
    const rows = await undersea();
    map.getSource<GeoJSONSource>("seafloor")?.setData({
      type: "FeatureCollection",
      features: rows.map(({ id, x, y, name, kind, geometry, depth, tid }) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [x, y] },
        properties: {
          id,
          x,
          y,
          name,
          kind,
          geometry,
          depth,
          tid,
          layer: "undersea",
          source: "IHO-IOC GEBCO",
          caption:
            name + (depth ? "\n" + depth.toLocaleString("en-US") + " m" : ""),
          order: -(depth ?? 0),
          start: (depth ?? 0) >= 8000 ? 1 : kind === "trench" ? 3 : 5,
        },
      })),
    });
  });
}
