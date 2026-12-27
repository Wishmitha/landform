import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { featureIndex, shard } from "./features";
export const radiusKm = 25;
const earth = 6371.0088,
  rad = Math.PI / 180;
export function km(x: number, y: number, X: number, Y: number) {
  const a =
    Math.sin(((y - Y) * rad) / 2) ** 2 +
    Math.cos(y * rad) * Math.cos(Y * rad) * Math.sin(((x - X) * rad) / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(a)));
}
type Item = {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: string;
  elevation?: number;
};
export type Hit = Item & { distance: number };
function envelope(y: number) {
  const dy = radiusKm / earth / rad;
  return {
    dy,
    dx:
      Math.abs(y) + dy >= 90
        ? 180
        : Math.asin(Math.sin(dy * rad) / Math.cos(y * rad)) / rad,
  };
}
// Use the full local summit catalogue at every scale, even for a world-view click.
export async function mountains(x: number, y: number, signal: AbortSignal) {
  const { dx, dy } = envelope(y);
  const ids = (await featureIndex()).flatMap(([, w, s, e, n], i) =>
    n >= y - dy &&
    s <= y + dy &&
    w + 360 * Math.ceil((x - dx - e) / 360) <= x + dx
      ? [i]
      : [],
  );
  if (ids.length > 32) throw Error("Incomplete coverage");
  const hits = new Map<string, Hit>();
  for (let start = 0; start < ids.length; start += 4) {
    signal.throwIfAborted();
    for (const part of await Promise.all(
      ids.slice(start, start + 4).map(shard),
    )) {
      for (const [kind, X, Y, name, id, h] of part) {
        if (
          !["peak", "volcano"].includes(kind) ||
          !name ||
          Math.abs(Y - y) > dy
        )
          continue;
        const distance = km(x, y, X, Y);
        if (distance <= radiusKm)
          hits.set(id, {
            x: X,
            y: Y,
            name,
            kind,
            id,
            elevation: h ?? undefined,
            distance,
          });
      }
    }
  }
  const sorted = [...hits.values()].sort((a, b) => a.distance - b.distance);
  const highest = sorted
    .filter((h) => h.elevation != null)
    .sort((a, b) => b.elevation! - a.elevation!)[0];
  return { closest: sorted[0], highest };
}
const zoom = 12,
  n = 2 ** zoom;
let template: Promise<string> | undefined;
const tiles = new Map<string, Promise<Item[]>>();
export async function atlasTile(
  z: number,
  i: number,
  j: number,
  signal = new AbortController().signal,
) {
  const url = await (template ??= fetch(
    "https://tiles.openfreemap.org/planet",
    { signal: AbortSignal.timeout(8000) },
  )
    .then((r) => r.json())
    .then((d) => d.tiles[0] as string)
    .catch((e) => {
      template = undefined;
      throw e;
    }));
  const response = await fetch(
    url
      .replace("{z}", String(z))
      .replace("{x}", String(i))
      .replace("{y}", String(j)),
    { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) },
  );
  if (!response.ok) throw Error("Missing tile");
  return new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
}
function places(i: number, j: number) {
  const key = i + "/" + j;
  const cached = tiles.get(key);
  if (cached) return cached;
  async function load() {
    const layer = (await atlasTile(zoom, i, j)).layers.place;
    const items: Item[] = [];
    for (let k = 0; k < (layer?.length ?? 0); k++) {
      const f = layer.feature(k),
        p = f.properties,
        kind = String(p.class);
      const name = String(p["name:en"] || p["name:latin"] || p.name || "");
      if (
        !name ||
        !["city", "town", "village", "hamlet", "isolated_dwelling"].includes(
          kind,
        ) ||
        f.type !== 1
      )
        continue;
      const g = f.toGeoJSON(i, j, zoom).geometry;
      if (g.type !== "Point") continue;
      const [x, y] = g.coordinates;
      items.push({ x, y, name, kind, id: String(f.id ?? [name, x, y]) });
    }
    return items;
  }
  const promise = load().catch((e) => {
    tiles.delete(key);
    throw e;
  });
  tiles.set(key, promise);
  if (tiles.size > 48) tiles.delete(tiles.keys().next().value!);
  return promise;
}
export async function settlements(x: number, y: number, signal: AbortSignal) {
  const { dx, dy } = envelope(y);
  if (Math.abs(y) + dy > 85) throw Error("Outside coverage");
  const col = (v: number) => Math.floor(((v + 180) * n) / 360);
  const row = (v: number) =>
    Math.floor((n * (1 - Math.asinh(Math.tan(v * rad)) / Math.PI)) / 2);
  const lat = (v: number) =>
    Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) / rad;
  const queue = [];
  for (let i = col(x - dx); i <= col(x + dx); i++)
    for (let j = row(y + dy); j <= row(y - dy); j++) {
      // Lower bound from the latitude and longitude terms in the haversine formula.
      const gap = Math.max(
        0,
        Math.abs(x + 180 - ((i + 0.5) * 360) / n) - 180 / n,
      );
      const vertical = Math.max(0, lat(j + 1) - y, y - lat(j));
      const lower =
        earth *
        rad *
        Math.max(vertical, gap * Math.cos((Math.abs(y) + dy) * rad));
      if (lower <= radiusKm) queue.push({ i: (i + n) % n, j, lower });
    }
  queue.sort((a, b) => a.lower - b.lower);
  const seen = new Set<string>();
  let closest: Hit | undefined, town: Hit | undefined;
  for (let start = 0; start < queue.length; start += 3) {
    signal.throwIfAborted();
    const bound = queue[start].lower;
    if (town && town.distance < bound) break;
    if (start >= 15)
      return {
        closest: closest && closest.distance < bound ? closest : undefined,
        town: undefined,
        incomplete: true,
      };
    const parts = await Promise.all(
      queue.slice(start, start + 3).map((t) => places(t.i, t.j)),
    );
    for (const part of parts)
      for (const item of part) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const distance = km(x, y, item.x, item.y);
        if (distance > radiusKm) continue;
        if (!closest || distance < closest.distance)
          closest = { ...item, distance };
        if (
          ["city", "town"].includes(item.kind) &&
          (!town || distance < town.distance)
        )
          town = { ...item, distance };
      }
  }
  return { closest, town, incomplete: false };
}
