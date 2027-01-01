import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    permissions: ["geolocation"],
    geolocation: { latitude: 6.05, longitude: 80.22 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(8000);
  const box = (selector) => p.locator(selector).boundingBox();
  const tap = (selector) => p.locator(selector).tap();
  async function resize(width, height) {
    await p.setViewportSize({ width, height });
    await p.waitForFunction(
      () => window.atlas.getCanvas().clientWidth === innerWidth,
    );
    await p.waitForTimeout(350);
    for (const selector of [
      "header",
      "nav",
      ".maplibregl-ctrl-attrib",
      ".maplibregl-ctrl-attrib-inner",
      ".map-credit-line",
      ".options",
      ".point-popup",
      ".profile-chart",
      ".suggestions",
      ".tour",
      ".key-trigger",
      ".key-box",
    ]) {
      if (!(await p.locator(selector).isVisible())) continue;
      const b = await box(selector);
      if (b)
        assert(
          b.x >= -1 &&
            b.y >= -1 &&
            b.x + b.width <= width + 1 &&
            b.y + b.height <= height + 1,
          selector + JSON.stringify(b),
        );
    }
    const toolbar = await box("nav");
    if (width <= 1050) assert(toolbar.width <= 45 || toolbar.height <= 42);
    if (process.env.SHOTS)
      await p.screenshot({
        path: "/tmp/lf-" + process.env.SHOTS + "-" + width + ".png",
      });
  }
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded(), null, {
    timeout: 60000,
  });
  await p.evaluate(() =>
    window.atlas.jumpTo({ center: [80.22, 6.05], zoom: 10 }),
  );
  await resize(390, 844);
  await resize(640, 280);
  await tap('[aria-label="Close tour"]');
  await tap('input[type="search"]');
  await p.locator(".suggestions").waitFor();
  await resize(390, 844);
  assert(await box(".suggestions"));
  await p.keyboard.press("Escape");
  const info = ".maplibregl-ctrl-attrib-button";
  const expanded = () =>
    p.locator(".maplibregl-ctrl-attrib").evaluate((el) => el.open);
  assert(!(await expanded()));
  await tap(info);
  await resize(844, 390);
  assert(await expanded());
  await tap(info);
  assert(!(await expanded()));
  await tap(".layers");
  await resize(568, 320);
  assert(await box(".options"));
  await tap(".layers");
  await tap(".key-trigger");
  await resize(667, 375);
  const drawer = await box(".key-box");
  await p.getByRole("tab", { name: "Map symbols" }).tap();
  assert.deepEqual(await box(".key-box"), drawer);
  await resize(390, 720);
  assert.equal(
    await p.locator("[role=tab][aria-selected=true]").innerText(),
    "Map symbols",
  );
  await resize(390, 844);
  await resize(915, 412);
  await tap(".key-close");
  await tap(".key-trigger");
  assert.equal(
    await p.locator("[role=tab][aria-selected=true]").innerText(),
    "Map symbols",
  );
  await tap(".key-close");
  await p.touchscreen.tap(440, 187);
  await p.locator(".point-panel").waitFor();
  await resize(812, 375);
  assert(await box(".point-panel"));
  await tap(".maplibregl-popup-close-button");
  await tap(".profile-tool");
  await p.touchscreen.tap(220, 190);
  await p.touchscreen.tap(485, 205);
  await p.locator(".profile-chart").waitFor();
  await resize(393, 852);
  await resize(846, 392);
  assert(await box(".profile-chart"));
  const [x, y, z] = await p.evaluate(() => [
    ...window.atlas.getCenter().toArray(),
    window.atlas.getZoom(),
  ]);
  assert(Math.abs(x - 80.22) < 1e-5 && Math.abs(y - 6.05) < 1e-5 && z === 10);
  await tap(".profile-heading > button:last-child");
  await tap('[aria-label="Locate me"]');
  await p.locator(".location-dot").waitFor();
  await tap('[aria-label="Stop location tracking"]');
  const insets = await p.addStyleTag({
    content:
      "#root {--safe-left:48px;--safe-right:20px;--safe-bottom:21px;--safe-top:0px}",
  });
  await resize(852, 393);
  assert.equal((await box("#map")).x, 0);
  assert.equal((await box("header")).x, 0);
  assert.equal((await box("header")).width, 852);
  assert((await box("nav")).x + (await box("nav")).width <= 832);
  await tap(info);
  await resize(844, 390);
  await tap(info);
  await insets.evaluate((el) => el.remove());

  await resize(1280, 800);
  assert(!(await expanded()));
  await tap(info);
  assert(await expanded());
  await tap(info);
  assert.equal((await box("header")).height, 70);
  assert.equal(await p.locator(".key-trigger").count(), 0);
  const desktop = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  await desktop.goto("http://localhost:5173");
  await desktop.locator(".legend-toggle").waitFor();
  for (const [width, height] of [
    [390, 844],
    [915, 412],
    [1280, 800],
  ]) {
    await desktop.setViewportSize({ width, height });
    assert.equal(await desktop.locator(".key-trigger").count(), 0);
    assert(await desktop.locator("details.symbols summary").isVisible());
    assert(await desktop.locator(".legend-toggle").isVisible());
  }
  console.log("Mobile layout, rotation and desktop checks passed");
} finally {
  await browser.close();
}
