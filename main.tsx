import {
  underseaLayer,
  connectDepth,
  blues,
  depths,
  waterAt,
} from "./bathymetry";
import { Profile, type ProfileLine } from "./ElevationProfile";
import { QuickTour, useLegend, useTour } from "./QuickTour";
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
  ChartSpline,
  CircleHelp,
  MountainSnow,
  Layers,
  Globe2,
  Plus,
  Minus,
} from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import "./responsive.css";
import { siteBase, installCredits, usePhonePresentation } from "./responsive";
import { style, groups, colors, heights } from "./atlas";

import { SearchBox } from "./SearchBox";
import { scaleWidth } from "./search";
import { MobileKey } from "./MobileKey";

// Let native controls handle activation. Only a stationary click on the
// surrounding panel should close it, never a scroll or a drag.
function usePanelClicks(closeLegend: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    start.current = null;
  };
  return {
    onPointerDown(e: React.PointerEvent) {
      start.current = { x: e.clientX, y: e.clientY };
    },
    onPointerMove(e: React.PointerEvent) {
      const p = start.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) cancel();
    },
    onPointerCancel: cancel,
    onDragStart: cancel,
    onScrollCapture: cancel,
    onWheelCapture: cancel,
    onClickCapture(e: React.MouseEvent<HTMLElement>) {
      const target = e.target as Element;
      const header = target.closest(".legend-toggle, summary");
      if (
        !header &&
        target.closest(
          "a, button, input, select, textarea, label, [role=button], [contenteditable]",
        )
      )
        return;
      if (e.detail && !start.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      cancel();
      if (header) return;
      const panel = e.currentTarget;
      if (panel instanceof HTMLDetailsElement) panel.open = false;
      else if (!panel.classList.contains("compact")) closeLegend();
    },
  };
}

