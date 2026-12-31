import { illustrative, plottedSamples } from "./profileWater";
import { editRoute, lineCoordinates } from "./waypoints";
import { useEffect, useMemo, useRef, useState } from "react";
import gl from "maplibre-gl";
import { ArrowUpDown, ChartSpline, Minus, Plus, X } from "lucide-react";
import { blues, depths } from "./bathymetry";
import { colors, heights } from "./atlas";
import {
  defaultResolution,
  resolutions,
  routeSamples,
  sampleProfile,
  transect,
  type Sample,
} from "./transect";

export type ProfileLine = { a: gl.LngLat; b?: gl.LngLat };
function marker(map: gl.Map, point: gl.LngLat, label = "") {
  const el = document.createElement("div");
  el.className = label ? "profile-pin" : "profile-dot";
  el.textContent = label;
  return new gl.Marker({ element: el, subpixelPositioning: true })
    .setLngLat(point)
    .addTo(map);
}
function distance(m: number, total: number) {
  return total < 1000
    ? Number(m.toFixed(total < 10 ? 2 : 1)) + " m"
    : Number((m / 1000).toFixed(total < 10000 ? 2 : 1)) + " km";
}
function Chart({
  samples,
  map,
  relative,
}: {
  samples: Sample[];
  map: gl.Map;
  relative: boolean;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const dot = useRef<gl.Marker | null>(null);
  const sample = index === null ? null : samples[index];
  useEffect(() => {
    if (sample) {
      dot.current ??= marker(map, sample.point);
      dot.current.setLngLat(sample.point);
    } else {
      dot.current?.remove();
      dot.current = null;
    }
  }, [map, sample]);
  useEffect(
    () => () => {
      dot.current?.remove();
    },
    [],
  );
  const model = useMemo(() => {
    const total = samples.at(-1)!.distance;
    const values = samples.flatMap((s) => s.elevation ?? []);
    const surfaces = samples.flatMap((s) => s.surface ?? []);
    if (!values.length && !surfaces.length && !samples.some((s) => s.water))
      return;
    const min = values.length ? Math.min(...values) : 0,
      max = values.length ? Math.max(...values) : 0;
    // Only the SVG geometry sees a synthetic elevation. Keep cached samples,
    // statistics, hover readings and the relative reference independent of it.
    const plotted = plottedSamples(samples);
    const interpolated = plotted.map(
      (s, i) =>
        s.body?.class === "ocean" &&
        s.elevation != null &&
        samples[i].elevation == null,
    );
    const gaps: string[] = [];
    const hasIllustration = samples.some(illustrative);
    const reference =
      !values.length && hasIllustration ? Math.min(...surfaces) : min;
    const baseline = relative ? reference : 0;
    const low = plotted.reduce(
        (v, s) => Math.min(v, s.elevation ?? v, s.surface ?? v),
        baseline,
      ),
      high = Math.max(values.length ? max : baseline, ...surfaces, baseline);
    const y = (h: number) =>
      high === low ? 50 - 90 * (h - low) : 95 - (90 * (h - low)) / (high - low);
    const x = (i: number) => (99 * samples[i].distance) / total;
    const runs: string[][] = [];
    // Shorelines meet the water surface halfway between samples.
    const waters = new Map<number, string[]>();
    const strips: string[] = [],
      crossings: string[] = [];
    const edge = (i: number, j: number) =>
      samples[j] ? (x(i) + x(j)) / 2 : x(i);
    plotted.forEach((s, i) => {
      const h = s.elevation,
        prev = plotted[i - 1],
        next = plotted[i + 1];
      if (h != null) {
        if (prev?.elevation == null) runs.push([]);
        const run = runs.at(-1)!;
        if (prev?.water && prev.elevation == null)
          run.push(edge(i, i - 1) + "," + y(s.water ? h : (prev.surface ?? h)));
        if (s.water && prev?.water === false)
          run.push(edge(i, i - 1) + "," + y(s.surface!));
        run.push(x(i) + "," + y(h));
        if (s.water && next?.water === false)
          run.push(edge(i, i + 1) + "," + y(s.surface!));
        if (next?.water && next.elevation == null)
          run.push(edge(i, i + 1) + "," + y(s.water ? h : (next.surface ?? h)));
        if (s.riverCrossing != null && next?.elevation != null) {
          const t = s.riverCrossing;
          const px = x(i) + t * (x(i + 1) - x(i));
          const py = y(h + t * (next.elevation - h));
          crossings.push(`M${px},${py}h0`);
        }
      }
      if (!s.water) return;
      const left = edge(i, i - 1),
        right = edge(i, i + 1);
      // Hatching continues to the plot edge without implying a numeric bed.
      if (h == null) {
        gaps.push(
          `M${left},${s.surface == null ? 0 : y(s.surface)}H${right}V100H${left}Z`,
        );
      }
      if (s.surface == null) return;
      const top = y(s.surface);
      if (h == null || illustrative(samples[i])) {
        const join = (other: Sample | undefined) =>
          other?.body?.class === s.body?.class && other?.surface != null
            ? (top + y(other.surface)) / 2
            : top;
        strips.push(
          `M${left},${join(prev)}L${x(i)},${top} ${right},${join(next)}`,
        );
      }
      if (h == null) return;
      // One continuous subpath per bed. All runs with the same surface
      // share a gradient, regardless of distance or vertical display mode.
      const connected = (other: Sample | undefined) =>
        other?.surface === s.surface && other?.elevation != null;
      if (!waters.has(s.surface)) waters.set(s.surface, []);
      const parts = waters.get(s.surface)!;
      const bed = y(h);
      // Meet both the bed and the surface halfway between sloping river samples.
      const slope = (other: Sample | undefined) =>
        s.body?.class === "river" &&
        other?.body?.class === "river" &&
        other.surface != null &&
        other.elevation != null &&
        illustrative(samples[i]);
      if (!connected(prev)) {
        if (prev && slope(prev)) {
          parts.push(
            `M${x(i)},${top}L${left},${(top + y(prev.surface!)) / 2}V${(bed + y(prev.elevation!)) / 2}`,
          );
        } else {
          parts.push(`M${left},${top}`);
          if (prev?.water !== false) parts.push(`V${bed}`);
        }
      }
      parts.push(`L${x(i)},${bed}`);
      if (!connected(next)) {
        if (next && slope(next)) {
          parts.push(
            `L${right},${(bed + y(next.elevation!)) / 2}V${(top + y(next.surface!)) / 2}L${x(i)},${top}Z`,
          );
        } else {
          if (next?.water !== false) parts.push(`H${right}`);
          parts.push(`L${right},${top}Z`);
        }
      }
    });
    const waterPaths = Array.from(waters, ([surface, parts]) => ({
      surface,
      path: parts.join(""),
    }));
    // Build SVG strings once per scale, not on every pointer move.
    const shapes = runs.map((points) => {
      const start = points[0].split(",")[0],
        end = points.at(-1)!.split(",")[0];
      const line = points.join(" ");
      return {
        area: start + ",100 " + line + " " + end + ",100",
        outline: points.length === 1 ? line + " " + line : line,
      };
    });
    return {
      total,
      values,
      min,
      max,
      baseline,
      low,
      high,
      x,
      y,
      shapes,
      waterPaths,
      strip: strips.join(""),
      gaps: gaps.join(""),
      interpolated,
      crossings: crossings.join(""),
      unknown: samples.filter((s) => s.water && s.elevation == null).length,
      hasIllustration,
      hasWater: samples.some((s) => s.water || s.riverCrossing != null),
    };
  }, [samples, relative]);
  if (!model)
    return (
      <div role="status">
        {samples.some((s) => s.water)
          ? "Water surface elevation unavailable for this path."
          : "Elevation unavailable for this path."}
      </div>
    );
  const {
    total,
    values,
    min,
    max,
    baseline,
    low,
    high,
    x,
    y,
    shapes,
    waterPaths,
    strip,
    gaps,
    interpolated,
    crossings,
    unknown,
    hasWater,
    hasIllustration,
  } = model;
  const last = samples.length - 1;
  function track(e: React.PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    const target = (total * (e.clientX - bounds.left)) / bounds.width;
    let nearest = 0;
    for (let i = 1; i < samples.length; i++)
      if (
        Math.abs(samples[i].distance - target) <
        Math.abs(samples[nearest].distance - target)
      )
        nearest = i;
    setIndex(nearest);
  }
  const inferred = index != null && interpolated[index];
  const reading =
    sample &&
    [
      distance(sample.distance, total),
      ...(sample.water
        ? [
            sample.body?.class === "ocean"
              ? "Ocean"
              : sample.body?.class === "river"
                ? "River"
                : "Inland water",
            sample.surface == null
              ? "Surface unavailable"
              : sample.body?.class === "ocean"
                ? "Surface 0 m"
                : "Estimated surface " + sample.surface + " m (Mapterhorn)",
            sample.depth
              ? "Depth " + sample.depth.depth + " m"
              : inferred
                ? "Depth unavailable — interpolated seabed."
                : illustrative(sample)
                  ? "Depth unavailable — illustrative bed."
                  : "Depth unavailable",
            sample.elevation != null
              ? (sample.body?.class === "ocean"
                  ? "Seabed "
                  : "Estimated bed ") +
                sample.elevation +
                " m"
              : !inferred && !illustrative(sample) && "Bed unavailable",
            sample.depth &&
              [
                sample.depth.source,
                sample.depth.method,
                sample.depth.datum,
                sample.depth.tid && "TID " + sample.depth.tid,
              ]
                .filter(Boolean)
                .join(" · "),
          ]
        : [
            sample.elevation == null
              ? "Unavailable"
              : "Land " + sample.elevation + " m · Mapterhorn",
            sample.riverCrossing != null &&
              "River crossing ahead · Depth unavailable",
          ]),
    ]
      .filter(Boolean)
      .join(" · ");
  const missing = samples.length - values.length - unknown;
  return (
    <>
      <div className="profile-stats">
        <b>{distance(total, total)}</b>
        {values.length > 0 ? (
          <span>
            Sampled min {min} m · max {max} m
          </span>
        ) : (
          <span>Bed elevation unavailable</span>
        )}
        {missing > 0 && <b role="status">{missing} missing</b>}
      </div>
      <div
        className="profile-plot"
        role="slider"
        tabIndex={0}
        aria-label="Distance along elevation profile"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index ?? 0}
        aria-valuetext={reading ?? "Start"}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          track(e);
        }}
        onPointerMove={track}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setIndex(null);
        }}
        onBlur={() => setIndex(null)}
        onKeyDown={(e) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
            return;
          e.preventDefault();
          setIndex(
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? last
                : Math.max(
                    0,
                    Math.min(
                      last,
                      (index ?? 0) + (e.key === "ArrowLeft" ? -1 : 1),
                    ),
                  ),
          );
        }}
      >
        <svg viewBox="0 0 99 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            {/* Anchor the full relief ramp to metres across all visible runs. */}
            <linearGradient
              id="profile-relief"
              gradientUnits="userSpaceOnUse"
              x1={0}
              x2={0}
              y1={y(heights[0])}
              y2={y(heights.at(-1)!)}
              colorInterpolation="sRGB"
            >
              {heights.map((h, i) => (
                <stop
                  key={h}
                  offset={(h - heights[0]) / (heights.at(-1)! - heights[0])}
                  stopColor={colors[i]}
                />
              ))}
            </linearGradient>
            {waterPaths.map(({ surface }, i) => (
              <linearGradient
                key={i}
                id={"profile-depth-" + i}
                gradientUnits="userSpaceOnUse"
                x1={0}
                x2={0}
                y1={y(surface)}
                y2={y(surface - depths.at(-1)!)}
                colorInterpolation="sRGB"
              >
                {depths.map((d, k) => (
                  <stop
                    key={d}
                    offset={d / depths.at(-1)!}
                    stopColor={blues[k]}
                  />
                ))}
              </linearGradient>
            ))}
            {gaps && (
              <pattern
                id="profile-unknown"
                patternUnits="userSpaceOnUse"
                width={1.5}
                height={10}
              >
                <rect width={1.5} height={10} fill={blues[0]} />
                <path d="M0 10L1.5 0" stroke={blues[4]} strokeWidth={1} />
              </pattern>
            )}
          </defs>
          {[0, 33, 66, 99].map((i) => (
            <line key={i} x1={i} x2={i} y2={100} stroke="#d6ddd2" />
          ))}
          {shapes.map(({ area }, i) => (
            <polygon
              key={i}
              points={area}
              fill={
                high === low && low === 0
                  ? colors[heights.indexOf(0)]
                  : "url(#profile-relief)"
              }
            />
          ))}
          {gaps && <path d={gaps} fill="url(#profile-unknown)" />}
          {waterPaths.map(({ path }, i) => (
            <path key={i} d={path} fill={"url(#profile-depth-" + i + ")"} />
          ))}
          {shapes.map(({ outline }, i) => (
            <polyline
              key={i}
              points={outline}
              stroke="#173e38"
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeWidth={2}
              fill="none"
            />
          ))}
          <line
            y1={y(baseline)}
            y2={y(baseline)}
            x2={99}
            stroke={relative ? "#556853" : "#397a9b"}
            strokeDasharray="4 4"
          />
          {strip && (
            <path
              d={strip}
              fill="none"
              stroke="#428eb6"
              strokeWidth={1.5}
              strokeLinecap="butt"
            />
          )}
          {crossings && (
            <path
              d={crossings}
              fill="none"
              stroke="#428eb6"
              strokeWidth={5}
              strokeLinecap="round"
            />
          )}
          {index != null && (
            <line
              x1={x(index)}
              x2={x(index)}
              y2={100}
              stroke="#a64829"
              strokeWidth={1.5}
            />
          )}
        </svg>
        {[...new Set([high, baseline, low])].map((v) =>
          v !== baseline && Math.abs(y(v) - y(baseline)) < 18 ? null : (
            <span className="profile-y" key={v} style={{ top: y(v) + "%" }}>
              {Number((v - baseline).toFixed(1))} m
            </span>
          ),
        )}
        {[0, 33, 66, 99].map((i) => (
          <span
            key={i}
            className="profile-x"
            style={{
              left: (i / 99) * 100 + "%",
              transform: "translateX(-" + (i / 99) * 100 + "%)",
            }}
          >
            {distance((total * i) / 99, total)}
          </span>
        ))}
        {sample && index != null && (
          <output
            style={{
              left: (x(index) / 99) * 100 + "%",
              transform: "translateX(-" + (x(index) / 99) * 100 + "%)",
            }}
          >
            {reading}
          </output>
        )}
      </div>
      <div className="profile-note">
        {relative && (values.length > 0 || hasIllustration) && (
          <div>
            Relative elevation (m) · 0 m relative ={" "}
            {baseline.toLocaleString("en-US")} m{" "}
            {values.length ? "actual" : "estimated surface"}
          </div>
        )}
        {samples.length.toLocaleString("en-US")} samples
        {hasIllustration && " · Illustrative inland beds"}
        {interpolated.some(Boolean) && " · Interpolated seabed"}
        {gaps && " · Hatching = unknown bed"}
        {crossings && " · River crossings"}
        {hasWater && !unknown && !crossings && " · Water depths from grids"}
        <div className="route-hint">
          Tap the line to add a waypoint · Drag to move
        </div>
      </div>
    </>
  );
}
function previewEndpoint(map: gl.Map, a: gl.LngLat) {
  const canvas = map.getCanvas();
  const id = "transect-preview";
  let cursor: [number, number] | undefined;
  let frame = 0;
  let end: gl.Marker | undefined;

  function draw() {
    frame = 0;
    if (!cursor) return;
    const b = map.unproject(cursor);
    const coordinates = lineCoordinates(transect(a, b.wrap()));
    const data = { type: "LineString" as const, coordinates };
    const source = map.getSource<gl.GeoJSONSource>(id);
    if (source) source.setData(data);
    else {
      map.addSource(id, { type: "geojson", tolerance: 0, data });
      map.addLayer({
        id,
        type: "line",
        source: id,
        paint: {
          "line-color": "#873e27",
          "line-width": 2.5,
          "line-dasharray": [3, 2],
        },
      });
    }
    if (!end) {
      end = marker(map, b, "B");
      end.getElement().classList.add("profile-preview");
    } else end.setLngLat(b);
  }
  function schedule() {
    if (cursor && !frame) frame = requestAnimationFrame(draw);
  }
  function move(e: PointerEvent) {
    if (e.pointerType !== "mouse") return;
    const rect = canvas.getBoundingClientRect();
    cursor = [e.clientX - rect.left, e.clientY - rect.top];
    schedule();
  }
  function hide() {
    cursor = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    end?.remove();
    end = undefined;
    map
      .getSource<gl.GeoJSONSource>(id)
      ?.setData({ type: "FeatureCollection", features: [] });
  }
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", hide);
  map.on("move", schedule);
  return () => {
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerleave", hide);
    map.off("move", schedule);
    cancelAnimationFrame(frame);
    end?.remove();
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  };
}

