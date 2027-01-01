// Verify the two synced trees, then exercise the Android web payload in Chrome.
// This test cannot verify the OS WebView, permissions or native plugin bridge.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { preview } from "vite";
import { chromium } from "playwright";
import { createWorker } from "./bathymetry/worker.mjs";

function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(dir.length + 1))
    .sort();
}
const android = "android/app/src/main/assets";
const expected = files("dist-mobile");
assert(!expected.some((name) => name.endsWith(".gz")));
for (const dir of ["admin", "features"]) {
  for (const name of files("public/" + dir).filter((name) =>
    name.endsWith(".gz"),
  )) {
    const path = join(dir, name);
    assert(
      readFileSync(join("public", path)).equals(
        readFileSync(join("dist-mobile", path + ".bin")),
      ),
      path,
    );
  }
}
assert(!expected.some((x) => /^(bathymetry|\.)/.test(x)));
assert(
  readFileSync("dist-mobile/index.html", "utf8").includes("viewport-fit=cover"),
);
for (const parent of [android, "ios/App/App"]) {
  const dir = parent + "/public";
  const config = JSON.parse(
    readFileSync(parent + "/capacitor.config.json", "utf8"),
  );
  assert(!config.server.url);
  assert.deepEqual(
    files(dir).filter((x) => !/^cordova(_plugins)?\.js$/.test(x)),
    expected,
  );
  let bytes = 0;
  for (const key of expected) {
    const data = readFileSync(join(dir, key));
    assert(data.equals(readFileSync(join("dist-mobile", key))), key);
    bytes += data.length;
  }
  console.log(dir, expected.length, "files", bytes, "bytes");
}
const worker = createWorker({ grids: [] });
for (const origin of [
  "https://localhost",
  "capacitor://localhost",
  "https://example.invalid",
]) {
  const r = await worker.fetch(
    new Request("https://test.invalid/v1/manifest.json", {
      method: "OPTIONS",
      headers: { origin },
    }),
  );
  assert.equal(r.status, origin.endsWith("localhost") ? 204 : 403);
  assert.equal(
    r.headers.get("Access-Control-Allow-Origin"),
    r.ok ? origin : null,
  );
}