function App() {
  const phone = usePhonePresentation();
  const HeaderContent = phone ? "div" : Fragment;
  const map = useRef<gl.Map | null>(null);
  const [profile, setProfile] = useState<ProfileLine | "start">();
  const popupRef = useRef<gl.Popup | null>(null);
  const [expanded, toggleLegend] = useLegend();
  const panelClicks = usePanelClicks(toggleLegend);
  const tour = useTour();
  const insertWaypoint = useRef<((e: gl.MapMouseEvent) => boolean) | null>(
    null,
  );
  const pendingStart = useRef<gl.LngLat | "start" | null>(null);
  const beginProfile = React.useCallback((a: gl.LngLat | "start") => {
    popupRef.current?.remove();
    pendingStart.current = a;
    setProfile(a === "start" ? "start" : { a });
  }, []);
  const clearProfile = React.useCallback(() => {
    pendingStart.current = null;
    setProfile(undefined);
  }, []);
  const [panel, open] = useState("");
  useEffect(() => {
    if (profile !== "start") return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearProfile();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [profile, clearProfile]);
  const [status, report] = useState("Loading atlas…");
  const [boundaryStatus, notify] = useState("");
  const sides = useRef<(enabled: boolean) => void>(() => {});
  const refresh = useRef<() => void>(() => {});
  const [depthReady, setDepthReady] = useState(false);
  const [zoom, scale] = useState(0);
  const [layers, set] = useState<Record<string, boolean>>({
    Contours: false,
    "Subdivision names": false,
  });
  const toolAction = !profile
    ? "Start elevation profile"
    : profile !== "start" && profile.b
      ? "Close profile"
      : "Cancel elevation profile";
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
      connectDepth(m, setDepthReady);
      connectLakes(m);
      connectFeatures(m, () => report("Some feature data unavailable. Retry"));
      sides.current = sideLabels(m);
      refresh.current = connectBoundaries(m, notify);
      installCredits(m);
      m.addControl(
        new gl.ScaleControl({ maxWidth: scaleWidth }),
        "bottom-left",
      );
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

      // MapLibre resize() emits movestart, move, resize and moveend synchronously.
      // A growing panel can add a page scrollbar and trigger that cycle itself.
      let resizeVersion = 0;
      m.on("resize", () => resizeVersion++);
      m.on("movestart", () => {
        const popup = popupRef.current;
        const version = resizeVersion;
        queueMicrotask(() => {
          if (version !== resizeVersion) return;
          open("");
          if (popup === popupRef.current) popup?.remove();
        });
      });
      m.on("click", (e) => {
        open("");
        popupRef.current?.remove();
        if (pendingStart.current === "start") {
          beginProfile(e.lngLat.wrap());
          return;
        }
        if (pendingStart.current) {
          const a = pendingStart.current;
          if (a.distanceTo(e.lngLat) < 1) return;
          pendingStart.current = null;
          setProfile({ a, b: e.lngLat.wrap() });
          return;
        }
        if (insertWaypoint.current?.(e)) return;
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
        popupRef.current = popup;
        popup.setLngLat(e.lngLat).setDOMContent(node).addTo(m);
        // Keep the top accessible as asynchronous content changes the popup size.
        const panel = popup.getElement();
        const tip = panel.querySelector<HTMLElement>(".maplibregl-popup-tip");
        function fitPanel() {
          const canvas = m.getContainer().getBoundingClientRect();
          const safe = m.getContainer().parentElement!.getBoundingClientRect();
          const inset = Math.max(0, safe.left - canvas.left);
          const w = Math.min(canvas.right, safe.right) - canvas.left;
          const h = safe.height
            ? Math.min(canvas.bottom, safe.bottom) - canvas.top
            : canvas.height;
          const { y } = m.project(popup.getLngLat());
          const height = panel.offsetHeight;
          const left =
            panel.getBoundingClientRect().left -
            m.getContainer().getBoundingClientRect().left -
            panel.offsetLeft;
          panel.style.left =
            Math.max(
              inset + 4 - left,
              Math.min(0, w - panel.offsetWidth - left - 4),
            ) + "px";
          const top = side ? y - height / 2 : down ? y + 9 : y - 9 - height;
          const fitted = Math.max(4, Math.min(top, h - height - 4));
          const shift = fitted - top;
          panel.style.top = shift + "px";
          if (tip) {
            if (side) tip.style.translate = `0 ${-shift}px`;
            else tip.style.visibility = shift ? "hidden" : "";
          }
        }
        const layout = new ResizeObserver(fitPanel);
        layout.observe(panel);
        m.on("resize", fitPanel);
        popup.once("close", () => {
          if (popupRef.current === popup) popupRef.current = null;
          m.off("resize", fitPanel);
          layout.disconnect();
          root.unmount();
        });
        root.render(
          <PointPanel
            onProfile={() => beginProfile(e.lngLat.wrap())}
            map={m}
            point={e.lngLat.wrap()}
            water={waterAt(m, e.point)}
            feature={featureAt(m, e.point)}
          />,
        );
      });
      return () => {
        popupRef.current?.remove();
        m.remove();
      };
    } catch {
      report("WebGL unavailable. Retry");
    }
  }, []);
  const elevation = (
    <>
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
      {depthReady && layers.Bathymetry !== false && (
        <article className="depth-key">
          <b>
            Water depth <em>metres · includes modelled depths</em>
          </b>
          <div
            style={{
              background: "linear-gradient(to right," + blues.join(",") + ")",
            }}
          />
          <footer>
            {depths.map((v, i) => (
              <span
                style={{ left: (i / (depths.length - 1)) * 100 + "%" }}
                key={v}
              >
                {(i % 2 === 0 && i < 12) || i === depths.length - 1 ? v : ""}
              </span>
            ))}
          </footer>
        </article>
      )}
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
                  dash.length ? dash.map((d) => d * width).join(" ") : undefined
                }
              />
            </svg>
            {label}
          </span>
        ))}
      </div>
    </>
  );
  const symbols = (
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
  );
  return (
    <>
      <header>
        <HeaderContent>
          <a
            className="atlas-brand"
            href={siteBase + "/about"}
            aria-label="About Landform"
          >
            <strong>
              <MountainSnow size={32} />
              Landform
            </strong>
          </a>
          <small>Physical atlas</small>
          <SearchBox
            onSelect={() => tour.searchSelected.current?.()}
            map={map}
            visible={panel === "search"}
            open={open}
          />
          <button
            className="tour-help"
            title="Quick tour"
            aria-label="Quick tour"
            onClick={() => {
              open("");
              tour.start();
            }}
          >
            <CircleHelp size={19} />
          </button>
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
                    disabled={key === "Bathymetry" && !depthReady}
                    checked={
                      key === "Bathymetry" && !depthReady
                        ? false
                        : (layers[key] ?? true)
                    }
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      if (key === "Feature labels")
                        for (const l of [...featureLayers, underseaLayer])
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
        </HeaderContent>
      </header>
      <main
        id="map"
        className={profile === "start" ? "choosing-start" : undefined}
      />
      {profile === "start" ? (
        <div className="profile-prompt">
          <span role="status">Select Point A</span>
          <button onClick={clearProfile}>Cancel</button>
        </div>
      ) : (
        profile &&
        map.current && (
          <Profile
            insertWaypoint={insertWaypoint}
            map={map.current}
            line={profile}
            close={clearProfile}
          />
        )
      )}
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
        <button
          className="profile-tool"
          aria-pressed={!!profile}
          title={profile ? toolAction : "Elevation profile"}
          aria-label={toolAction}
          onClick={() => {
            open("");
            if (profile) clearProfile();
            else beginProfile("start");
          }}
        >
          <ChartSpline aria-hidden="true" />
        </button>
      </nav>
      {phone ? (
        <MobileKey
          visible={panel === "key"}
          toggle={() => open(panel === "key" ? "" : "key")}
          elevation={
            <>
              <b>
                Elevation <em>metres</em>
              </b>
              {elevation}
            </>
          }
          symbols={symbols}
        />
      ) : (
        <>
          <aside className={expanded ? "" : "compact"} {...panelClicks}>
            <button
              className="legend-toggle"
              aria-expanded={expanded}
              aria-label={expanded ? "Collapse legend" : "Expand legend"}
              onClick={toggleLegend}
            >
              <span>Legend</span>
            </button>
            {expanded && (
              <>
                <b>
                  Elevation <em>metres</em>
                </b>
                {elevation}
              </>
            )}
          </aside>
          <details className="symbols" {...panelClicks}>
            <summary>Map symbols</summary>
            {symbols}
          </details>
        </>
      )}
      {tour.visible && (
        <QuickTour
          phone={phone}
          key={tour.session}
          searchSelected={tour.searchSelected}
          onExit={tour.exit}
          closePanel={() => open("")}
          closePoint={() => popupRef.current?.remove()}
          phase={
            !profile
              ? "idle"
              : profile === "start"
                ? "a"
                : profile.b
                  ? "chart"
                  : "b"
          }
          clearProfile={clearProfile}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
