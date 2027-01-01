// Vite on port 5173 with the local v1 bathymetry assets.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({
    viewport: { width: 1200, height: 800 },
    reducedMotion: "reduce",
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("http://localhost:5173");
  await p.waitForFunction(
    () => window.atlas?.getLayer("bathymetry") && atlas.loaded(),
  );
  const routes = [
    ["Trench", [142.591667, 11.373333], [142.62, 11.5], 10],
    ["Titicaca", [-69.4, -15.9], [-69.38, -15.9], 13],
    ["Caspian", [51, 42], [51.05, 42], 11],
    ["Bern", [7.45, 46.94], [7.45, 46.96], 13],
    ["Tanganyika", [29.6, -5.5], [29.62, -5.5], 13],
    ["Coast", [80.2, 5.98], [80.2, 6.14], 10],
    ["Island", [80.74, 5.88], [80.74, 9.89], 6],
  ];
  for (const [tag, a, b, z] of routes) {
    const result = await p.evaluate(
      async ([a, b]) => {
        const { transect, sampleProfile } = await import("/transect.ts");
        const Point = atlas.getCenter().constructor;
        const reads = [];
        const original = window.fetch;
        window.fetch = (url, ...args) => {
          if (String(url).includes("/bathymetry/")) reads.push(String(url));
          return original(url, ...args);
        };
        try {
          const samples = await sampleProfile(
            transect(new Point(...a), new Point(...b), 4999),
            new AbortController(),
          );
          const water = samples.filter((s) => s.water);
          const s = water[0];
          return {
            reads: reads.length,
            unique: new Set(reads).size,
            water: water.length,
            source: s?.depth?.source,
            surface: s?.surface,
            bed: s?.elevation,
            depth: s?.depth?.depth,
            ends: samples[0].water && samples.at(-1).water,
            valid: water.every((s) =>
              s.depth && s.surface != null
                ? Math.abs(s.surface - s.depth.depth - s.elevation) < 0.01
                : s.elevation == null,
            ),
          };
        } finally {
          window.fetch = original;
        }
      },
      [a, b],
    );
    console.log(tag, result);
    assert(
      result.valid &&
        result.water > 0 &&
        result.reads === result.unique &&
        result.reads <= 24,
    );
    if (tag === "Trench") assert.equal(result.bed, -10925);
    if (tag === "Titicaca")
      assert(
        result.surface > 3700 &&
          result.bed > 3500 &&
          result.bed < result.surface,
      );
    if (tag === "Caspian")
      assert(result.surface < 0 && result.bed < -result.depth);
    if (tag === "Bern" || tag === "Tanganyika")
      assert(
        result.surface > 400 && result.depth == null && result.bed == null,
      );
    if (tag === "Island") assert(result.ends && result.water < 2500);
    const coords = await p.evaluate(
      ([a, b, z]) => {
        atlas.jumpTo({
          center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
          zoom: z,
        });
        const r = atlas.getCanvas().getBoundingClientRect();
        return [a, b].map((c) => {
          const { x, y } = atlas.project(c);
          return [x + r.x, y + r.y];
        });
      },
      [a, b, z],
    );
    await p.waitForFunction(() => atlas.loaded());
    await p.mouse.click(...coords[0]);
    await p
      .getByRole("button", { name: "Elevation profile", exact: true })
      .click({ timeout: 5000 });
    await p.mouse.click(...coords[1]);
    const graph = p.locator(".profile-plot");
    await graph.waitFor({ timeout: 20000 });
    const toggle = p.getByLabel("Relative elevation", { exact: true });
    if (tag === "Bern" || tag === "Tanganyika") {
      assert(await graph.locator('path[stroke="#428eb6"]').count());
      assert(await graph.locator('path[fill^="url"]').count());
      assert.equal(await graph.locator("polyline").count(), 1);
      const stats = await p.locator(".profile-stats").innerText();
      if (tag === "Tanganyika")
        assert.match(stats, /Bed elevation unavailable/);
      else assert(Number(stats.match(/min (\d+)/)[1]) > 480);
      await graph.press("Home");
      for (
        let i = 0;
        i < 99 &&
        !(await graph.getAttribute("aria-valuetext")).includes(
          "illustrative bed",
        );
        i++
      )
        await graph.press("ArrowRight");
      assert.match(
        await graph.getAttribute("aria-valuetext"),
        /Depth unavailable — illustrative bed\./,
      );
    } else {
      const stops = await graph
        .locator('linearGradient[id^="profile-depth"]')
        .first()
        .locator("stop")
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("stop-color")));
      assert.deepEqual(
        stops,
        await p.evaluate(async () => (await import("/bathymetry.ts")).blues),
      );
    }
    await graph.press("Home");
    const reading = await graph.getAttribute("aria-valuetext");
    if (tag === "Tanganyika")
      assert.match(reading, /Estimated surface.*Depth unavailable/);
    if (tag === "Trench") assert.match(reading, /Seabed -\d+ m.*GEBCO/);
    if (tag === "Titicaca")
      assert.match(
        reading,
        /Estimated surface.*Estimated bed.*Modelled estimate/,
      );
    await p.mouse.move(10, 10);
    await p
      .locator(".profile-chart")
      .screenshot({ path: "/tmp/lf-water-" + tag + ".png" });
    if (await toggle.isEnabled()) {
      await toggle.click();
      await graph.press("Home");
      assert.equal(await graph.getAttribute("aria-valuetext"), reading);
      assert.match(
        await p.locator(".profile-note").innerText(),
        /0 m relative/,
      );
      await p
        .locator(".profile-chart")
        .screenshot({ path: "/tmp/lf-rel-" + tag + ".png" });
    }
    if (tag === "Coast") {
      assert.match(
        await p.locator(".profile-note").innerText(),
        /Interpolated seabed/,
      );
      assert.equal(await graph.locator("polyline").count(), 1);
    }
    if (["Trench", "Titicaca", "Tanganyika", "Bern"].includes(tag)) {
      for (const n of [50, 100, 200, 500, 1000, 2000, 5000]) {
        await p
          .getByLabel(
            (n === 50 ? "Decrease" : "Increase") + " sampling resolution",
          )
          .click();
        await p.waitForFunction(
          (n) =>
            document
              .querySelector(".profile-plot")
              ?.getAttribute("aria-valuemax") === String(n - 1),
          n,
        );
        if (tag === "Bern" || tag === "Tanganyika") {
          assert.equal(await graph.locator("polyline").count(), 1);
          assert(
            await graph.locator('path[fill^="url(#profile-depth"]').count(),
          );
        }
        await graph.press("Home");
        assert.equal(await graph.getAttribute("aria-valuetext"), reading);
        await p.getByLabel("Absolute elevation", { exact: true }).click();
        await graph.press("Home");
        assert.equal(await graph.getAttribute("aria-valuetext"), reading);
        await toggle.click();
      }
    }
    await p.getByLabel("Close elevation profile").click();
  }
  await p.route("**/bathymetry/v1/manifest.json", (r) =>
    r.fulfill({ status: 404 }),
  );
  await p.reload();
  await p.waitForFunction(() => window.atlas?.loaded());
  assert(
    await p.evaluate(async () => {
      const { sampleProfile, transect } = await import("/transect.ts"),
        Point = atlas.getCenter().constructor;
      const ocean = await sampleProfile(
        transect(new Point(-142, 0), new Point(-141.95, 0)),
        new AbortController(),
      );
      const inland = await sampleProfile(
        transect(new Point(6.55, 46.45), new Point(6.58, 46.45)),
        new AbortController(),
      );
      return (
        ocean.every((s) => s.surface === 0 && s.elevation == null) &&
        inland.every((s) => s.surface > 300 && s.elevation == null)
      );
    }),
  );
  assert.deepEqual(errors, []);
  console.log("Water profile checks passed");
} finally {
  await browser.close();
}
