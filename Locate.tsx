import { useEffect, useRef, useState, type RefObject } from "react";
import { Compass, LoaderCircle, LocateFixed, X } from "lucide-react";
import gl from "maplibre-gl";

type CompassEvent = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

function track(
  map: gl.Map,
  ready: () => void,
  fail: (message: string) => void,
  notify: (message: string) => void,
) {
  const dot = document.createElement("div");
  dot.className = "location-dot";
  dot.setAttribute("aria-label", "Your location");
  const circle = document.createElement("div");
  circle.className = "maplibregl-user-location-accuracy-circle";
  const cone = document.createElement("div");
  cone.className = "location-cone";
  cone.hidden = true;
  dot.append(circle, cone);
  const marker = new gl.Marker({
    element: dot,
    rotationAlignment: "map",
    subpixelPositioning: true,
  });
  let position: gl.LngLat | undefined;
  let metres = 0;
  let stopped = false;
  let heading: number | undefined;
  let sensorCheck: number | undefined;
  let expiry: number | undefined;
  const listeners = new AbortController();

  function recenter() {
    if (!position) return;
    const bounds = gl.LngLatBounds.fromLngLat(position, Math.max(metres, 10));
    map.fitBounds(bounds, {
      maxZoom: 14,
      bearing: map.getBearing(),
      linear: true,
      padding: Math.min(48, map.getContainer().clientHeight / 5),
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : 850,
    });
  }

  function resize() {
    if (!position) return;
    const scale =
      gl.MercatorCoordinate.fromLngLat(
        position,
      ).meterInMercatorCoordinateUnits();
    const diameter = 2 * metres * scale * 512 * 2 ** map.getZoom();
    circle.style.width = circle.style.height = diameter + "px";
  }

  function rotate() {
    if (heading === undefined) return;
    const angle =
      screen.orientation?.angle ??
      (window as Window & { orientation?: number }).orientation ??
      0;
    cone.style.transform = `rotate(${heading + angle}deg)`;
    cone.hidden = false;
  }

  function orient(event: Event) {
    const e = event as CompassEvent;
    const accuracy = e.webkitCompassAccuracy;
    const compass = e.webkitCompassHeading;
    if (compass == null && !e.absolute) return;
    const value = compass ?? (e.alpha == null ? NaN : 360 - e.alpha);
    if (
      !(value >= 0 && value <= 360) ||
      (accuracy != null && !(accuracy >= 0 && accuracy <= 45))
    ) {
      heading = undefined;
      cone.hidden = true;
      return;
    }
    if (heading === undefined) notify("");
    // Smooth along the short arc, including through north.
    heading =
      heading === undefined
        ? value
        : (heading + 0.25 * (((value - heading + 540) % 360) - 180) + 360) %
          360;
    rotate();
    window.clearTimeout(expiry);
    expiry = window.setTimeout(() => {
      heading = undefined;
      cone.hidden = true;
    }, 10000);
  }

  function listen() {
    if (stopped) return;
    notify("");
    const { signal } = listeners;
    window.clearTimeout(sensorCheck);
    sensorCheck = window.setTimeout(() => {
      if (position && heading === undefined)
        notify("No compass reading. Showing location only.");
    }, 5000);
    window.addEventListener("deviceorientationabsolute", orient, { signal });
    window.addEventListener("deviceorientation", orient, { signal });
    screen.orientation?.addEventListener("change", rotate, { signal });
    window.addEventListener("orientationchange", rotate, { signal });
  }

  const update = ({
    coords,
  }: {
    coords: Pick<GeolocationCoordinates, "longitude" | "latitude" | "accuracy">;
  }) => {
    if (stopped) return;
    const first = !position;
    position = new gl.LngLat(coords.longitude, coords.latitude);
    metres = coords.accuracy;
    marker.setLngLat(position);
    resize();
    if (first) {
      marker.addTo(map);
      map.on("zoom", resize);
      if (!request) listen();
      ready();
      recenter();
    }
  };
  const options = {
    enableHighAccuracy: true,
    timeout: 20000,
    maximumAge: 10000,
  };
  let clear: () => void;
  if (import.meta.env.MODE === "mobile") {
    let cancel: (() => void) | undefined;
    clear = () => cancel?.();
    const failed = (error: { code?: string }) => {
      if (!stopped)
        fail(
          error?.code === "OS-PLUG-GLOC-0003"
            ? "Location denied. Allow location in device settings and retry."
            : "Location unavailable. Check device settings and retry.",
        );
    };
    void import("@capacitor/geolocation")
      .then(async ({ Geolocation }) => {
        if (stopped) return;
        const id = await Geolocation.watchPosition(options, (pos, err) => {
          if (pos) update(pos);
          else if (err) failed(err);
        });
        cancel = () => {
          void Geolocation.clearWatch({ id }).catch(() => {});
        };
        if (stopped) cancel();
      })
      .catch(failed);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden && !stopped)
          fail("Location stopped while in background.");
      },
      { signal: listeners.signal },
    );
  } else {
    const watch = navigator.geolocation.watchPosition(
      update,
      (error) => {
        if (stopped) return;
        fail(
          error.code === 1
            ? "Location denied. Allow location in browser settings and retry."
            : error.code === 3
              ? "Location timed out. Try Locate me again."
              : "Location unavailable. Try Locate me again.",
        );
      },
      options,
    );

    clear = () => navigator.geolocation.clearWatch(watch);
  }
  const request = (
    window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: (absolute: boolean) => Promise<PermissionState>;
    }
  )?.requestPermission;
  return {
    recenter,
    enableCompass:
      request &&
      (async () => {
        try {
          if ((await request.call(DeviceOrientationEvent, true)) === "granted")
            return listen();
        } catch {
          /* Sensor access can be blocked independently of location. */
        }
        if (!stopped) notify("Compass unavailable. Location is still active.");
      }),
    stop() {
      stopped = true;
      clear();
      listeners.abort();
      window.clearTimeout(sensorCheck);
      window.clearTimeout(expiry);
      map.off("zoom", resize);
      marker.remove();
    },
  };
}

