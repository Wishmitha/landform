import type gl from "maplibre-gl";
import { maxWaypoints, routeSamples, type Sample } from "./transect";

export function lineCoordinates(path: Sample[]) {
  return path.map(({ point }): [number, number] => [
    point.lng,
    Math.max(-85.05112877, Math.min(85.05112877, point.lat)),
  ]);
}

// Keep controls outside MapLibre's gesture container. Only handles capture
// pointers, so a drag starting anywhere else still pans the map.
export function editRoute(
  map: gl.Map,
  initial: Sample[],
  revise: (controls?: gl.LngLat[]) => void,
) {
  const canvas = map.getCanvas();
  const root = document.createElement("div");
  root.className = "route-editor";
  map.getContainer().append(root);
  const plus = document.createElement("span");
  plus.className = "route-plus";
  plus.textContent = "+";
  plus.hidden = true;
  const remove = document.createElement("button");
  remove.textContent = "Remove waypoint";
  remove.className = "route-remove";
  remove.hidden = true;
  root.append(plus, remove);
  let path = initial;
  let coords = lineCoordinates(path);
  let disposed = false;
  let controls = [initial[0].point, initial.at(-1)!.point];
  let selected = -1;
  let dragging = false;
  const handles: HTMLButtonElement[] = [];
  const position = (el: HTMLElement, x: number, y: number) => {
    el.style.left = x + "px";
    el.style.top = y + "px";
  };
  function project(p: gl.LngLat) {
    const lng = p.lng + 360 * Math.round((map.getCenter().lng - p.lng) / 360);
    return map.project([lng, p.lat]);
  }
  function layout() {
    plus.hidden = true;
    handles.forEach((el, i) => {
      const { x, y } = project(controls[i + 1]);
      position(el, x, y);
      if (selected === i + 1)
        position(
          remove,
          Math.max(78, Math.min(root.clientWidth - 78, x)),
          y < 60 ? y + 38 : y - 38,
        );
    });
    remove.hidden = selected < 0;
  }
  function draw(samples: Sample[]) {
    map.getSource<gl.GeoJSONSource>("transect")?.setData({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: lineCoordinates(samples) },
    });
  }
  function commit(next: gl.LngLat[]) {
    const samples = routeSamples(next);
    if (!samples) return false;
    controls = next;
    path = samples;
    coords = lineCoordinates(samples);
    selected = -1;
    draw(path);
    revise(controls);
    handles.forEach((el) => el.remove());
    handles.length = 0;
    for (let i = 1; i < controls.length - 1; i++) addHandle(i);
    layout();
    return true;
  }
  remove.onclick = () => {
    if (selected <= 0 || selected >= controls.length - 1) return;
    const next = controls.filter((_, i) => i !== selected);
    // A loop can return to the previous point. Merge coincident neighbours
    // when removing the bend, always retaining both fixed endpoints.
    if (next[selected - 1].distanceTo(next[selected]) < 1)
      next.splice(selected === next.length - 1 ? selected - 1 : selected, 1);
    commit(next);
  };
  function addHandle(index: number) {
    const el = document.createElement("button");
    el.className = "route-handle";
    el.title = "Waypoint " + index + " · Drag to move or select to remove";
    el.setAttribute("aria-label", el.title);
    root.append(el);
    handles.push(el);
    el.onclick = () => {
      selected = selected === index ? -1 : index;
      layout();
    };
    el.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0 || dragging) return;
      el.setPointerCapture(e.pointerId);
      const start = project(controls[index]);
      let next: gl.LngLat[] | undefined;
      el.onpointermove = (event) => {
        if (disposed || event.pointerId !== e.pointerId) return;
        const dx = event.clientX - e.clientX,
          dy = event.clientY - e.clientY;
        if (!next && Math.hypot(dx, dy) < 3) return;
        const candidate = controls.slice();
        candidate[index] = map.unproject([start.x + dx, start.y + dy]).wrap();
        const samples = routeSamples(candidate);
        if (!samples) return;
        if (!next) {
          dragging = true;
          selected = -1;
          layout();
          revise();
        }
        next = candidate;
        position(el, start.x + dx, start.y + dy);
        draw(samples);
      };
      const finish = (event: PointerEvent) => {
        if (disposed || event.pointerId !== e.pointerId) return;
        el.onpointermove =
          el.onpointerup =
          el.onpointercancel =
          el.onlostpointercapture =
            null;
        dragging = false;
        if (!next) return;
        if (event.type === "pointerup") commit(next);
        else {
          layout();
          draw(path);
          revise(controls);
        }
      };
      el.onpointerup = el.onpointercancel = el.onlostpointercapture = finish;
    };
  }
  // Closest point on the actual projected sample edges, including world copies.
  function nearest(x: number, y: number, radius: number) {
    if (dragging || controls.length >= maxWaypoints + 2) return;
    if (
      controls.some((p) => {
        const q = project(p);
        return Math.hypot(q.x - x, q.y - y) < 15;
      })
    )
      return;
    const cursor = map.unproject([x, y]);
    let best;

    for (let i = 1; i < coords.length; i++) {
      const [a, latA] = coords[i - 1],
        [b, latB] = coords[i];
      const offset = 360 * Math.round((cursor.lng - (a + b) / 2) / 360);
      const p = map.project([a + offset, latA]),
        q = map.project([b + offset, latB]);
      const dx = q.x - p.x,
        dy = q.y - p.y;
      if (!dx && !dy) continue;
      const t = Math.max(
        0,
        Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy)),
      );
      const u = p.x + t * dx,
        v = p.y + t * dy;
      const distance = Math.hypot(u - x, v - y);
      if (distance < radius) {
        radius = distance;
        best = { x: u, y: v, index: (path[i].segment ?? 0) + 1 };
      }
    }
    return best;
  }
  function hover(e: PointerEvent) {
    if (e.pointerType !== "mouse" || e.buttons || map.isMoving()) return hide();
    const hit = nearest(e.offsetX, e.offsetY, 11);
    plus.hidden = !hit;
    if (hit) position(plus, hit.x, hit.y);
  }
  function hide() {
    plus.hidden = true;
  }
  // MapLibre has already distinguished a tap from a pan at this point.
  function insert(e: gl.MapMouseEvent) {
    const hit = nearest(
      e.point.x,
      e.point.y,
      (e.originalEvent as PointerEvent).pointerType === "touch" ? 22 : 11,
    );
    if (!hit) {
      selected = -1;
      layout();
      return false;
    }
    const next = controls.slice();
    next.splice(hit.index, 0, map.unproject([hit.x, hit.y]).wrap());
    return commit(next);
  }
  canvas.addEventListener("pointermove", hover);
  canvas.addEventListener("pointerleave", hide);
  map.on("move", layout);
  return {
    insert,
    dispose() {
      disposed = true;
      map.off("move", layout);
      canvas.removeEventListener("pointermove", hover);
      canvas.removeEventListener("pointerleave", hide);
      root.remove();
    },
  };
}
