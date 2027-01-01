import gl from "maplibre-gl";
import { useLayoutEffect, useSyncExternalStore } from "react";
import phoneStyles from "./mobile.css?inline";

export const phoneLayout =
  "(max-width: 760px), (max-height: 510px) and (max-width: 1050px)";

// The existing compact breakpoints also apply to narrow desktop windows.
// Only a touch-first phone or the packaged app gets the unified Map key.
const phoneBrowser = matchMedia(
  "(pointer: coarse) and (hover: none) and (max-width: 600px), " +
    "(pointer: coarse) and (hover: none) and (max-height: 510px) and (max-width: 1050px)",
);
function subscribePhone(change: () => void) {
  phoneBrowser.addEventListener("change", change);
  return () => phoneBrowser.removeEventListener("change", change);
}

export function usePhonePresentation() {
  const phone = useSyncExternalStore(
    subscribePhone,
    () => import.meta.env.MODE === "mobile" || phoneBrowser.matches,
  );
  useLayoutEffect(() => {
    if (!phone) return;
    const style = document.createElement("style");
    style.textContent = phoneStyles;
    document.head.append(style);
    return () => style.remove();
  }, [phone]);
  return phone;
}

export function installCredits(map: gl.Map) {
  const phone = matchMedia(phoneLayout);
  // The packaged app opens these public pages in the system browser.
  const base =
    import.meta.env.MODE === "mobile" ? "https://landform.earth" : "";
  const customAttribution = [
    `<a href="${base}/about" target="_blank" rel="noopener">About Landform</a>`,
    `<a href="${base}/privacy" target="_blank" rel="noopener">Privacy</a>`,
    `<a href="${base}/support" target="_blank" rel="noopener">Support</a>`,
  ];
  let control: gl.AttributionControl;
  let observer: MutationObserver | undefined;
  function update() {
    observer?.disconnect();
    if (control) map.removeControl(control);
    control = new gl.AttributionControl({
      compact: phone.matches,
      customAttribution,
    });
    map.addControl(control);
    if (!phone.matches) return;

    // MapLibre expands compact credits when the first attribution arrives.
    // Collapse once, then leave subsequent toggles to the built-in control.
    const credits = map
      .getContainer()
      .querySelector<HTMLDetailsElement>("details.maplibregl-ctrl-attrib")!;
    const collapse = () => {
      if (!credits.classList.contains("maplibregl-compact")) return;
      observer?.disconnect();
      credits.classList.remove("maplibregl-compact-show");
      credits.open = false;
    };
    observer = new MutationObserver(collapse);
    observer.observe(credits, { attributeFilter: ["class"] });
    collapse();
  }
  update();
  phone.addEventListener("change", update);
  map.once("remove", () => {
    observer?.disconnect();
    phone.removeEventListener("change", update);
  });
}

// Mobile browsers can shrink only the visual viewport when the keyboard appears.
const viewport = window.visualViewport;
if (viewport && matchMedia("(any-pointer: coarse)").matches) {
  const fitSearch = () =>
    document.documentElement.style.setProperty(
      "--keyboard-height",
      Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) +
        "px",
    );
  viewport.addEventListener("resize", fitSearch);
  viewport.addEventListener("scroll", fitSearch);
  fitSearch();
}
