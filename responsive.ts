import gl from "maplibre-gl";

export const phoneLayout =
  "(max-width: 760px), (max-height: 510px) and (max-width: 1050px)";

export function installCredits(map: gl.Map) {
  const phone = matchMedia(phoneLayout);
  let control: gl.AttributionControl;
  let observer: MutationObserver | undefined;
  function update() {
    observer?.disconnect();
    if (control) map.removeControl(control);
    control = new gl.AttributionControl({ compact: phone.matches });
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
