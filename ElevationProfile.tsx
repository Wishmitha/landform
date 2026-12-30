import { editRoute, lineCoordinates } from "./waypoints";
import { useEffect, useMemo, useRef, useState } from "react";
import gl from "maplibre-gl";
import { ArrowUpDown, ChartSpline, Minus, Plus, X } from "lucide-react";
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
    if (!values.length) return;
    const min = Math.min(...values),
      max = Math.max(...values);
    // Project absolute heights (including palette stops) through the same scale.
    const baseline = relative ? min : 0;
    const low = Math.min(min, baseline),
      high = Math.max(max, baseline);
    const y = (h: number) =>
      high === low ? 50 - 90 * (h - low) : 95 - (90 * (h - low)) / (high - low);
    const x = (i: number) => (99 * samples[i].distance) / total;
    const runs: string[][] = [];
    samples.forEach(({ elevation: h }, i) => {
      if (h == null) return;
      if (!i || samples[i - 1].elevation == null) runs.push([]);
      runs.at(-1)!.push(x(i) + "," + y(h));
    });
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
    return { total, values, min, max, baseline, low, high, x, y, shapes };
  }, [samples, relative]);
  if (!model)
    return <div role="status">Elevation unavailable for this path.</div>;
  const { total, values, min, max, baseline, low, high, x, y, shapes } = model;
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
  const reading =
    sample &&
    distance(sample.distance, total) +
      " · " +
      (sample.elevation == null
        ? "Unavailable"
        : sample.elevation + " m" + (sample.water ? " (water)" : ""));
  return (
    <>
      <div className="profile-stats">
        <b>{distance(total, total)}</b>
        <span>
          Sampled min {min} m · max {max} m
        </span>
        {values.length < samples.length && (
          <b role="status">{samples.length - values.length} missing</b>
        )}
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
          </defs>
          {[0, 33, 66, 99].map((i) => (
            <line key={i} x1={i} x2={i} y2={100} stroke="#d6ddd2" />
          ))}
          {shapes.map(({ area, outline }, i) => (
            <g key={i}>
              <polygon
                points={area}
                fill={
                  high === low && low === 0
                    ? colors[heights.indexOf(0)]
                    : "url(#profile-relief)"
                }
              />
              <polyline
                points={outline}
                stroke="#173e38"
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeWidth={2}
                fill="none"
              />
            </g>
          ))}
          <line
            y1={y(baseline)}
            y2={y(baseline)}
            x2={99}
            stroke={relative ? "#556853" : "#397a9b"}
            strokeDasharray="4 4"
          />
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
              {v - baseline} m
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
        {relative && (
          <div>
            Relative elevation (m) · 0 m relative ={" "}
            {min.toLocaleString("en-US")} m actual
          </div>
        )}
        {samples.length.toLocaleString("en-US")} samples · Water shown at 0 m ·
        No bathymetry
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
          if (result.every((s) => s.elevation != null)) cache.set(n, result);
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
          disabled={!samples?.some((s) => s.elevation != null)}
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
