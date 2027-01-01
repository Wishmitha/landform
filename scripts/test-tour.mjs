import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const mobile of [false, true]) {
    const width = mobile ? 390 : 1200,
      height = mobile ? 844 : 820;
    const p = await browser.newPage({
      viewport: { width, height },
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(10000);
    await p.addInitScript(() => {
      window.geoCalls = 0;
      for (const key of ["watchPosition", "getCurrentPosition"])
        navigator.geolocation[key] = () => ++window.geoCalls;
    });
    const ready = () =>
      p.waitForFunction(() => window.atlas?.loaded(), null, { timeout: 60000 });
    const press = (locator) => (mobile ? locator.tap() : locator.click());
    const click = (selector) => press(p.locator(selector));
    const point = (x, y) =>
      mobile ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
    const next = () => click(".tour-next");
    const tour = p.locator(".tour");
    const legend = p.locator(mobile ? ".key-trigger" : ".legend-toggle");
    const step = async (i) => {
      await p.locator('.tour[data-step="' + i + '"]').waitFor();
      const pos = await tour.boundingBox();
      assert(
        pos.x >= 0 &&
          pos.x + pos.width <= width &&
          pos.y >= 0 &&
          pos.y + pos.height <= height + 1,
      );
      const target = await p.locator(".tour-target").boundingBox();
      if (i !== 7)
        assert(
          target &&
            (target.x + target.width <= pos.x ||
              target.x >= pos.x + pos.width ||
              target.y >= pos.y + pos.height ||
              target.y + target.height <= pos.y),
          JSON.stringify({ i, target, pos }),
        );
    };
    await p.goto("http://localhost:5173");
    await ready();
    assert.equal(await legend.getAttribute("aria-expanded"), String(!mobile));
    await press(tour.getByText("Skip"));
    await legend.press("Enter");
    await p.reload();
    await ready();
    assert.equal(await legend.getAttribute("aria-expanded"), "false");
    assert.equal(await tour.count(), 0);
    await click(".tour-help");
    await next();
    await step(1);
    await next();
    await step(2);
    await click("input[type=search]");
    await press(p.getByRole("option", { name: /Galle/ }));
    await step(3);
    await p.waitForFunction(() => atlas.getZoom() > 9 && !atlas.isMoving());
    await click(".layers");
    await p.getByLabel("Bathymetry", { exact: true }).waitFor();
    await next();
    await step(4);
    await next();
    await step(5);
    await press(legend);
    if (mobile) await next();
    await step(6);
    if (mobile) await press(p.getByRole("tab", { name: "Map symbols" }));
    else await click(".symbols summary");
    await next();
    await step(7);
    assert.equal(await p.locator(".symbols[open],.key-box").count(), 0);
    await point(width / 2, 440);
    await p.locator(".point-panel").waitFor();
    await next();
    await step(8);
    assert.equal(await p.locator(".point-panel").count(), 0);
    await click(".profile-tool");
    await p.getByText("Select Point A", { exact: true }).waitFor();
    await point(width / 2 - 55, 425);
    await p.getByText("Select Point B", { exact: true }).waitFor();
    if (!mobile) {
      await p.mouse.move(width / 2 + 50, 510);
      await p.locator(".profile-preview").waitFor();
    }
    await point(width / 2 + 50, 510);
    await p.locator(".profile-plot").waitFor({ timeout: 30000 });
    await step(8);
    assert.equal(await p.locator(".point-panel").count(), 0);
    assert.match(await tour.innerText(), /waypoints/);
    await next();
    await step(9);
    await next();
    assert.equal(await tour.count(), 0);
    assert.equal(
      await p.evaluate(() => localStorage.getItem("landform.tour.v1")),
      "finished",
    );
    await click(".tour-help");
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".profile-plot").count(), 1);
    await click(".profile-tool");
    await click(".profile-tool");
    await click(".profile-prompt button");
    assert.equal(await p.locator(".profile-prompt").count(), 0);
    await click(".profile-tool");
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".profile-prompt").count(), 0);
    await click(".tour-help");
    for (let i = 0; i < 8; i++) await next();
    await click(".profile-tool");
    await point(width / 2, 430);
    await press(tour.getByText("Skip"));
    assert.equal(await p.locator(".profile-pin,.profile-prompt").count(), 0);
    await point(width / 2 - 70, 360);
    await click(".start-profile");
    await p.getByText("Select Point B", { exact: true }).waitFor();
    await click(".profile-tool");
    assert.equal(await p.locator(".profile-prompt").count(), 0);
    assert.equal(await p.evaluate(() => window.geoCalls), 0);
    assert.deepEqual(errors, []);
    console.log(mobile ? "Mobile" : "Desktop", "passed");
    await p.close();
  }
} finally {
  await browser.close();
}