export function Profile({
  insertWaypoint,
  map,
  line,
  close,
}: {
  map: gl.Map;
  insertWaypoint: React.RefObject<((e: gl.MapMouseEvent) => boolean) | null>;
  line: ProfileLine;
  close: () => void;
}) {
  const { a, b } = line;
  const path = useMemo(() => (b ? transect(a, b) : null), [a, b]);
  const [count, setCount] = useState(defaultResolution);
  const changeCount = useRef<((n: number) => void) | null>(null);
  const step = resolutions.indexOf(count);
  const [relative, setRelative] = useState(false);
  const [samples, setSamples] = useState<Sample[]>();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", key);
    const start = marker(map, a, "A");
    const canvas = map.getCanvas();
    const stopPreview = !b ? previewEndpoint(map, a) : undefined;
    if (!b) canvas.classList.add("choosing-end");
    return () => {
      window.removeEventListener("keydown", key);
      canvas.classList.remove("choosing-end");
      stopPreview?.();
      start.remove();
    };
  }, [a, b, map, close]);
  useEffect(() => {
    if (!path || !b) {
      setRelative(false);
      setCount(defaultResolution);
      setSamples(undefined);
      return;
    }

    const end = marker(map, path.at(-1)!.point, "B");
    const coordinates = lineCoordinates(path);
    map.addSource("transect", {
      type: "geojson",
      tolerance: 0,
      data: {
        type: "Feature",
        geometry: { type: "LineString", coordinates },
        properties: {},
      },
    });
    map.addLayer({
      id: "transect-case",
      type: "line",
      source: "transect",
      paint: { "line-color": "#fffdf3", "line-width": 5 },
    });
    map.addLayer({
      id: "transect-line",
      type: "line",
      source: "transect",
      paint: { "line-color": "#984428", "line-width": 2.5 },
    });
    map.resize();
    const bounds = new gl.LngLatBounds();
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    if (
      coordinates.some((c) => {
        const p = map.project(c);
        return p.x < 25 || p.y < 25 || p.x > w - 25 || p.y > h - 25;
      })
    ) {
      coordinates.forEach((c) => bounds.extend(c));
      map.fitBounds(bounds, {
        padding: Math.min(40, h / 5, w / 5),
        bearing: map.getBearing(),
        maxZoom: map.getZoom(),
        duration: 450,
      });
    }
    let controller: AbortController | undefined;
    let timer: number | undefined;
    // The editor keeps its original display geometry. Only the chart is resampled.
    let controls: gl.LngLat[] | undefined = [a, b];
    let resolution = defaultResolution;
    const cache = new Map<number, Sample[]>();
    function refresh(delay = 200) {
      window.clearTimeout(timer);
      controller?.abort();
      const n = resolution;
      const cached = cache.get(n);
      setSamples(cached);
      if (cached || !controls) return;
      const points = controls;
      const request = new AbortController();
      controller = request;
      const load = async () => {
        const route = routeSamples(points, n);
        if (request.signal.aborted) return;
        if (!route) return setSamples([]);
        try {
          const result = await sampleProfile(route, request);
          if (request.signal.aborted) return;
          if (result.every((s) => s.elevation != null || s.surface != null))
            cache.set(n, result);
          setSamples(result);
        } catch {
          if (!request.signal.aborted) setSamples([]);
        }
      };
      if (delay) timer = window.setTimeout(load, delay);
      else void load();
    }
    const editor = editRoute(map, path, (next) => {
      controls = next;
      cache.clear();
      refresh();
    });
    insertWaypoint.current = editor.insert;
    changeCount.current = (n) => {
      resolution = n;
      setCount(n);
      refresh();
    };
    refresh(0);
    return () => {
      changeCount.current = null;
      insertWaypoint.current = null;
      editor.dispose();
      window.clearTimeout(timer);
      controller?.abort();
      end.remove();
      for (const id of ["transect-line", "transect-case"])
        if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource("transect")) map.removeSource("transect");
    };
  }, [map, path, a, b, insertWaypoint]);
  const modeAction = relative ? "Absolute elevation" : "Relative elevation";
  if (!b)
    return (
      <div className="profile-prompt">
        <span role="status">Select an end point</span>
        <button onClick={close}>Cancel</button>
      </div>
    );
  return (
    <div className="profile-chart" role="region" aria-label="Elevation profile">
      <div className="profile-heading">
        <ChartSpline size={18} />
        Elevation profile
        <div
          className="profile-resolution"
          role="group"
          aria-label="Sampling resolution"
        >
          <button
            title="Decrease sampling resolution"
            aria-label="Decrease sampling resolution"
            disabled={step === 0}
            onClick={() => changeCount.current?.(resolutions[step - 1])}
          >
            <Minus size={16} />
          </button>
          <span aria-live="polite">{count.toLocaleString("en-US")} pts</span>
          <button
            title="Increase sampling resolution"
            aria-label="Increase sampling resolution"
            disabled={step === resolutions.length - 1}
            onClick={() => changeCount.current?.(resolutions[step + 1])}
          >
            <Plus size={16} />
          </button>
        </div>
        <button
          disabled={
            !samples?.some((s) => s.elevation != null || illustrative(s))
          }
          aria-label={modeAction}
          data-relative={relative}
          title={modeAction}
          onClick={() => setRelative((value) => !value)}
        >
          <ArrowUpDown size={17} />
        </button>
        <button
          aria-label="Close elevation profile"
          title="Close elevation profile"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      {samples === undefined ? (
        <div className="wiki-check" role="status">
          Sampling terrain…
        </div>
      ) : samples.length ? (
        <Chart key={count} map={map} samples={samples} relative={relative} />
      ) : (
        <span role="status">Elevation unavailable</span>
      )}
    </div>
  );
}
