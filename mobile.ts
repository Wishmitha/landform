// Only the packaged build enters here. The website still starts at main.tsx.
import "./main";
import "./mobile.css";
import { App } from "@capacitor/app";
import { AppLauncher } from "@capacitor/app-launcher";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";

const credits = new Set([
  "/features/credits.html",
  "/admin/credits.html",
  "/depth-sources.html",
]);

async function external(url: URL) {
  if (url.hostname === "www.google.com" && url.pathname.startsWith("/maps/")) {
    const result = await AppLauncher.openUrl({ url: url.href }).catch(
      () => null,
    );
    if (result?.completed) return;
  }
  await Browser.open({ url: url.href });
}

function links(event: MouseEvent) {
  const link = (event.target as Element)?.closest<HTMLAnchorElement>("a[href]");
  if (!link) return;
  const url = new URL(link.href);
  if (
    url.protocol === location.protocol &&
    url.host === location.host &&
    credits.has(url.pathname)
  ) {
    event.preventDefault();
    // Keep local attribution pages local, even when offline.
    const dialog = document.createElement("dialog");
    const frame = document.createElement("iframe");
    frame.title = "Data sources";
    frame.src = url.href;
    frame.onload = () =>
      frame.contentDocument?.addEventListener("click", links, true);
    const close = document.createElement("button");
    close.textContent = "Close sources";
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.append(close, frame);
    document.body.append(dialog);
    dialog.showModal();
  } else if (url.protocol === "https:") {
    event.preventDefault();
    void external(url).catch(() => window.alert("Unable to open link."));
  }
}

if (Capacitor.isNativePlatform()) {
  document.addEventListener("click", links, true);
  // WKWebView can shrink only the visual viewport when the keyboard appears.
  const viewport = window.visualViewport;
  if (viewport) {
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
  void App.addListener("resume", () => {
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  });
  if (Capacitor.getPlatform() === "android") {
    void App.addListener("backButton", () => {
      const dialog = document.querySelector("dialog");
      if (dialog) return dialog.close();
      if (document.querySelector(".suggestions")) {
        document
          .querySelector("input")
          ?.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
        return;
      }
      for (const selector of [
        ".layers[aria-expanded=true]",
        ".symbols[open] summary",
        ".point-popup .maplibregl-popup-close-button",
        ".profile-prompt button",
        ".tour-top button",
        ".profile-heading > button:last-child",
      ]) {
        const button = document.querySelector<HTMLElement>(selector);
        if (button) return button.click();
      }
      void App.minimizeApp();
    });
  }
}
