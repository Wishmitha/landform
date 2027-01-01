import { depthCredit } from "./bathymetry";
import { attribution as boundaryCredit } from "./boundaries";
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

export const siteBase =
  import.meta.env.MODE === "mobile" ? "https://landform.earth" : "";

const sourceGroups = [
  ["Terrain and elevation", 'a[href*="mapterhorn.com"]'],
  ["Ocean and lake depths", 'a[href="/depth-sources.html"]'],
  [
    "Settlements and geographic information",
    'a[href="/features/credits.html"]',
  ],
  ["Administrative boundaries", 'a[href="/admin/credits.html"]'],
  [
    "Base map",
    'a[href*="openfreemap.org"], a[href*="openmaptiles.org"], a[href*="openstreetmap.org"]',
  ],
];

export function installCredits(map: gl.Map) {
  const pages = [
    ["about", "About Landform"],
    ["support", "Support"],
    ["privacy", "Privacy"],
  ];
  map.addControl(
    new gl.AttributionControl({
      compact: true,
      customAttribution: [
        boundaryCredit,
        depthCredit,
        ...pages.map(
          ([slug, name]) =>
            `<a href="${siteBase}/${slug}" target="_blank" rel="noopener">${name}</a>`,
        ),
      ],
    }),
  );
  const credits = map
    .getContainer()
    .querySelector<HTMLDetailsElement>("details.maplibregl-ctrl-attrib")!;
  credits.classList.remove("maplibregl-compact-show");
  credits.open = false;
  const button = credits.querySelector("summary")!;
  button.title = "Landform information and data sources";
  button.setAttribute("aria-label", button.title);
  const inner = credits.querySelector<HTMLElement>(
    ".maplibregl-ctrl-attrib-inner",
  )!;
  const strip = document.createElement("div");
  strip.className = "map-credit-line";
  credits.after(strip);

  // MapLibre replaces its sanitised attribution nodes as source metadata arrives.
  function groupCredits() {
    observer.disconnect();
    const content = document.createDocumentFragment();
    function row(label: string, links: HTMLAnchorElement[]) {
      if (!links.length) return;
      const block = document.createElement("div");
      const title = document.createElement("span");
      title.textContent = label;
      block.append(title);
      links.forEach((link, i) => {
        if (i) block.append(" · ");
        block.append(link);
      });
      content.append(block);
    }
    const heading = document.createElement("h2");
    heading.textContent = "Data sources";
    row(
      "Landform",
      pages.map(
        ([slug]) =>
          inner.querySelector<HTMLAnchorElement>(
            `a[href="${siteBase}/${slug}"]`,
          )!,
      ),
    );
    content.append(heading);
    strip.replaceChildren();
    for (const [label, selector] of sourceGroups) {
      const links = Array.from(
        inner.querySelectorAll<HTMLAnchorElement>(selector),
      );
      for (const link of links) {
        if (link.hostname.endsWith("openstreetmap.org")) {
          link.textContent = "© OpenStreetMap contributors";
        }
        if (/mapterhorn|openmaptiles|openstreetmap/.test(link.hostname)) {
          strip.append(link.cloneNode(true));
        }
      }
      row(label, links);
    }
    // Keep other source notices even if they do not have a link.
    for (const node of Array.from(inner.childNodes)) {
      if (
        node.nodeType === Node.TEXT_NODE &&
        ["", "|", "Data from"].includes(node.textContent?.trim() ?? "")
      )
        continue;
      content.append(node);
    }
    const disclaimer = document.createElement("footer");
    disclaimer.textContent = "Not for navigation";
    content.append(disclaimer);
    inner.replaceChildren(content);
    observer.observe(inner, { childList: true });
  }
  const observer = new MutationObserver(groupCredits);
  groupCredits();
  map.once("remove", () => observer.disconnect());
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
