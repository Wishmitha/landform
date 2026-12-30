import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({ reducedMotion: "reduce", hasTouch: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  async function testPath(tag, a, b) {
    const report = await p.evaluate(
      async ([a, b]) => {
        const { transect, sampleProfile } = await import("/transect.ts");
        const { km } = await import("/nearby.ts");
        const Point = atlas.getCenter().constructor;
        const path = transect(new Point(...a), new Point(...b));
        const total = km(...a, ...b);
        const at = (i) => path[i].point.toArray();
        const error = Math.max(
          ...path
            .slice(1)
            .map((_, i) => Math.abs(km(...at(i), ...at(i + 1)) - total / 99)),
        );
        const samples = await sampleProfile(path, new AbortController());
        const heights = samples.flatMap((s) => s.elevation ?? []);
        return {
          count: samples.length,
          error,
          ends: km(...a, ...at(0)) + km(...b, ...at(99)),
          delta: Math.max(
            ...path.slice(1).map((_, i) => Math.abs(at(i + 1)[0] - at(i)[0])),
          ),
          valid: heights.length,
          min: Math.min(...heights),
          max: Math.max(...heights),
          water: samples.filter((s) => s.water).length,
          first: samples[0].water,
          last: samples.at(-1).water,
        };
      },
      [a, b],
    );
    console.log(tag, report.valid, report.min, report.max, report.water);
    assert.equal(report.count, 100);
    assert(
      report.error < 0.00001 && report.ends < 0.00001 && report.delta <= 180,
    );
    return report;
  }
  const everest = await testPath("Everest", [86.91, 27.987], [86.945, 27.987]);
  assert(everest.max > 8000 && everest.min < everest.max);
  const flat = await testPath("Badwater", [-116.828, 36.23], [-116.835, 36.23]);
  assert(flat.max < 0 && flat.water === 0);
  for (const [a, b] of [
    [
      [-142, 0],
      [-141.95, 0],
    ],
    [
      [6.55, 46.45],
      [6.58, 46.45],
    ],
    [
      [179.8, -5],
      [-179.8, -5],
    ],
  ]) {
    const r = await testPath("Water", a, b);
    assert.equal(r.water, 100);
    assert.equal(r.max, 0);
  }
  const coast = await testPath("Sea to land", [80.2, 5.98], [80.2, 6.14]);
  const back = await testPath("Land to sea", [80.2, 6.14], [80.2, 5.98]);
  assert(
    coast.first &&
      !coast.last &&
      back.last &&
      !back.first &&
      coast.water === back.water,
  );
  const island = await testPath("Sri Lanka", [80.74, 5.88], [80.74, 9.89]);
  assert(island.max > 1500 && island.water > 0);
  await testPath("Long", [-90, 20], [100, 45]);
  const missing = await p.evaluate(async () => {
    const { transect, sampleProfile } = await import("/transect.ts");
    const Point = atlas.getCenter().constructor;
    const original = window.fetch;
    let calls = 0;
    try {
      window.fetch = (url, ...args) =>
        String(url).includes("/planet/") && ++calls === 1
          ? Promise.reject(Error("missing tile"))
          : original(url, ...args);
      const s = await sampleProfile(
        transect(new Point(2.32, 48.87), new Point(2.38, 48.87)),
        new AbortController(),
      );
      return { calls, gaps: s.filter((t) => t.elevation === undefined).length };
    } finally {
      window.fetch = original;
    }
  });
  assert(missing.calls <= 24 && missing.gaps > 0 && missing.gaps < 100);
  const demUrl = "https://tiles.mapterhorn.com/12/**";
  await p.context().route(demUrl, (route) => route.abort());
  const unavailable = await testPath(
    "Unavailable terrain",
    [10, 48],
    [10.001, 48.001],
  );
  await p.context().unroute(demUrl);
  assert.equal(unavailable.valid, 0);
  const go = async (center, zoom) => {
    await p.evaluate(
      ([center, zoom]) => {
        atlas.jumpTo({ center, zoom });
      },
      [center, zoom],
    );
    await p.waitForFunction(() => !atlas.isMoving());
  };
  const click = async (coord, touch = false) => {
    const [x, y] = await p.evaluate((c) => {
      const { x, y } = atlas.project(c),
        r = atlas.getCanvas().getBoundingClientRect();
      return [x + r.left, y + r.top];
    }, coord);
    if (touch) await p.touchscreen.tap(x, y);
    else await p.mouse.click(x, y);
  };
  const start = async (a, touch = false) => {
    await click(a, touch);
    await p
      .getByRole("button", { name: "Elevation profile", exact: true })
      .click({ timeout: 5000 });
    await p.getByText("Select an end point").waitFor({ timeout: 4000 });
    assert.equal(await p.locator(".point-panel").count(), 0);
  };
  const graph = p.locator(".profile-plot");
  const clear = () =>
    p.getByRole("button", { name: "Close elevation profile" }).click();
  await go([80.74, 7.89], 6);
  await start([80.74, 5.88]);
  const preview = async (x, y) => {
    await p.mouse.move(x, y, { steps: 6 });
    await p.waitForFunction(
      ([x, y]) => {
        const rect = document
          .querySelector(".profile-preview")
          ?.getBoundingClientRect();
        return (
          rect &&
          Math.abs(rect.x + rect.width / 2 - x) < 1 &&
          Math.abs(rect.y + rect.height / 2 - y) < 1
        );
      },
      [x, y],
      { timeout: 5000 },
    );
    assert.equal(await p.locator(".profile-chart").count(), 0);
    return p.evaluate(
      async () =>
        (await atlas.getSource("transect-preview").getData()).coordinates,
    );
  };
  const gone = async () => {
    assert.equal(await p.locator(".profile-preview").count(), 0);
    assert(
      await p.evaluate(
        () =>
          !atlas.getLayer("transect-preview") &&
          !atlas.getSource("transect-preview"),
      ),
    );
  };
  const first = await preview(700, 300);
  const next = await preview(600, 240);
  assert.deepEqual(first[0], next[0]);
  assert.notDeepEqual(first[99], next[99]);
  await p.mouse.move(100, 20);
  await p.locator(".profile-preview").waitFor({ state: "detached" });
  await preview(640, 250);
  await p.keyboard.press("Escape");
  await gone();
  assert.equal(await p.locator(".profile-pin").count(), 0);
  await start([80.74, 5.88]);
  const expected = await preview(640, 210);
  await p.mouse.click(640, 210);
  await p.waitForFunction(() => !!atlas.getSource("transect"));
  await gone();
  assert.deepEqual(
    await p.evaluate(
      async () =>
        (await atlas.getSource("transect").getData()).geometry.coordinates,
    ),
    expected,
  );
  await graph.waitFor({ timeout: 20000 });
  assert.equal(await p.locator(".profile-pin").count(), 2);
  assert.equal(await p.locator(".point-popup").count(), 0);
  await graph.focus();
  for (const title of ["Close elevation profile", "Relative elevation"]) {
    await p.keyboard.press("Shift+Tab");
    const button = p.locator(".profile-heading button:focus");
    assert.equal(await button.getAttribute("aria-label"), title);
    assert.equal(
      await button.evaluate((el) => getComputedStyle(el, "::after").content),
      JSON.stringify(title),
    );
  }
  await graph.hover();
  assert.equal(await p.locator(".profile-dot").count(), 1);
  await p.screenshot({ path: "/tmp/lf-profile.png" });
  await start([80.74, 7.89]);
  await click([80.84, 7.89]);
  await clear();
  assert(!(await p.evaluate(() => !!atlas.getSource("transect"))));
  const toggle = p.getByRole("button", {
    name: /^(Relative|Absolute) elevation$/,
  });
  const ticks = () => p.locator(".profile-y").allTextContents();
  for (const [center, a, b, zoom] of [
    [[86.9275, 27.987], [86.91, 27.987], [86.945, 27.987], 13],
    [[-116.8315, 36.23], [-116.828, 36.23], [-116.835, 36.23], 15],
  ]) {
    await go(center, zoom);
    await start(a);
    await click(b);
    await graph.waitFor({ timeout: 20000 });
    assert.equal(await toggle.getAttribute("title"), "Relative elevation");
    const stats = await p.locator(".profile-stats").innerText();
    const [, min, max] = stats
      .match(/min (-?\d+) m · max (-?\d+) m/i)
      .map(Number);
    assert(center[0] > 0 ? min > 6000 && max > min : min < 0 && min === max);
    const original = await ticks();
    await graph.hover();
    const reading = await graph.locator("output").innerText();
    await toggle.click();
    assert.equal(await toggle.getAttribute("title"), "Absolute elevation");
    assert.equal(await toggle.getAttribute("aria-label"), "Absolute elevation");
    assert.deepEqual(await ticks(), [...new Set([max - min + " m", "0 m"])]);
    assert(
      (await p.locator(".profile-note").innerText()).includes(
        "0 m relative = " + min.toLocaleString("en-US") + " m actual",
      ),
    );
    assert.equal(await p.locator(".profile-stats").innerText(), stats);
    await graph.hover();
    assert.equal(await graph.locator("output").innerText(), reading);
    await p.screenshot({ path: "/tmp/relative-" + zoom + ".png" });
    await toggle.click();
    assert.deepEqual(await ticks(), original);
    await toggle.click();
    await clear();
  }
  await go([180, -5], 9);
  await start([179.8, -5]);
  const crossing = await preview(800, 350);
  assert(crossing[0][0] < 180 && crossing[99][0] > 180);
  await p.getByRole("button", { name: "Cancel", exact: true }).click();
  await p.mouse.move(730, 300);
  await gone();
  await p.setViewportSize({ width: 390, height: 844 });
  await go([180, -5], 9);
  await p.waitForFunction(() => atlas.getCanvas().clientWidth === 390);
  await start([179.8, -5], true);
  await gone();
  await click([180.2, -5], true);
  await graph.waitFor({ timeout: 20000 });
  assert.equal(await toggle.getAttribute("title"), "Relative elevation");
  await toggle.tap();
  assert.deepEqual(await ticks(), ["0 m"]);
  await graph.tap();
  await p.waitForTimeout(500);
  await p.screenshot({ path: "/tmp/lf-profile-mobile.png" });
  assert.equal(await p.locator(".profile-dot").count(), 1);
  assert(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.documentElement.scrollHeight <= innerHeight,
    ),
  );
  assert(
    await p.evaluate(
      () =>
        atlas.queryRenderedFeatures({ layers: ["transect-line"] }).length > 0,
    ),
  );
  await clear();
  await click([180, -5], true);
  await p.locator(".point-panel").waitFor({ timeout: 4000 });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