const server = await preview({
  build: { outDir: android + "/public" },
  preview: { host: "127.0.0.1", port: 5191, strictPort: true },
});
let browser;
try {
  browser = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  });
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const seen = new Set();
  p.on("response", (r) => {
    if (r.ok()) seen.add(new URL(r.url()).hostname);
  });
  await p.goto("http://127.0.0.1:5191");
  await p.getByText("Skip", { exact: true }).tap();
  await p.locator(".status").waitFor({ state: "hidden", timeout: 60000 });
  assert(
    await p
      .locator("canvas.maplibregl-canvas")
      .evaluate((c) => !!c.getContext("webgl2")),
  );
  console.log(
    "Initial map ready (ms)",
    await p.evaluate(() => Math.round(performance.now())),
    [...seen],
  );
  for (const host of ["tiles.openfreemap.org", "tiles.mapterhorn.com"])
    assert(seen.has(host));
  await p.locator(".maplibregl-ctrl-attrib-button").tap();
  for (const page of ["about", "privacy", "support"]) {
    await p
      .locator(
        `.maplibregl-ctrl-attrib a[href="https://landform.earth/${page}"]`,
      )
      .waitFor();
  }
  await p.locator(".maplibregl-ctrl-attrib-button").tap();
  const key = p.locator(".key-box");
  const toggle = p.locator(".key-trigger");
  const symbols = p.getByRole("tab", { name: "Map symbols" });
  assert.equal(await key.count(), 0);
  await toggle.tap();
  await p.locator("aside footer").first().waitFor();
  const labelsFit = () =>
    p.locator(".key-scroll").evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return [...el.querySelectorAll("footer span,.boundary-key span")].every(
        (label) => {
          const range = document.createRange();
          range.selectNodeContents(label);
          return [...range.getClientRects()].every(
            (r) => r.left >= bounds.left && r.right <= bounds.right,
          );
        },
      );
    });
  assert(await labelsFit());
  const portrait = await key.boundingBox();
  if (process.env.SHOTS) await p.screenshot({ path: "/tmp/lf-a-391.png" });
  await symbols.tap();
  assert.deepEqual(await key.boundingBox(), portrait);
  const insets = await p.addStyleTag({
    content:
      "#root {--safe-left:42px;--safe-right:0px;--safe-bottom:18px;--safe-top:0px}",
  });
  for (const [width, height, left, right] of [
    [844, 390, 42, 0],
    [568, 320, 0, 32],
    [640, 280, 32, 0],
  ]) {
    await insets.evaluate(
      (node, [l, r]) =>
        (node.textContent = `#root {--safe-left:${l}px;--safe-right:${r}px;--safe-bottom:18px;--safe-top:0px}`),
      [left, right],
    );
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
    const box = await key.boundingBox();
    const bar = await p.locator("header").boundingBox();
    assert.equal(bar.x, 0);
    assert.equal(bar.width, width);
    assert((await p.locator("header strong").boundingBox()).x >= left);
    const layers = await p.locator(".layers").boundingBox();
    assert(layers.x + layers.width <= width - right);
    assert(
      box.x >= left && box.y >= bar.height && box.y + box.height < height - 18,
    );
    assert.equal(await symbols.getAttribute("aria-selected"), "true");
    if (process.env.SHOTS)
      await p.screenshot({ path: "/tmp/lf-a-" + width + ".png" });
    await p
      .locator(".key-scroll")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    await p.locator(".symbols .lake").waitFor();
    assert(
      await p
        .locator(".key-scroll")
        .evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth),
    );
    await p.getByRole("tab", { name: "Elevation & depth" }).tap();
    assert.deepEqual(await key.boundingBox(), box);
    assert(await labelsFit());
    await symbols.tap();
  }
  await insets.evaluate((el) => el.remove());
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".key-close").tap();
  await toggle.tap();
  assert.equal(await symbols.getAttribute("aria-selected"), "true");
  await toggle.tap();
  await p.locator(".tour-help").tap();
  for (let i = 0; i < 5; i++) await p.locator(".tour-next").tap();
  assert.equal(await p.locator("#tour-title").innerText(), "Map key");
  await toggle.tap();
  await p.getByRole("tab", { name: "Elevation & depth" }).tap();
  await p.locator(".tour-next").tap();
  await p.setViewportSize({ width: 844, height: 390 });
  await symbols.tap();
  await p.locator(".tour-next").tap();
  assert.equal(await key.count(), 0);
  await p.locator(".tour-top button").tap();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".layers").tap();
  await p.locator(".options").waitFor();
  await p.locator(".layers").tap();
  await p.locator(".profile-tool").tap();
  await p.touchscreen.tap(75, 386);
  await p.getByText("Select Point B", { exact: true }).waitFor();
  await p.touchscreen.tap(310, 386);
  const plus = p.getByRole("button", { name: "Increase sampling resolution" });
  for (let i = 0; i < 5; i++) await plus.tap();
  await p.getByText("5,000 pts", { exact: true }).waitFor();
  await p.locator(".profile-plot").waitFor({ timeout: 90000 });
  assert.equal(
    await p.locator(".profile-plot").getAttribute("aria-valuemax"),
    "4999",
  );
  console.log("Profile", await p.locator(".profile-stats").innerText());
  await p
    .getByRole("button", { name: "Relative elevation", exact: true })
    .tap();
  const plot = await p.locator(".profile-plot").boundingBox();
  await p.touchscreen.tap(plot.x + plot.width / 2, plot.y + plot.height / 2);
  await p.locator(".profile-plot output").waitFor();
  await p.setViewportSize({ width: 844, height: 390 });
  await p.getByRole("button", { name: "Close elevation profile" }).tap();
  await p.locator("input[type=search]").tap();
  await p.getByRole("option", { name: /Galle/ }).tap();
  await p.locator(".suggestions").waitFor({ state: "hidden" });
  await p.touchscreen.tap(420, 215);
  await p.locator(".point-panel").waitFor();
  await p.locator(".point-popup .maplibregl-popup-close-button").tap();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".profile-tool").tap();
  await p.touchscreen.tap(78, 385);
  await p.touchscreen.tap(278, 385);
  await p.locator(".profile-plot").waitFor();
  const pins = await p
    .locator(".profile-pin")
    .evaluateAll((list) =>
      list
        .map((n) => n.getBoundingClientRect())
        .map((r) => [r.x + r.width / 2, r.y + r.height / 2]),
    );
  const mid = pins[0].map((v, i) => (v + pins[1][i]) / 2);
  await p.touchscreen.tap(mid[0], mid[1]);
  const handle = p.locator(".route-handle");
  await handle.waitFor({ timeout: 5000 });
  const start = await handle.boundingBox();
  const touch = await p.context().newCDPSession(p);
  const finger = (type, dy = 0) =>
    touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd"
          ? []
          : [
              {
                x: start.x + start.width / 2,
                y: start.y + start.height / 2 + dy,
              },
            ],
    });
  await finger("touchStart");
  await finger("touchMove", 22);
  await finger("touchMove", 45);
  await finger("touchEnd");
  await p.waitForFunction(
    (y) =>
      document.querySelector(".route-handle")?.getBoundingClientRect().y >
      y + 25,
    start.y,
  );
  await p.getByRole("button", { name: "Close elevation profile" }).tap();
  await p.context().grantPermissions([]);
  await p.getByRole("button", { name: "Locate me", exact: true }).tap();
  await p.locator(".location-message").waitFor({ timeout: 10000 });
  console.log(
    "Location denied",
    await p.locator(".location-message").innerText(),
  );
  await p.route("https://**/*", (route) => route.abort("internetdisconnected"));
  await p.reload();
  await p
    .locator(".status")
    .filter({ hasText: /retry/i })
    .waitFor({ timeout: 30000 });
  await p.locator(".layers").tap();
  await p.locator(".options").waitFor();
  assert.deepEqual(errors, []);
  console.log("Touch and rotation smoke test passed");
} finally {
  await browser?.close();
  await server.close();
}
