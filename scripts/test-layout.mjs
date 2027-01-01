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
      ".options",
      ".point-popup",
      ".profile-chart",
      ".suggestions",
      ".tour",
      ".symbols",
      "aside",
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
  await tap(".symbols summary");
  await resize(667, 375);
  await tap(".symbols summary");
  await tap(".legend-toggle");
  await resize(915, 412);
  await tap(".legend-toggle");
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
  const native = await p.addStyleTag({ path: "mobile.css" });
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
  await native.evaluate((el) => el.remove());
  await resize(1280, 800);
  assert(await expanded());
  assert.equal((await box("header")).height, 70);
  console.log("Mobile layout, rotation and desktop checks passed");
} finally {
  await browser.close();
}