export function Locate({ map }: { map: RefObject<gl.Map | null> }) {
  const session = useRef<ReturnType<typeof track> | null>(null);
  const [state, setState] = useState<"off" | "loading" | "active">("off");
  const [message, notify] = useState("");
  useEffect(() => () => session.current?.stop(), []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => notify(""), 7000);
    return () => window.clearTimeout(timer);
  }, [message]);

  function stop(message = "") {
    session.current?.stop();
    session.current = null;
    setState("off");
    notify(message);
  }

  function locate() {
    if (session.current) return session.current.recenter();
    if (import.meta.env.MODE !== "mobile" && !window.isSecureContext)
      return notify("Location requires HTTPS or localhost.");
    if (
      (import.meta.env.MODE !== "mobile" && !navigator.geolocation) ||
      !map.current
    )
      return notify("Location unavailable in this browser.");
    notify("");
    setState("loading");
    try {
      session.current = track(
        map.current,
        () => setState("active"),
        stop,
        notify,
      );
    } catch {
      stop("Location unavailable. Check browser permissions and retry.");
    }
  }

  return (
    <>
      <button
        title="Locate me"
        aria-label="Locate me"
        onClick={locate}
        aria-busy={state === "loading"}
        className={state === "active" ? "located" : ""}
      >
        {state === "loading" ? (
          <LoaderCircle className="locating" />
        ) : (
          <LocateFixed />
        )}
      </button>
      {state === "active" && session.current?.enableCompass && (
        <button
          title="Enable compass"
          aria-label="Enable compass"
          onClick={session.current.enableCompass}
        >
          <Compass />
        </button>
      )}
      {state !== "off" && (
        <button
          title="Stop location tracking"
          aria-label="Stop location tracking"
          onClick={() => stop()}
        >
          <X />
        </button>
      )}
      {message && (
        <span className="location-message" role="status">
          {message}
        </span>
      )}
    </>
  );
}
