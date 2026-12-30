import { useEffect, useMemo, useRef, useState } from "react";
import gl from "maplibre-gl";
import { ArrowUpDown, ChartSpline, X } from "lucide-react";
import { colors, heights } from "./atlas";
import { sampleProfile, transect, type Sample } from "./transect";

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
  const total = samples[99].distance;
  const values = samples.flatMap((s) => s.elevation ?? []);
  if (!values.length)
    return <div role="status">Elevation unavailable for this path.</div>;
  const min = Math.min(...values),
    max = Math.max(...values);
  // Project absolute heights (including palette stops) through the same scale.
  const baseline = relative ? min : 0;
  const low = Math.min(min, baseline),
    high = Math.max(max, baseline);
  const y = (h: number) =>
    high === low ? 50 - 90 * (h - low) : 95 - (90 * (h - low)) / (high - low);
  const runs: string[][] = [];
  samples.forEach(({ elevation: h }, i) => {
    if (h == null) return;
    if (!i || samples[i - 1].elevation == null) runs.push([]);
    runs.at(-1)!.push(i + "," + y(h));
  });
  function track(e: React.PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    setIndex(
      Math.round(
        99 * Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)),
      ),
    );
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
        {values.length < 100 && (
          <b role="status">{100 - values.length} missing</b>
        )}
      </div>
      <div
        className="profile-plot"
        role="slider"
        tabIndex={0}
        aria-label="Distance along elevation profile"
        aria-valuemin={0}
        aria-valuemax={99}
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
                ? 99
                : Math.max(
                    0,
                    Math.min(
                      99,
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
          {runs.map((points, i) => {
            const start = points[0].split(",")[0],
              end = points.at(-1)!.split(",")[0];
            return (
              <g key={i}>
                <polygon
                  points={
                    start + ",100 " + points.join(" ") + " " + end + ",100"
                  }
                  fill={
                    high === low && low === 0
                      ? colors[heights.indexOf(0)]
                      : "url(#profile-relief)"
                  }
                />
                <polyline
                  points={
                    points.length === 1
                      ? points[0] + " " + points[0]
                      : points.join(" ")
                  }
                  stroke="#173e38"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeWidth={2}
                  fill="none"
                />
              </g>
            );
          })}
          <line
            y1={y(baseline)}
            y2={y(baseline)}
            x2={99}
            stroke={relative ? "#556853" : "#397a9b"}
            strokeDasharray="4 4"
          />
          {index != null && (
            <line
              x1={index}
              x2={index}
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
            {distance(samples[i].distance, total)}
          </span>
        ))}
        {sample && index != null && (
          <output
            style={{
              left: (index / 99) * 100 + "%",
              transform: "translateX(-" + (index / 99) * 100 + "%)",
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
        100 samples · Water shown at 0 m · No bathymetry
      </div>
    </>
  );
}
function lineCoordinates(path: Sample[]) {
  return path.map(
    ({ point }) =>
      [point.lng, Math.max(-85.05112877, Math.min(85.05112877, point.lat))] as [
        number,
        number,
      ],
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
  map,
  line,
  close,
}: {
  map: gl.Map;
  line: ProfileLine;
  close: () => void;
}) {
  const { a, b } = line;
  const path = useMemo(() => (b ? transect(a, b) : null), [a, b]);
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
    if (!path) {
      setRelative(false);
      setSamples(undefined);
      return;
    }
    const controller = new AbortController();
    const end = marker(map, path[99].point, "B");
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
    sampleProfile(path, controller)
      .then((result) => {
        if (!controller.signal.aborted) setSamples(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSamples([]);
      });
    return () => {
      controller.abort();
      end.remove();
      for (const id of ["transect-line", "transect-case"])
        if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource("transect")) map.removeSource("transect");
    };
  }, [map, path]);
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
        {samples?.some((s) => s.elevation != null) && (
          <button
            aria-label={modeAction}
            data-relative={relative}
            title={modeAction}
            onClick={() => setRelative((value) => !value)}
          >
            <ArrowUpDown size={17} />
          </button>
        )}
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
        <Chart map={map} samples={samples} relative={relative} />
      ) : (
        <span role="status">Elevation unavailable</span>
      )}
    </div>
  );
}
