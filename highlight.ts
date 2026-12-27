import gl from "maplibre-gl";
import { loadShard } from "./coverage";
import { featureFile, matchRadius, watchGazetteer } from "./features";
import { pointResult, resolvePoint, zoomFor, type Hit } from "./search";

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
  let unwatch: (() => void) | undefined;
  let follow = true;
  function moved(event: { searchNavigation?: unknown }) {
    if (event.searchNavigation !== marker) follow = false;
  }
  const navigation = { searchNavigation: marker };
  function pointZoom(zoom: number) {
    const radius = matchRadius(hit.kind);
    if (!pointResult(hit)) return zoom;
    let current: Hit | undefined;
    function show(target?: Hit) {
      el.classList.toggle("search-fallback", !target);
      el.dataset.feature = target?.id ?? "";
      const name = target?.name ?? hit.name;
      tag.textContent = name + " ×";
      tag.title = target
        ? "Clear selection"
        : "Search coordinates · Clear selection";
      tag.setAttribute("aria-label", "Clear selection: " + name);
      marker.setLngLat(target?.xy ?? hit.xy);
    }
    show(hit.native ? hit : undefined);
    if (!radius) return zoom;
    map.on("movestart", moved);
    unwatch = watchGazetteer(map, (features) => {
      if (
        cleared ||
        (!follow && !map.getBounds().contains(current?.xy ?? hit.xy))
      )
        return;
      const target = resolvePoint(hit, features, current);
      if (target) current = target;
      if (!target && current) return;
      show(target);
      if (!follow) return;
      const center = target?.xy ?? hit.xy;
      const finalZoom = Math.max(zoom, zoomFor(target ?? hit, map));
      if (
        map.getCenter().distanceTo(gl.LngLat.convert(center)) < 0.2 &&
        Math.abs(map.getZoom() - finalZoom) < 0.001
      )
        return;
      map.easeTo(
        {
          center,
          zoom: finalZoom,
          duration: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? 0
            : 300,
        },
        navigation,
      );
    });
    // Include the renderer's matching neighbourhood even on a narrow screen.
    // The normal tile/shard loader then supplies the final detail view.
    if (hit.native) return zoom;
    const box = map.getContainer();
    const unit = gl.MercatorCoordinate.fromLngLat(
      hit.xy,
    ).meterInMercatorCoordinateUnits();
    const fit = Math.log2(
      Math.min(box.clientWidth, box.clientHeight) / (2.1 * radius * 512 * unit),
    );
    return Math.min(zoom, Math.max(10, fit));
  }
  function fly() {
    if (cleared) return;
    const options = {
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : 1100,
    };
    if (hit.bounds) {
      const box = map.getContainer();
      map.fitBounds(hit.bounds, {
        ...options,
        padding: Math.min(64, box.clientWidth * 0.14, box.clientHeight * 0.16),
        bearing: map.getBearing(),
        maxZoom: 14,
      });
    } else
      map.flyTo(
        { ...options, center: hit.xy, zoom: pointZoom(zoomFor(hit, map)) },
        navigation,
      );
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
    unwatch?.();
    map.off("movestart", moved);
    marker.remove();
    map.off("load", fly);
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  };
}
