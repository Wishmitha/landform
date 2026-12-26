import type { Map as Atlas, MapGeoJSONFeature } from "maplibre-gl";
import type { Position } from "geojson";
import {
  borders,
  regions,
  contains,
  displayName,
  read,
  select,
  type Part,
} from "./boundaries";

type XY = [number, number];
type Box = [number, number, number, number];
type Region = { id: string; name: string };
type Track = { rank: number; sources: string[]; points: Position[] };
type Sample = {
  track: Track;
  x: number;
  y: number;
  u: number;
  v: number;
  score: number;
};
const overlaps = ([a, b, c, d]: Box, [e, f, g, h]: Box) =>
  a < g && c > e && b < h && d > f;
const layers = borders
  .filter((l) => !l.id.endsWith("disputed"))
  .map((l) => l.id);
type Indexed = {
  part: Part;
  bounds: Box;
  inside: (x: number, y: number) => boolean;
};
const masks = new WeakMap<Part[], Indexed[]>();
// Large country rings have tens of thousands of edges. Only test edges
// crossing the anchor latitude, including interior rings with even/odd parity.
function tester(part: Part, [, south, , north]: Box) {
  const g = part[1];
  if (g.coordinates[0].length < 400)
    return (x: number, y: number) => contains(g, x, y);
  const bins = Array.from(
    { length: 256 },
    () => [] as [number, number, number, number][],
  );
  const row = (y: number) =>
    Math.max(
      0,
      Math.min(255, Math.floor((256 * (y - south)) / (north - south))),
    );
  for (const ring of g.coordinates)
    for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1],
        [x2, y2] = ring[i];
      if (y1 === y2) continue;
      const edge: [number, number, number, number] = [x1, y1, x2, y2];
      for (let j = row(Math.min(y1, y2)); j <= row(Math.max(y1, y2)); j++)
        bins[j].push(edge);
    }
  return (x: number, y: number) => {
    let inside = false;
    for (const [a, b, c, d] of bins[row(y)])
      if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b))
        inside = !inside;
    return inside;
  };
}
let countryCodes: string[] | undefined;

// Never assign sides from line direction. Both national codes are required,
// while a subnational line is matched to a country-specific polygon level.
function tracks(features: MapGeoJSONFeature[]) {
  const lines: Track[] = [];
  for (const f of features) {
    const g = f.geometry,
      p = f.properties;
    if (g.type !== "MultiLineString" && g.type !== "LineString") continue;
    const parts = g.type === "LineString" ? [g.coordinates] : g.coordinates;
    const add = (rank: number, sources: string[]) => {
      for (const points of parts) lines.push({ rank, sources, points });
    };
    if (f.source === "divisions") add(p.level, ["LKA" + p.level]);
    else if (p.admin_level === 2) {
      const codes = [p.adm0_l, p.adm0_r];
      if (
        codes[0] !== codes[1] &&
        codes.every((c) => countryCodes?.includes(c))
      )
        add(
          0,
          codes.sort().map((c) => "countries/" + c),
        );
    } else {
      for (const [iso, config] of Object.entries(regions)) {
        const rank = config.osm.indexOf(p.admin_level) + 1;
        if (rank) add(rank, [iso + rank]);
      }
    }
  }
  return lines;
}

async function polygons(m: Atlas, needed: Set<string>) {
  const b = m.getBounds();
  const entries = await select(
    "polygon",
    0,
    b.getWest(),
    b.getSouth(),
    b.getEast(),
    b.getNorth(),
  );
  const files = entries
    .map((e) => e[0])
    .filter((k) => needed.has(k.slice(0, 4)));
  files.push(...[...needed].filter((k) => k.startsWith("countries/")));
  const groups = new Map<string, ReturnType<typeof index>>();
  function index(parts: Part[]) {
    const known = masks.get(parts);
    if (known) return known;
    const items = parts.map((part) => {
      const bounds: Box = [180, 90, -180, -90];
      for (const [x, y] of part[1].coordinates[0]) {
        bounds[0] = Math.min(x, bounds[0]);
        bounds[1] = Math.min(y, bounds[1]);
        bounds[2] = Math.max(x, bounds[2]);
        bounds[3] = Math.max(y, bounds[3]);
      }
      return { part, bounds, inside: tester(part, bounds) };
    });
    masks.set(parts, items);
    return items;
  }
  await Promise.all(
    files.map(async (key) => {
      const id = key.includes("/") ? key : key.slice(0, 4);
      const items = index(await read<Part[]>(key));
      groups.set(id, (groups.get(id) ?? []).concat(items));
    }),
  );
  return {
    groups,
    at(sources: string[], xy: XY): Region | undefined {
      const { lng, lat } = m.unproject(xy).wrap();
      let hit: Region | undefined;
      for (const source of sources)
        for (const {
          part: [name, , id],
          inside,
          bounds: [w, s, e, n],
        } of groups.get(source) ?? []) {
          if (lng < w || lng > e || lat < s || lat > n || !inside(lng, lat))
            continue;
          if (hit && hit.id !== id) return;
          hit = {
            id,
            name:
              id === "USA"
                ? "United States"
                : displayName(name).replace(/ District$/, ""),
          };
        }
      return hit;
    },
  };
}

