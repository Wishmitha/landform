import { sampleDepth, method, type DepthReading } from "./bathymetry";
import { useEffect, useState } from "react";
import { ChartSpline, ExternalLink } from "lucide-react";
import gl from "maplibre-gl";
import { inspect } from "./atlas";
import { hierarchy } from "./coverage";
import type { Selection } from "./features";
import { km, mountains, settlements, radiusKm, type Hit } from "./nearby";
import { lakeName } from "./lakes";
import { preview, type Preview } from "./preview";

const coords = (p: gl.LngLat) =>
  p.lat.toFixed(5) + "°, " + p.lng.toFixed(5) + "°";
const elevation = (p: gl.LngLat) =>
  inspect(p)
    .then((v) => v.toLocaleString() + " m")
    .catch(() => "Elevation unavailable");
const typeNames: Record<string, string> = {
  city: "City",
  town: "Town",
  village: "Village",
  hamlet: "Hamlet",
  isolated_dwelling: "Isolated Dwelling",
  peak: "Mountain",
  volcano: "Volcano",
  pass: "Mountain Pass",
  fall: "Waterfall",
  range: "Mountain Range",
  desert: "Desert",
  lake: "Lake",
  reservoir: "Reservoir",
  river: "River",
  trench: "Ocean trench",
  deep: "Named deep",
};
function featureType(f: Selection, reservoir = false) {
  if (f.capital) return "National Capital";
  if (f.kind === "lake") {
    if (f.sea || /\bSea$/i.test(f.name)) return "Inland Sea";
    if (reservoir || f.reservoir || /\bReservoir\b/i.test(f.name))
      return "Reservoir";
  }
  return typeNames[f.kind] ?? f.kind;
}
function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="point-row">
      <span>{label}</span>
      {value}
    </div>
  );
}
type Area = Awaited<ReturnType<typeof hierarchy>>;
export function PointPanel({
  map,
  point,
  feature,
  water,
  onProfile,
}: {
  map: gl.Map;
  point: gl.LngLat;
  feature?: Selection;
  water?: { class?: string; id?: number };
  onProfile: () => void;
}) {
  const [f, setFeature] = useState(feature);
  const { lng: x, lat: y } = point;
  const city =
    f && ["cities", "towns", "capitals", "villages"].includes(f.layer);
  const summit = f && ["peak", "volcano"].includes(f.kind);
  const directions =
    f?.name.trim() &&
    (city || summit || f.kind === "fall" || f.kind === "pass") &&
    Number.isFinite(f.y) &&
    Math.abs(f.y) <= 90 &&
    Number.isFinite(f.x) &&
    Math.abs(f.x) <= 180
      ? new URLSearchParams({ api: "1", destination: `${f.y},${f.x}` })
      : null;
  const supported =
    city || summit || (f && ["river", "lake", "fall"].includes(f.kind));
  const target =
    f && km(x, y, f.x, f.y) > 0.005 ? new gl.LngLat(f.x, f.y) : undefined;
  const marineFeature = f?.layer === "undersea";
  const isDepth =
    water &&
    ["ocean", "lake", "reservoir"].includes(water.class ?? "") &&
    !["river", "fall"].includes(f?.kind ?? "");
  const [depth, setDepth] = useState<DepthReading | null>();
  const [reading, setReading] = useState(
    water ? "Water" : "Reading elevation…",
  );
  const [height, setHeight] = useState("Reading elevation…");
  const [area, setArea] = useState<Area | null>(null);
  const [peaks, setPeaks] =
    useState<Partial<Awaited<ReturnType<typeof mountains>>>>();
  const [places, setPlaces] =
    useState<Partial<Awaited<ReturnType<typeof settlements>>>>();
  const [article, setArticle] = useState<Preview | null>();
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    if (isDepth)
      sampleDepth(point, water, signal)
        .then((v) => {
          if (!signal.aborted) setDepth(v ?? null);
        })
        .catch(() => {
          if (!signal.aborted) setDepth(null);
        });
    const lookup = water
      ? Promise.resolve(undefined)
      : hierarchy(point, signal).catch(() => undefined);
    lookup.then(setArea);
    const pointReading = water ? undefined : elevation(point);
    pointReading?.then(setReading);
    if (city && f) {
      const same = f.x === x && f.y === y;
      const settlementReading =
        same && pointReading
          ? pointReading
          : elevation(new gl.LngLat(f.x, f.y));
      settlementReading.then(setHeight);
    }
    const timer = setTimeout(() => {
      mountains(x, y, signal)
        .then(setPeaks)
        .catch(() => setPeaks({}));
      settlements(x, y, signal)
        .then(setPlaces)
        .catch(() => setPlaces({}));
      if (f && supported) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(24000)]);
        const omitPreview = () => {
          if (!signal.aborted) setArticle(null);
        };
        deadline.addEventListener("abort", omitPreview, { once: true });
        async function load(selected: Selection) {
          if (!selected.name && selected.lakeId) {
            const info = await lakeName(selected, map.getZoom(), deadline);
            if (!info) return;
            deadline.throwIfAborted();
            selected = { ...selected, ...info };
            setFeature(selected);
          }
          if (!selected.name) return;
          const a =
            target || water
              ? await hierarchy(target ?? point, deadline).catch(
                  () => undefined,
                )
              : await lookup;
          deadline.throwIfAborted();
          return preview(
            selected,
            a?.country ?? "",
            a?.code ?? "",
            deadline,
            a?.units.slice(1, 3).map((u) => u.name),
          );
        }
        load(f)
          .then((v) => {
            if (!deadline.aborted) setArticle(v ?? null);
          })
          .catch(omitPreview)
          .finally(() => deadline.removeEventListener("abort", omitPreview));
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  function row(label: string, h?: Hit) {
    return (
      <div className="point-row">
        <span>{label}</span>
        {h ? (
          <div>
            <button
              onClick={() =>
                map.easeTo({
                  center: [h.x, h.y],
                  zoom: Math.max(12, map.getZoom()),
                })
              }
            >
              {h.name}
            </button>{" "}
            ·{" "}
            {h.elevation != null
              ? h.elevation.toLocaleString() + " m"
              : (typeNames[h.kind] ?? h.kind)}{" "}
            · {h.distance.toFixed(2)} km
          </div>
        ) : (
          "Unavailable"
        )}
      </div>
    );
  }
  return (
    <div className="point-panel">
      {f?.name && (
        <>
          <h3>{f.name}</h3>
          <div>{featureType(f, article?.reservoir)}</div>
          {marineFeature && (
            <>
              <Detail label="Marker" value={coords(new gl.LngLat(f.x, f.y))} />
              <Detail
                label="Local grid depth"
                value={
                  f.depth
                    ? "≈ " + f.depth.toLocaleString() + " m"
                    : "Unavailable"
                }
              />
              <div className="point-credit">
                IHO-IOC GEBCO · {f.id} · {f.geometry} · representative location
                {f.depth
                  ? " · GEBCO 2026 · " + method(f.tid ?? 0) + " · not a maximum"
                  : ""}
              </div>
            </>
          )}
          {(summit || f.kind === "pass") && (
            <Detail
              label="Elevation"
              value={
                f.height != null && Number.isFinite(f.height)
                  ? f.height.toLocaleString() + " m"
                  : "Unavailable"
              }
            />
          )}
          {f.kind === "fall" &&
            f.height != null &&
            f.height > 0 &&
            Number.isFinite(f.height) && (
              <Detail label="Height" value={f.height.toLocaleString() + " m"} />
            )}
          {(city || summit || f.kind === "pass" || f.kind === "fall") && (
            <Detail
              label="Coordinates"
              value={coords(new gl.LngLat(f.x, f.y))}
            />
          )}
          {city && (
            <>
              <Detail label="Elevation" value={height} />
              {f.pop ? (
                <details>
                  <summary className="point-row">
                    <span>Population</span>
                    {f.pop.toLocaleString("en")} (
                    {[f.year, f.populationSource].filter(Boolean).join(" · ")})
                  </summary>
                  {f.scope}
                </details>
              ) : (
                <Detail label="Population" value="Unknown" />
              )}
            </>
          )}
          {f.kind === "river" && f.riverLength && (
            <Detail label="Length" value={f.riverLength} />
          )}
          {supported && article === undefined && (
            <div role="status" className="wiki-check">
              Checking Wikipedia…
            </div>
          )}
          {article && (
            <div className="point-article">
              {article.photo && (
                <a
                  href={article.photo.file}
                  target="_blank"
                  rel="noreferrer"
                  title={article.photo.credit}
                  aria-label={"Image credit · " + article.photo.credit}
                >
                  <img
                    src={article.photo.src}
                    alt=""
                    onError={(e) => {
                      e.currentTarget.parentElement!.hidden = true;
                    }}
                  />
                  Image credit
                </a>
              )}
              <a href={article.url} target="_blank" rel="noreferrer">
                {article.title} ↗
              </a>
              <div>{article.intro}</div>
              Wikipedia contributors ·{" "}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA
              </a>
            </div>
          )}
        </>
      )}
      <h4>Map point</h4>
      <div className="point-row">
        <span>Coordinates</span>
        {coords(point)}
      </div>
      {isDepth ? (
        <>
          <Detail
            label="Water depth"
            value={
              depth === undefined
                ? "Checking depth…"
                : depth
                  ? "≈ " + depth.depth.toLocaleString() + " m"
                  : "Depth unavailable"
            }
          />
          {depth && (
            <div className="point-credit">
              {depth.source} · {depth.method} · {depth.datum}
              {depth.tid ? " · TID " + depth.tid : ""}
            </div>
          )}
        </>
      ) : (
        <div className="point-row point-elevation">
          <span>Elevation</span>
          {reading}
        </div>
      )}
      {!water &&
        (area
          ? area.units.map(({ type, name }, i) => (
              <div className="point-row point-unit" key={i}>
                <span>{type}</span>
                {name}
              </div>
            ))
          : area === null
            ? "Checking regions…"
            : "Administrative data unavailable")}
      <button
        className="start-profile"
        title="Start elevation profile here"
        onClick={onProfile}
      >
        <ChartSpline size={15} aria-hidden="true" />
        Elevation profile
      </button>
      <h4>Nearby places · within {radiusKm} km</h4>
      {places ? (
        <>
          {row("Settlement", places.closest)}
          {(!places.town || places.town.id !== places.closest?.id) &&
            row("City or town", places.town)}
        </>
      ) : (
        <div>Checking settlements…</div>
      )}
      {peaks ? (
        <>
          {row(
            peaks.closest && peaks.closest.id === peaks.highest?.id
              ? "Closest & highest"
              : "Closest peak",
            peaks.closest,
          )}
          {(!peaks.highest || peaks.highest.id !== peaks.closest?.id) &&
            row("Highest peak", peaks.highest)}
        </>
      ) : (
        <div>Checking summits…</div>
      )}
      <div className="point-credit">OpenFreeMap places · GeoNames summits</div>
      {directions && (
        <a
          className="point-directions"
          href={`https://www.google.com/maps/dir/?${directions}`}
          target="_blank"
          rel="noopener noreferrer"
          title="Open Google Maps. Routes may stop short of remote destinations."
        >
          Get directions <ExternalLink size={13} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
