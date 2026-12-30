import gl from "maplibre-gl";
import type { Polygon } from "geojson";
import { elevationTile } from "./atlas";
import { contains } from "./boundaries";
import { atlasTile, km } from "./nearby";

export const resolutions = [50, 100, 200, 500, 1000, 2000, 5000];
export const defaultResolution = 100;
const rad = Math.PI / 180;
export type Sample = {
  point: gl.LngLat;
  distance: number;
  elevation?: number;
  water?: boolean;
  segment?: number;
};

// Travel a fixed fraction of the great-circle arc from the initial bearing.
// Keep longitudes continuous for drawing, wrapping only for tile access.
export function transect(
  a: gl.LngLat,
  b: gl.LngLat,
  intervals = defaultResolution - 1,
): Sample[] {
  if (
    !Number.isInteger(intervals) ||
    intervals < 1 ||
    intervals >= resolutions.at(-1)!
  )
    throw RangeError("Invalid profile interval count");
  const lat = a.lat * rad,
    end = b.lat * rad,
    delta = (b.lng - a.lng) * rad;
  const length = km(a.lng, a.lat, b.lng, b.lat) * 1000;
  const bearing = Math.atan2(
    Math.sin(delta) * Math.cos(end),
    Math.cos(lat) * Math.sin(end) -
      Math.sin(lat) * Math.cos(end) * Math.cos(delta),
  );
  let last = a.lng;
  return Array.from({ length: intervals + 1 }, (_, i) => {
    const distance = (length * i) / intervals;
    const angle = distance / 6371008.8;
    const sinLat =
      Math.sin(lat) * Math.cos(angle) +
      Math.cos(lat) * Math.sin(angle) * Math.cos(bearing);
    const y =
      i === intervals
        ? b.lat
        : i === 0
          ? a.lat
          : Math.asin(Math.max(-1, Math.min(1, sinLat))) / rad;
    let x =
      i === intervals
        ? b.lng
        : a.lng +
          Math.atan2(
            Math.sin(bearing) * Math.sin(angle) * Math.cos(lat),
            Math.cos(angle) - Math.sin(lat) * sinLat,
          ) /
            rad;
    x += 360 * Math.round((last - x) / 360);
    last = x;
    return { point: new gl.LngLat(x, y), distance };
  });
}

export const maxWaypoints = 20;
export function routeSamples(
  points: gl.LngLat[],
  total = defaultResolution,
): Sample[] | undefined {
  if (
    !resolutions.includes(total) ||
    points.length > total ||
    points.length < 2 ||
    points.length > maxWaypoints + 2
  )
    return;
  const lengths = points.slice(1).map((p, i) => points[i].distanceTo(p));
  if (lengths.some((d) => !Number.isFinite(d) || d < 1)) return;
  if (points.length === 2) return transect(points[0], points[1], total - 1);

  // Reserve one interval per leg, then split the longest remaining spacing.
  const counts = lengths.map(() => 1);
  for (let left = total - 1 - counts.length; left > 0; left--) {
    const longest = lengths.reduce(
      (best, d, i) => (d / counts[i] > lengths[best] / counts[best] ? i : best),
      0,
    );
    counts[longest]++;
  }
  const path: Sample[] = [];
  counts.forEach((count, i) => {
    const previous = path.at(-1);
    const leg = transect(previous?.point ?? points[0], points[i + 1], count);
    for (const sample of leg.slice(i ? 1 : 0)) {
      sample.distance += previous?.distance ?? 0;
      sample.segment = i;
      path.push(sample);
    }
  });
  return path;
}

type Group = {
  x: number;
  y: number;
  samples: { sample: Sample; u: number; v: number }[];
};
// Use the finest resolution within a fixed request budget, independent of camera zoom.
function groups(samples: Sample[], maxZoom: number) {
  const projected = samples
    .filter((s) => Math.abs(s.point.lat) <= 85.05112877)
    .map((sample) => ({
      sample,
      coord: gl.MercatorCoordinate.fromLngLat(sample.point.wrap()),
    }));
  for (let z = maxZoom; ; z--) {
    const tiles = new Map<string, Group>();
    const n = 2 ** z;
    for (const { sample, coord } of projected) {
      const X = (coord.x % 1) * n,
        Y = coord.y * n;
      const x = Math.floor(X),
        y = Math.floor(Y),
        key = x + "/" + y;
      let tile = tiles.get(key);
      if (!tile) tiles.set(key, (tile = { x, y, samples: [] }));
      tile.samples.push({ sample, u: X - x, v: Y - y });
    }
    if (tiles.size <= 24) return { z, tiles: [...tiles.values()] };
  }
}

const waterCache = new Map<string, Polygon[]>();
async function waterPolygons(
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
) {
  const key = [z, x, y].join("/");
  const cached = waterCache.get(key);
  if (cached) return cached;
  const layer = (await atlasTile(z, x, y, signal)).layers.water;
  const polygons: Polygon[] = [];
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const g = layer.feature(i).toGeoJSON(x, y, z).geometry;
    if (g.type === "Polygon") polygons.push(g);
    else if (g.type === "MultiPolygon")
      for (const coordinates of g.coordinates)
        polygons.push({ type: "Polygon", coordinates });
  }
  if (waterCache.size >= 24) waterCache.delete(waterCache.keys().next().value!);
  waterCache.set(key, polygons);
  return polygons;
}

async function batch(
  samples: Sample[],
  maxZoom: number,
  signal: AbortSignal,
  read: (z: number, tile: Group) => Promise<void>,
) {
  const { z, tiles } = groups(samples, maxZoom);
  async function worker() {
    while (tiles.length) {
      signal.throwIfAborted();
      const tile = tiles.pop()!;
      try {
        await read(z, tile);
      } catch {
        signal.throwIfAborted();
      } // leave failed tiles as gaps
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  signal.throwIfAborted();
}

export async function sampleProfile(
  path: Sample[],
  controller: AbortController,
) {
  if (path.length > resolutions.at(-1)!)
    throw RangeError("Too many profile samples");
  const samples: Sample[] = path.map(({ point, distance }) => ({
    point,
    distance,
  }));
  const { signal } = controller;
  // Yield during dense polygon checks, including when every tile is cached.
  let sliceStart = performance.now();
  // Confirm water geometrically. Neither negative heights nor DEM errors imply water.
  await batch(samples, 14, signal, async (z, tile) => {
    const polygons = await waterPolygons(z, tile.x, tile.y, signal);
    for (const { sample } of tile.samples) {
      if (performance.now() - sliceStart > 10) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        sliceStart = performance.now();
      }
      const { lng, lat } = sample.point.wrap();
      sample.water = polygons.some((p) =>
        contains(p, lng === 180 ? -180 : lng, lat),
      );
      if (sample.water) sample.elevation = 0;
    }
  });
  await batch(
    samples.filter((s) => s.water === false),
    12,
    signal,
    async (z, tile) => {
      const read = await elevationTile(z, tile.x, tile.y, controller);
      for (const { sample, u, v } of tile.samples) {
        try {
          sample.elevation = read(u, v);
        } catch {
          /* No value for this pixel. */
        }
      }
    },
  );
  return samples;
}