// Parametric clipping keeps endpoints on the visible part even for a single
// very long edge. Sample tangent chords across vertices, not just individual edges.
function samples(m: Atlas, track: Track, w: number, h: number, out: Sample[]) {
  let run: XY[] = [];
  function flush() {
    const path = run;
    run = [];
    if (path.length < 2) return;
    const d = [0];
    for (let i = 1; i < path.length; i++)
      d.push(
        d[i - 1] +
          Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]),
      );
    const len = d[d.length - 1];
    if (len < 8) return;
    function point(t: number) {
      let lo = 0,
        hi = d.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (d[mid] < t) lo = mid;
        else hi = mid;
      }
      const f = (t - d[lo]) / (d[hi] - d[lo]);
      return path[lo].map((a, j) => a + f * (path[hi][j] - a));
    }
    const count = Math.max(1, Math.ceil(len / 14));
    for (let j = 0; j < count; j++) {
      const t = ((j + 0.5) * len) / count;
      const [x, y] = point(t);
      const [a, b] = point(Math.max(0, t - 23)),
        [c, d] = point(Math.min(len, t + 23));
      const l = Math.hypot(c - a, d - b);
      if (l < 7) continue;
      const u = (c - a) / l,
        v = (d - b) / l;
      const bend = Math.abs((x - a) * v - (y - b) * u);
      if (bend > 7) continue;
      out.push({
        track,
        x,
        y,
        u,
        v,
        score:
          Math.hypot(x - w / 2, y - h / 2) + bend * 7 + Math.max(0, 38 - l),
      });
    }
  }
  const center = m.getCenter().lng;
  const project = ([lng, lat]: Position) =>
    m.project([lng + 360 * Math.round((center - lng) / 360), lat]);
  let a = project(track.points[0]);
  for (let i = 1; i < track.points.length; i++) {
    const b = project(track.points[i]),
      dx = b.x - a.x,
      dy = b.y - a.y;
    let t0 = 0,
      t1 = 1;
    for (const [p, v, max] of [
      [a.x, dx, w],
      [a.y, dy, h],
    ]) {
      if (!v) {
        if (p < 12 || p > max - 12) t1 = -1;
        continue;
      }
      const l = (12 - p) / v,
        r = (max - 12 - p) / v;
      t0 = Math.max(t0, Math.min(l, r));
      t1 = Math.min(t1, Math.max(l, r));
    }
    if (t1 > t0 && (dx || dy)) {
      if (!run.length) run.push([a.x + t0 * dx, a.y + t0 * dy]);
      run.push([a.x + t1 * dx, a.y + t1 * dy]);
    }
    if (t1 < 1 || t0 > t1) flush();
    a = b;
  }
  flush();
}

