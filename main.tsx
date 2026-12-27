import { Locate } from "./Locate";
import { connectLakes } from "./lakes";
import { PointPanel } from "./PointPanel";
import { Fragment } from "react";
import { connectFeatures, featureAt } from "./features";
import {
  key as featureKey,
  legendType,
  settlementGlyphs,
  icons,
  featureLayers,
} from "./symbols";
import { lineKey } from "./boundaries";
import { sideLabels } from "./sides";
import { connectBoundaries } from "./boundaries";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import gl from "maplibre-gl";
import {
  MountainSnow,
  Search,
  Layers,
  Globe2,
  Plus,
  Minus,
  MapPin,
} from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { style, groups, colors, heights } from "./atlas";

type Place = [string, number, number, number];
const bookmarks: Place[] = [
  ["Scotland", -4.25, 56.8, 6],
  ["Galle & Matara, Sri Lanka", 80.426, 6.025, 10],
  ["Himalayas", 86.9, 27.97, 8],
];
function App() {
  const map = useRef<gl.Map | null>(null);
  const [panel, open] = useState("");
  const [status, report] = useState("Loading atlas…");
  const [boundaryStatus, notify] = useState("");
  const sides = useRef<(enabled: boolean) => void>(() => {});
  const refresh = useRef<() => void>(() => {});
  const [zoom, scale] = useState(0);
  const [layers, set] = useState<Record<string, boolean>>({
    Contours: false,
    "Subdivision names": false,
  });
  const [query, type] = useState("");
  const [results, show] = useState(bookmarks);
  const [message, say] = useState("Explore");
  const search = useRef<AbortController | null>(null);
  function world() {
    map.current?.fitBounds(
      [
        [-179.9, -62],
        [179.9, 81],
      ],
      { duration: 600 },
    );
  }
  useEffect(() => {
    try {
      const m = (map.current = new gl.Map({
        container: "map",
        transformRequest: settlementGlyphs,
        style,
        bounds: [
          [-179.9, -62],
          [179.9, 81],
        ],
        minZoom: 0,
        maxZoom: 16,
        dragRotate: true,
        pitchWithRotate: false,
        touchPitch: false,
        renderWorldCopies: true,
        attributionControl: false,
      }));
      connectLakes(m);
      connectFeatures(m, () => report("Some feature data unavailable. Retry"));
      sides.current = sideLabels(m);
      refresh.current = connectBoundaries(m, notify);
      m.addControl(new gl.AttributionControl({ compact: innerWidth < 760 }));
      m.addControl(new gl.ScaleControl(), "bottom-left");
      if (import.meta.env.DEV) Object.assign(window, { atlas: m });
      m.on("zoom", () => scale(m.getZoom()));
      m.on("idle", () => {
        scale(m.getZoom());
        report((s) => (s.includes("…") ? "" : s));
      });
      m.on("error", (e) => {
        console.error(e.error);
        report("Some map data failed to load. Retry");
      });
      m.on("movestart", () => open(""));
      let active: gl.Popup | undefined;
      m.on("movestart", () => active?.remove());
      m.on("click", (e) => {
        open("");
        active?.remove();
        const node = document.createElement("div");
        const root = createRoot(node);
        const { clientHeight: h, clientWidth: w } = m.getContainer();
        const { x, y } = e.point;
        const half = Math.min(172, w * 0.46);
        const side =
          Math.max(x, w - x) > half * 2 + 24 && Math.min(y, h - y) > 185;
        const down = y < h / 2;
        const popup = new gl.Popup({
          anchor: side
            ? x < w / 2
              ? "left"
              : "right"
            : down
              ? "top"
              : "bottom",
          offset: side
            ? 9
            : [
                Math.max(half + 4, Math.min(w - half - 4, x)) - x,
                down ? 9 : -9,
              ],
          closeOnClick: false,
          className: "point-popup",
          maxWidth: "min(344px, 92vw)",
        });
        active = popup;
        popup.setLngLat(e.lngLat).setDOMContent(node).addTo(m);
        // Keep the top accessible as asynchronous content changes the popup size.
        const panel = popup.getElement();
        const tip = panel.querySelector<HTMLElement>(".maplibregl-popup-tip");
        const layout = new ResizeObserver(() => {
          const height = panel.offsetHeight;
          const top = side ? y - height / 2 : down ? y + 9 : y - 9 - height;
          const fitted = Math.max(4, Math.min(top, h - height - 4));
          const shift = fitted - top;
          panel.style.top = shift + "px";
          if (tip) {
            if (side) tip.style.translate = `0 ${-shift}px`;
            else tip.style.visibility = shift ? "hidden" : "";
          }
        });
        layout.observe(panel);
        popup.once("close", () => {
          layout.disconnect();
          root.unmount();
        });
        root.render(
          <PointPanel
            map={m}
            point={e.lngLat.wrap()}
            water={
              !!m.queryRenderedFeatures(e.point, { layers: ["water"] }).length
            }
            feature={featureAt(m, e.point)}
          />,
        );
      });
      return () => {
        active?.remove();
        m.remove();
      };
    } catch {
      report("WebGL unavailable. Retry");
    }
  }, []);
  async function find(e: React.FormEvent) {
    e.preventDefault();
    open("search");
    search.current?.abort();
    const controller = (search.current = new AbortController());
    if (!query.trim()) {
      show(bookmarks);
      say("Explore");
      return;
    }
    say("Searching…");
    show([]);
    try {
      const res = await fetch(
        "https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=" +
          encodeURIComponent(query.trim()),
        { signal: controller.signal },
      );
      if (!res.ok) throw Error();
      const { results = [] } = await res.json();
      show(
        results.map(
          (r: {
            name: string;
            country: string;
            longitude: number;
            latitude: number;
            feature_code: string;
          }) => [
            [r.name, r.country].filter(Boolean).join(", "),
            r.longitude,
            r.latitude,
            r.feature_code.startsWith("PCL") ? 5 : 10,
          ],
        ),
      );
      say(results.length ? "Search results" : "No places found");
    } catch {
      if (!controller.signal.aborted) say("Search unavailable. Try again.");
    }
  }
  return (
    <>
      <header>
        <strong>
          <MountainSnow size={32} />
          Landform
        </strong>
        <small>Physical atlas</small>
        <form onSubmit={find}>
          <button aria-label="Search">
            <Search size={19} />
          </button>
          <input
            type="search"
            placeholder="Search places"
            value={query}
            onFocus={() => open("search")}
            onChange={(e) => {
              type(e.target.value);
              open("search");
              search.current?.abort();
              show(e.target.value ? [] : bookmarks);
              say(e.target.value ? "Press enter to search" : "Explore");
            }}
          />
          {panel === "search" && (
            <section>
              <b>{message}</b>
              {results.map(([name, x, y, z], i) => (
                <button
                  type="button"
                  key={i}
                  onClick={() => {
                    open("");
                    map.current?.flyTo({
                      center: [x, y],
                      zoom: z,
                      duration: 1100,
                    });
                  }}
                >
                  <MapPin size={16} />
                  {name}
                </button>
              ))}
              <a href="https://open-meteo.com/" target="_blank">
                Search by Open-Meteo · GeoNames
              </a>
            </section>
          )}
        </form>
        <button
          className="layers"
          aria-label="Layers"
          aria-expanded={panel === "layers"}
          onClick={() => open(panel === "layers" ? "" : "layers")}
        >
          <Layers size={19} />
          <span>Layers</span>
        </button>
        {panel === "layers" && (
          <section className="options">
            <b>Map layers</b>
            {Object.entries(groups).map(([key, ids]) => (
              <label key={key}>
                {key}
                <input
                  type="checkbox"
                  checked={layers[key] ?? true}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    if (key === "Feature labels")
                      for (const l of featureLayers)
                        map.current?.setLayoutProperty(
                          l.id,
                          "text-field",
                          enabled ? l.layout?.["text-field"] : "",
                        );
                    ids.forEach((id) =>
                      map.current?.setLayoutProperty(
                        id,
                        "visibility",
                        enabled ? "visible" : "none",
                      ),
                    );
                    if (
                      key === "Boundary-side labels" ||
                      key === "Administrative borders"
                    ) {
                      const next = { ...layers, [key]: enabled };
                      sides.current(
                        next["Boundary-side labels"] !== false &&
                          next["Administrative borders"] !== false,
                      );
                    }
                    set({ ...layers, [key]: enabled });
                    refresh.current();
                  }}
                />
              </label>
            ))}
            {zoom < 8 && <p>Contours appear at zoom 8.</p>}
          </section>
        )}
      </header>
      <main id="map" />
      {(status || boundaryStatus) && (
        <button
          className="status"
          role="status"
          onClick={() => (status ? location.reload() : refresh.current())}
        >
          {status || boundaryStatus}
        </button>
      )}
      <nav>
        <button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>
          <Plus />
        </button>
        <button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>
          <Minus />
        </button>
        <button aria-label="World view" onClick={world}>
          <Globe2 />
        </button>
        <Locate map={map} />
      </nav>
      <aside>
        <b>
          Elevation <em>metres</em>
        </b>
        <div
          style={{
            background: "linear-gradient(to right," + colors.join(",") + ")",
          }}
        />
        <footer>
          {heights.map((h) => (
            <span key={h}>{h < 0 ? `≤−${Math.abs(h)}` : h}</span>
          ))}
        </footer>
        <div className="boundary-key">
          {lineKey.map(({ label, color, width, dash }) => (
            <span key={label}>
              <svg width="27" height="6" aria-hidden="true">
                <path
                  d="M0 3H27"
                  stroke={color}
                  strokeWidth={width}
                  strokeLinecap={label === "Local" ? "round" : "butt"}
                  strokeDasharray={
                    dash.length
                      ? dash.map((d) => d * width).join(" ")
                      : undefined
                  }
                />
              </svg>
              {label}
            </span>
          ))}
        </div>
      </aside>
      <details className="symbols">
        <summary>Map symbols</summary>
        <div>
          <b>Settlement population</b>
          {Array.from(featureKey, ([id, title]) => (
            <Fragment key={id}>
              {id === "capital2" && <b>Capital inset</b>}
              {id === "peak" && <b>Geography</b>}
              <span style={legendType(id)}>
                <img
                  alt=""
                  width="24"
                  height="24"
                  src={icons.get(id)!.toDataURL()}
                />
                {title}
              </span>
              {id === "capital2" && (
                <span className="frame-note">
                  <img
                    alt=""
                    width="24"
                    height="24"
                    src={icons.get("capital0")!.toDataURL()}
                  />
                  Red marks a national capital. Shape and size show population.
                </span>
              )}
            </Fragment>
          ))}
          <span>
            <i />
            River
          </span>
          <span>
            <i className="lake" />
            Lake & ocean
          </span>
        </div>
      </details>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
