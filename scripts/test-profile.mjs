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
  assert(
    await p.evaluate(async () => {
      const { routeSamples, transect } = await import("/transect.ts");
      const Point = atlas.getCenter().constructor;
      const controls = [
        [179.95, 10],
        [-179.99, 10.15],
        [179.97, 10.21],
        [-179, 11],
      ].map((c) => new Point(...c));

      const direct = controls.slice(0, 2);
      const length = controls
        .slice(1)
        .reduce((sum, b, i) => sum + controls[i].distanceTo(b), 0);
      return [50, 100, 200, 500, 1000, 2000, 5000].every((n) => {
        const route = routeSamples(controls, n);
        const straight = routeSamples(direct, n);
        return (
          straight.length === n &&
          straight.every(
            (s, i) =>
              Math.abs(s.distance - (i * straight.at(-1).distance) / (n - 1)) <
              1e-6,
          ) &&
          route.length === n &&
          Math.abs(route.at(-1).distance - length) < 0.1 &&
          controls.every(
            (c) =>
              route.filter((s) => s.point.distanceTo(c) < 0.1).length === 1,
          ) &&
          route
            .slice(1)
            .every(
              (s, i) =>
                s.distance > route[i].distance &&
                Math.abs(s.point.lng - route[i].point.lng) < 180,
            ) &&
          JSON.stringify(routeSamples(direct)) ===
            JSON.stringify(transect(...direct)) &&
          !routeSamples(controls, 1001) &&
          !routeSamples(controls, 5001) &&
          !routeSamples([controls[0], ...controls]) &&
          !routeSamples(Array.from({ length: 23 }, (_, i) => controls[i % 4]))
        );
      });
    }),
  );
  async function testPath(tag, a, b, n = 100) {
    const report = await p.evaluate(
      async ([a, b, n]) => {
        const { transect, sampleProfile } = await import("/transect.ts");
        const { km } = await import("/nearby.ts");
        const Point = atlas.getCenter().constructor;
        const path = transect(new Point(...a), new Point(...b), n - 1);
        const total = km(...a, ...b);
        const at = (i) => path[i].point.toArray();
        const error = Math.max(
          ...path
            .slice(1)
            .map((_, i) =>
              Math.abs(km(...at(i), ...at(i + 1)) - total / (n - 1)),
            ),
        );
        const samples = await sampleProfile(path, new AbortController());
        const heights = samples.flatMap((s) => s.elevation ?? []);
        return {
          count: samples.length,
          error,
          ends: km(...a, ...at(0)) + km(...b, ...at(n - 1)),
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
      [a, b, n],
    );
    console.log(tag, report.valid, report.min, report.max, report.water);
    assert.equal(report.count, n);
    assert(
      report.error < 0.00001 && report.ends < 0.00001 && report.delta <= 180,
    );
    return report;
  }
  const everest = await testPath("Everest", [86.91, 27.987], [86.945, 27.987]);
  assert(everest.max > 8000 && everest.min < everest.max);
  const flat = await testPath("Badwater", [-116.828, 36.23], [-116.835, 36.23]);
  assert(flat.max < 0 && flat.water === 0);
  const hasDepth = await p.evaluate(() => !!atlas.getLayer("bathymetry"));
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
    if (hasDepth) assert(a[0] === 6.55 ? r.min > 0 && r.max < 372 : r.max < 0);
    else assert.equal(r.valid, 0);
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
  await testPath("Long", [-90, 20], [100, 45], 5000);
  const missing = await p.evaluate(async () => {
    const { routeSamples, sampleProfile } = await import("/transect.ts");
    const Point = atlas.getCenter().constructor;
    const original = window.fetch;
    let calls = 0;
    try {
      window.fetch = (url, ...args) =>
        String(url).includes("/planet/") && ++calls === 1
          ? Promise.reject(Error("missing tile"))
          : original(url, ...args);
      const s = await sampleProfile(
        routeSamples(
          [
            new Point(2.32, 48.87),
            new Point(2.34, 48.88),
            new Point(2.38, 48.87),
          ],
          1000,
        ),
        new AbortController(),
      );
      return { calls, gaps: s.filter((t) => t.elevation === undefined).length };
    } finally {
      window.fetch = original;
    }
  });
  assert(missing.calls <= 24 && missing.gaps > 0 && missing.gaps < 1000);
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
  const handles = p.locator(".route-handle");
  const atSample = async (i) =>
    p.evaluate(async (i) => {
      const coords = (await atlas.getSource("transect").getData()).geometry
        .coordinates;
      const r = atlas.getCanvas().getBoundingClientRect(),
        { x, y } = atlas.project(coords[i]);
      return [x + r.left, y + r.top];
    }, i);
  const elementCenter = async (el) => {
    const r = await el.boundingBox();
    assert(r);
    return [r.x + r.width / 2, r.y + r.height / 2];
  };
  await p.waitForFunction(() => !atlas.isMoving());
  const firstHit = await atSample(30);
  await p.mouse.move(...firstHit);
  await p.locator(".route-plus").waitFor({ timeout: 3000 });
  await p.mouse.click(...firstHit);
  await handles.first().waitFor({ timeout: 3000 });
  const origin = await elementCenter(handles.first());
  const before = await p.evaluate(() => atlas.getCenter().toArray());
  await p.mouse.move(...origin);
  await p.evaluate(() => {
    const fetch = window.fetch;
    window.profileReads = [];
    window.fetch = (url, ...args) => {
      if (String(url).includes("/planet/"))
        window.profileReads.push(String(url));
      return fetch(url, ...args);
    };
    window.restoreFetch = () => {
      window.fetch = fetch;
    };
  });
  await p.mouse.down();
  await p.mouse.move(origin[0] + 95, origin[1] - 20, { steps: 8 });
  await p.waitForTimeout(270);
  assert.equal(await graph.count(), 0);
  assert.equal(await p.evaluate(() => window.profileReads.length), 0);
  await p.mouse.up();
  assert.deepEqual(await p.evaluate(() => atlas.getCenter().toArray()), before);
  assert.equal(await p.locator(".point-popup").count(), 0);
  assert((await elementCenter(handles.first()))[0] > origin[0] + 90);
  for (const i of [78, 15]) {
    await p.mouse.click(...(await atSample(i)));
  }
  assert.equal(await handles.count(), 3);
  await graph.waitFor({ timeout: 25000 });
  const reads = await p.evaluate(() => {
    window.restoreFetch();
    return window.profileReads;
  });
  assert(reads.length <= 24 && new Set(reads).size === reads.length);
  const visited = await p.evaluate(async () => {
    const coords = (await atlas.getSource("transect").getData()).geometry
      .coordinates;
    const bounds = atlas.getCanvas().getBoundingClientRect();
    return Array.from(document.querySelectorAll(".route-handle"), (el) => {
      const r = el.getBoundingClientRect();
      return coords.findIndex((c) => {
        const p = atlas.project(c);
        return (
          Math.hypot(
            p.x + bounds.left - r.x - r.width / 2,
            p.y + bounds.top - r.y - r.height / 2,
          ) < 1
        );
      });
    });
  });
  assert(visited[0] > 0 && visited[0] < visited[1] && visited[1] < visited[2]);
  await graph.focus();
  await graph.press("Home");
  for (let i = 0; i < visited[1]; i++) await graph.press("ArrowRight");
  const dot = await elementCenter(p.locator(".profile-dot")),
    handle = await elementCenter(handles.nth(1));
  assert(Math.hypot(dot[0] - handle[0], dot[1] - handle[1]) < 2);
  await handles.nth(1).click();
  await p
    .getByRole("button", { name: "Remove waypoint" })
    .click({ timeout: 3000 });
  assert.equal(await handles.count(), 2);
  await start([79.74, 7.89]);
  assert.equal(await handles.count(), 0);

  await click([80.84, 7.89]);
  await clear();
  assert(!(await p.evaluate(() => !!atlas.getSource("transect"))));
  const toggle = p.getByRole("button", {
    name: /^(Relative|Absolute) elevation$/,
  });
  const down = p.getByRole("button", { name: "Decrease sampling resolution" });
  const up = p.getByRole("button", { name: "Increase sampling resolution" });
  const counter = p.locator(".profile-resolution span");
  const geometry = () =>
    p.evaluate(() => atlas.getSource("transect").getData());
  async function checkSteps() {
    const original = await geometry();
    assert.equal(await counter.innerText(), "100 pts");
    const mode = await toggle.getAttribute("title");
    for (const n of [50, 100, 200, 500, 1000, 2000, 5000]) {
      await (n === 50 ? down : up).click();
      assert.equal(
        await counter.innerText(),
        n.toLocaleString("en-US") + " pts",
      );
      await graph.waitFor({ timeout: 25000 });
      assert.equal(await graph.getAttribute("aria-valuemax"), String(n - 1));
      assert.equal(
        await graph
          .locator("polyline")
          .first()
          .evaluate((el) => el.points.length),
        n,
      );
      assert.equal(await down.isDisabled(), n === 50);
      assert.equal(await up.isDisabled(), n === 5000);
      assert.equal(await toggle.getAttribute("title"), mode);
      assert.deepEqual(await geometry(), original);
    }
    await graph.press("End");
    assert.equal(await graph.getAttribute("aria-valuenow"), "4999");
    const end = await elementCenter(
      p.locator(".profile-pin").filter({ hasText: "B" }),
    );
    const cursor = await elementCenter(p.locator(".profile-dot"));
    assert(Math.hypot(end[0] - cursor[0], end[1] - cursor[1]) < 2);
    await toggle.click();
    assert.equal(await counter.innerText(), "5,000 pts");
    await toggle.click();
    for (const n of [2000, 1000, 500, 200, 100]) {
      await down.click();
      assert.equal(await graph.count(), 1);
      assert.equal(await graph.getAttribute("aria-valuemax"), String(n - 1));
    }
  }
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
    if (zoom === 13) await checkSteps();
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
    if (zoom === 13) {
      const hit = await atSample(42);
      await p.mouse.click(...hit);
      const point = await elementCenter(handles.first());
      await p.mouse.move(...point);
      await p.mouse.down();
      await p.mouse.move(point[0] + 30, point[1] + 88, { steps: 6 });
      await p.mouse.up();
      await graph.waitFor({ timeout: 20000 });
      assert.equal(await toggle.getAttribute("title"), "Absolute elevation");
      const calculated = await p.evaluate(async () => {
        const points = (await atlas.getSource("transect").getData()).geometry
          .coordinates;
        const Point = atlas.getCenter().constructor;
        return points
          .slice(1)
          .reduce(
            (d, c, i) =>
              d + new Point(...c).distanceTo(new Point(...points[i])),
            0,
          );
      });
      assert(calculated > 3500);
      assert.equal(
        await p.locator(".profile-stats b").first().innerText(),
        Number((calculated / 1000).toFixed(2)) + " km",
      );
      await checkSteps();
      await p.screenshot({ path: "/tmp/waypoint-everest.png" });
    }
    await clear();
    assert.equal(await handles.count(), 0);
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
  assert.equal(await counter.innerText(), "100 pts");
  if (hasDepth) await toggle.tap();
  else assert(await toggle.isDisabled());
  await up.tap();
  await up.tap();
  await down.tap();
  await up.tap();
  await up.tap();
  await up.tap();
  await up.tap();
  await graph.waitFor({ timeout: 20000 });
  assert.equal(await graph.getAttribute("aria-valuemax"), "4999");
  assert.equal(await counter.innerText(), "5,000 pts");
  assert((await ticks()).includes("0 m"));
  if (hasDepth) assert((await ticks()).some((t) => parseFloat(t) > 1000));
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
  for (const [width, height] of [
    [320, 650],
    [844, 390],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForFunction(() => atlas.getCanvas().clientWidth === innerWidth);
    assert(
      await p.evaluate(() => {
        const heading = document.querySelector(".profile-heading");
        const buttons = Array.from(heading.querySelectorAll("button"), (el) =>
          el.getBoundingClientRect(),
        );
        const stats = document
          .querySelector(".profile-stats")
          .getBoundingClientRect();
        return (
          heading.scrollWidth <= heading.clientWidth &&
          buttons.every(
            (b) =>
              b.right <= innerWidth &&
              (b.left >= stats.right || b.bottom <= stats.top + 3),
          )
        );
      }),
      "Control layout at " + width,
    );
  }
  await p.touchscreen.tap(...(await atSample(40)));
  await handles.first().waitFor({ timeout: 3000 });
  const touch = await p.context().newCDPSession(p);
  const [tx, ty] = await elementCenter(handles.first());
  const finger = (type, y) =>
    touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: y ? [{ x: tx, y }] : [],
    });
  await finger("touchStart", ty);
  await finger("touchMove", ty - 60);
  await finger("touchCancel");
  assert(Math.abs((await elementCenter(handles.first()))[1] - ty) < 1);
  await finger("touchStart", ty);
  await finger("touchMove", ty - 60);
  await finger("touchEnd");
  await graph.waitFor({ timeout: 20000 });
  assert.equal(await graph.getAttribute("aria-valuemax"), "4999");
  assert(Math.abs((await elementCenter(handles.first()))[1] - ty + 60) < 2);
  assert((await ticks()).includes("0 m"));
  if (hasDepth) assert((await ticks()).some((t) => parseFloat(t) > 1000));
  assert.equal(await p.locator(".point-popup").count(), 0);
  await handles.first().tap();
  await p
    .getByRole("button", { name: "Remove waypoint" })
    .tap({ timeout: 3000 });
  assert.equal(await handles.count(), 0);
  await clear();
  await click([180, -5], true);
  await p.locator(".point-panel").waitFor({ timeout: 4000 });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