function place(
  m: Atlas,
  lines: Track[],
  geo: Awaited<ReturnType<typeof polygons>>,
  previous: Map<string, XY>,
) {
  const canvas = m.getCanvas(),
    w = canvas.clientWidth,
    h = canvas.clientHeight;
  const root = canvas.getBoundingClientRect();
  const blocked: Box[] = [];
  for (const el of document.querySelectorAll(
    "aside,nav,.maplibregl-ctrl,.maplibregl-popup",
  )) {
    const r = el.getBoundingClientRect();
    blocked.push([
      r.left - root.left,
      r.top - root.top,
      r.right - root.left,
      r.bottom - root.top,
    ]);
  }
  const symbols = m
    .getStyle()
    .layers.filter((l) => l.type === "symbol")
    .map((l) => l.id);
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = "italic bold 12px Georgia,serif";
  const choices: Sample[] = [];
  for (const line of lines)
    if (line.sources.every((k) => geo.groups.has(k)))
      samples(m, line, w, h, choices);
  // Retain a nearby valid segment across small pans, with a bounded
  // preference so it yields to a much more central candidate.
  const old = [...previous.values()].map((p) => m.project(p));
  for (const c of choices)
    if (old.some((p) => Math.hypot(c.x - p.x, c.y - p.y) < 18)) c.score -= 48;
  choices.sort((a, b) => a.track.rank - b.track.rank || a.score - b.score);
  const placed = new Map<string, XY>();
  const output = document.createDocumentFragment();
  const used = new Set<string>();
  const centers: XY[] = [];
  let probes = 0;
  for (const { x, y, u, v, track } of choices) {
    if (
      placed.size >= Math.max(2, Math.min(5, Math.floor((w * h) / 140000))) ||
      probes > 1600
    )
      break;
    if (centers.some(([a, b]) => Math.hypot(a - x, b - y) < 160)) continue;

    probes++;
    const offset = (s: number): XY => [x - v * s, y + u * s];
    const at = (p: XY) => geo.at(track.sources, p);
    // Two explicit ISO codes let us tolerate a little more generalisation
    // of the 1:10m national mask while still checking the glyph anchors.
    const distance = track.rank === 0 ? 20 : 17;
    const anchors = [offset(-distance), offset(distance)];
    const left = at(anchors[0]),
      right = at(anchors[1]);
    if (!left || !right || left.id === right.id || left.name === right.name)
      continue;
    const pair = track.rank + ":" + [left.id, right.id].sort().join(":");
    if (placed.has(pair) || used.has(left.id) || used.has(right.id)) continue;
    // Require a single crossing near the stroke. Reject mismatched vintages,
    // junctions and labels whose ends would fall across a neighbouring region.
    const inner = track.rank === 0 ? 17 : 11;
    if (
      at(offset(-inner))?.id !== left.id ||
      at(offset(inner))?.id !== right.id
    )
      continue;
    const angle = Math.atan2(v * Math.sign(u || 1), Math.abs(u));
    const tilt = Math.abs(angle) < 0.18 ? 0 : angle;
    const cos = Math.cos(tilt),
      sin = Math.sin(tilt);
    const group = document.createElement("div");
    group.dataset.pair = pair;
    const boxes: Box[] = [];
    const ok = [left, right].every(({ name, id }, i) => {
      const [px, py] = anchors[i];
      const half = ctx.measureText(name).width / 2 + 3;
      for (const t of [-0.88, 0.88])
        if (at([px + half * t * cos, py + half * t * sin])?.id !== id)
          return false;
      const dx = half * cos + 8 * Math.abs(sin),
        dy = half * Math.abs(sin) + 8 * cos;
      const box: Box = [px - dx, py - dy, px + dx, py + dy];
      if (
        box[0] < 6 ||
        box[1] < 6 ||
        box[2] > w - 6 ||
        box[3] > h - 6 ||
        blocked.some((b) => overlaps(box, b))
      )
        return false;
      if (
        m.queryRenderedFeatures(
          [
            [box[0], box[1]],
            [box[2], box[3]],
          ],
          { layers: symbols },
        ).length ||
        m.queryRenderedFeatures([px, py], { layers: ["water"] }).length
      )
        return false;
      boxes.push(box);
      const el = document.createElement("span");
      el.textContent = name;
      el.dataset.id = id;
      el.style.cssText =
        "left:" +
        px +
        "px;top:" +
        py +
        "px;transform:translate(-50%,-50%) rotate(" +
        tilt +
        "rad)";
      group.append(el);
      return true;
    });
    if (!ok) continue;
    blocked.push(...boxes);
    centers.push([x, y]);
    used.add(left.id);
    used.add(right.id);
    placed.set(pair, m.unproject([x, y]).toArray() as XY);
    output.append(group);
  }
  return { output, placed };
}

export function sideLabels(m: Atlas) {
  const overlay = document.createElement("div");
  overlay.className = "side-labels";
  m.getCanvasContainer().append(overlay);
  let enabled = true,
    generation = 0,
    timer = 0;
  let previous = new Map<string, XY>();
  function cancel() {
    generation++;
    clearTimeout(timer);
    overlay.hidden = true;
  }
  function schedule() {
    clearTimeout(timer);
    const token = ++generation;
    if (!enabled || m.getZoom() < 7 || m.isMoving()) {
      overlay.hidden = true;
      return;
    }
    timer = window.setTimeout(async () => {
      try {
        const features = m.queryRenderedFeatures({ layers });
        if (
          features.some((f) => f.properties.admin_level === 2) &&
          !countryCodes
        )
          countryCodes = await (
            await fetch("/admin/countries/index.json")
          ).json();
        const lines = tracks(features).filter(
          (t) => t.rank < 3 || m.getZoom() >= (t.rank === 3 ? 11 : 13),
        );
        if (token !== generation) return;
        const geo = await polygons(m, new Set(lines.flatMap((l) => l.sources)));
        if (token !== generation) return;
        const start = performance.now();
        const { output, placed } = place(m, lines, geo, previous);
        if (import.meta.env.DEV)
          overlay.dataset.duration = String(performance.now() - start);
        previous = placed;
        origin = m.unproject([0, 0]).toArray() as XY;
        zoom = m.getZoom();
        bearing = m.getBearing();
        overlay.style.transform = "";
        overlay.replaceChildren(output);
        overlay.hidden = false;
      } catch (error) {
        if (token !== generation) return;
        console.warn("Boundary labels unavailable", error);
        overlay.hidden = true;
      }
    }, 100);
  }
  // A pure pan is a translation, so keep the last verified anchors
  // attached to their regions until the new placement is ready.
  let origin: XY | undefined,
    zoom = 0,
    bearing = 0;
  m.on("movestart", () => {
    generation++;
    clearTimeout(timer);
  });
  m.on("move", () => {
    if (!origin || zoom !== m.getZoom() || bearing !== m.getBearing()) {
      overlay.hidden = true;
      return;
    }
    const p = m.project(origin);
    overlay.style.transform = "translate(" + p.x + "px," + p.y + "px)";
  });
  m.on("idle", schedule);
  m.on("moveend", schedule);
  m.on("zoomend", schedule);
  m.on("remove", cancel);
  return (value: boolean) => {
    enabled = value;
    cancel();
    if (enabled) schedule();
  };
}
