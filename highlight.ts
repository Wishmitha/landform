import gl from "maplibre-gl";
import { loadShard } from "./coverage";
import { featureFile } from "./features";
import { nativeAnchor, zoomFor, type Hit } from "./search";

let outlines: Promise<Record<string, GeoJSON.Geometry>> | undefined;

export function highlight(map: gl.Map, hit: Hit, dismiss: () => void) {
  const el = document.createElement("div");
  el.className = "search-target";
  const tag = document.createElement("button");
  tag.textContent = hit.name + " ×";
  tag.title = "Clear selection";
  tag.setAttribute("aria-label", "Clear selection: " + hit.name);
  tag.onclick = (e) => {
    e.stopPropagation();
    dismiss();
  };
  el.append(tag);
  const marker = new gl.Marker({ element: el, subpixelPositioning: true })
    .setLngLat(hit.xy)
    .addTo(map);
  let cleared = false;
  const id = "search-outline";
  const paint = {
    "line-color": "#aa254e",
    "line-opacity": 0.78,
    "line-width": 3,
  };
  function draw(data: GeoJSON.Geometry) {
    if (cleared) return;
    map.addSource(id, {
      type: "geojson",
      data: { type: "Feature", geometry: data, properties: {} },
    });
    map.addLayer(
      {
        id,
        type: "line",
        source: id,
        paint,
        ...(hit.lines
          ? { maxzoom: 9 }
          : hit.kind === "lake" || hit.kind === "reservoir"
            ? { maxzoom: 12 }
            : {}),
      },
      "riverNames",
    );
  }
  async function align() {
    if (map.isMoving()) return;
    const data = await map.getSource<gl.GeoJSONSource>("gazetteer")?.getData();
    if (cleared || data?.type !== "FeatureCollection") return;
    const anchor = nativeAnchor(hit, data.features);
    if (anchor && map.getBounds().contains(anchor)) {
      marker.setLngLat(anchor);
      stopAligning();
    }
  }
  function updated(e: gl.MapSourceDataEvent) {
    if (e.sourceId === "gazetteer" && e.isSourceLoaded) void align();
  }
  let timeout: number | undefined;
  function stopAligning() {
    clearTimeout(timeout);
    map.off("sourcedata", updated);
    map.off("moveend", align);
  }
  function fly() {
    if (cleared) return;
    const options = {
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : 1100,
    };
    if (!hit.bounds && !hit.native && zoomFor(hit, map) >= 12) {
      map.on("sourcedata", updated);
      map.once("moveend", align);
      timeout = window.setTimeout(stopAligning, 15000);
    }
    if (hit.bounds) {
      const box = map.getContainer();
      map.fitBounds(hit.bounds, {
        ...options,
        padding: Math.min(64, box.clientWidth * 0.14, box.clientHeight * 0.16),
        bearing: map.getBearing(),
        maxZoom: 14,
      });
    } else map.flyTo({ ...options, center: hit.xy, zoom: zoomFor(hit, map) });
    if (hit.lines) draw({ type: "MultiLineString", coordinates: hit.lines });
    else if (hit.iso) {
      void loadShard("countries/" + hit.iso)
        .then(({ parts }) => {
          draw({
            type: "MultiPolygon",
            coordinates: parts.map(([, g]) => g.coordinates),
          });
        })
        .catch(() => {
          /* The representative marker remains usable offline. */
        });
    } else if (hit.id?.startsWith("lake-")) {
      const key = hit.id;
      outlines ??= featureFile<Record<string, GeoJSON.Geometry>>("outlines");
      void outlines
        .then((data) => {
          if (data[key]) draw(data[key]);
        })
        .catch(() => {
          outlines = undefined;
        });
    } else if (hit.waterId != null) {
      const river = hit.kind === "river";
      map.addLayer(
        {
          id,
          type: "line",
          source: "atlas",
          "source-layer": river ? "waterway" : "water",
          filter: [
            "all",
            ["==", ["id"], hit.waterId],
            ["==", ["get", "class"], river ? "river" : "lake"],
          ],
          paint,
        },
        "riverNames",
      );
    }
  }
  if (map.getLayer("riverNames")) fly();
  else map.once("load", fly);
  return () => {
    cleared = true;
    stopAligning();
    marker.remove();
    map.off("load", fly);
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  };
}
