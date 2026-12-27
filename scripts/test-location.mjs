import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.watches = 0;
    window.clears = 0;
    window.prompts = 0;
    navigator.geolocation.watchPosition = (ok, fail) => {
      window.fix = (longitude, latitude) =>
        ok({ coords: { longitude, latitude, accuracy: 100, heading: 90 } });
      window.fail = (code) => fail({ code });
      return ++window.watches;
    };
    navigator.geolocation.clearWatch = () => window.clears++;
    DeviceOrientationEvent.requestPermission = async () =>
      ++window.prompts === 1 ? "denied" : "granted";
    window.sensor = (alpha, absolute = true) =>
      window.dispatchEvent(
        new DeviceOrientationEvent("deviceorientation", { alpha, absolute }),
      );
  });
  await page.goto("http://localhost:5173");
  await page.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  const locate = () => click("Locate me");
  const stop = () => click("Stop location tracking");
  const dot = page.locator(".location-dot");
  const cone = page.locator(".location-cone");
  assert.deepEqual(await page.evaluate(() => [watches, prompts]), [0, 0]);
  for (const [code, msg] of [
    [1, "denied"],
    [2, "unavailable"],
    [3, "timed out"],
  ]) {
    await locate();
    await page.waitForSelector(".locating");
    await page.evaluate((code) => fail(code), code);
    assert.match(
      await page.locator(".location-message").innerText(),
      new RegExp(msg),
    );
  }
  await locate();
  await page.evaluate(() => fix(2, 48));
  await dot.waitFor();
  const center = () => page.evaluate(() => atlas.getCenter().lng);
  assert(Math.abs((await center()) - 2) < 0.001);
  assert.equal(await cone.isVisible(), false);
  const diameter = () =>
    dot
      .locator(".maplibregl-user-location-accuracy-circle")
      .evaluate((el) => parseFloat(el.style.width));
  const d = await diameter();
  assert(
    Math.abs(
      d -
        (await page.evaluate(
          () =>
            (200 * 512 * 2 ** atlas.getZoom()) /
            (40030228 * Math.cos((48 * Math.PI) / 180)),
        )),
    ) < 0.1,
  );
  await page.evaluate(
    () =>
      atlas.jumpTo({
        center: [3, 48],
        zoom: atlas.getZoom() - 1,
        bearing: 30,
      }) && fix(2.1, 48),
  );
  assert(Math.abs((await center()) - 3) < 0.001);
  assert(Math.abs((await diameter()) - d / 2) < 0.01);
  await locate();
  assert(Math.abs((await center()) - 2.1) < 0.001);
  assert.equal(await page.evaluate(() => prompts), 0);
  await click("Enable compass");
  assert.match(
    await page.locator(".location-message").innerText(),
    /Compass unavailable/,
  );
  await click("Enable compass");
  await page.evaluate(() => sensor(30, false));
  assert.equal(await cone.isVisible(), false);
  await page.evaluate(() => {
    sensor(1);
    sensor(359);
  });
  assert.equal(await cone.isVisible(), true);
  assert.match(await cone.getAttribute("style"), /359.5deg/);
  assert.match(await dot.getAttribute("style"), /-30deg/);
  await page.evaluate(() => {
    Object.defineProperty(screen.orientation, "angle", { value: 90 });
    screen.orientation.dispatchEvent(new Event("change"));
  });
  assert.match(await cone.getAttribute("style"), /449.5deg/);
  await stop();
  await page.evaluate(() => {
    fix(5, 50);
    sensor(90);
  });
  assert.equal(await dot.count(), 0);
  assert.deepEqual(await page.evaluate(() => [watches, clears]), [4, 4]);
  assert.deepEqual(errors, []);
  console.log(
    "Location retry, movement, recenter, radius, compass and cleanup passed",
  );

  await context.close();
  const desktop = await browser.newContext({
    permissions: [],
    geolocation: { latitude: 48, longitude: 2, accuracy: 30000 },
    reducedMotion: "reduce",
  });
  const tab = await desktop.newPage();
  await tab.goto("http://localhost:5173");
  await tab.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  const locateDesktop = tab.getByRole("button", { name: "Locate me" });
  await locateDesktop.click();
  await tab.getByText(/Location denied/).waitFor({ timeout: 5000 });
  await desktop.grantPermissions(["geolocation"]);
  await locateDesktop.click();
  await tab.locator(".location-dot").waitFor({ timeout: 5000 });
  assert(await tab.evaluate(() => atlas.getZoom() < 12));
  const compass = tab.getByRole("button", { name: "Enable compass" });
  if (await compass.isVisible()) await compass.click();
  await tab
    .getByText(/No compass reading|Compass unavailable/)
    .waitFor({ timeout: 9000 });
  assert.equal(await tab.locator(".location-cone").isVisible(), false);
  await tab.getByRole("button", { name: "Stop location tracking" }).click();
  assert.equal(await tab.locator(".location-dot").count(), 0);
  console.log(
    "Chrome geolocation denial, grant, coarse zoom and desktop fallback passed",
  );
} finally {
  await browser.close();
}
