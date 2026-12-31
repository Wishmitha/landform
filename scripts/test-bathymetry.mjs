// Requires the complete v1 assets, Vite on port 5173 and live OpenFreeMap masks.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({
    viewport: { width: 900, height: 640 },
    reducedMotion: "reduce",
    hasTouch: true,
  });
  const errors = [],
    urls = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().includes("/bathymetry/") && r.url().endsWith(".gz"))
      urls.push(r.url());
  });
  await p.goto("http://localhost:5173");
  await p.waitForFunction(
    () => window.atlas?.getLayer("bathymetry") && atlas.loaded(),
    null,
    { timeout: 60000 },
  );
  console.log("World numeric requests", urls.length);
  const check = await p.evaluate(async () => {
    const { depths, blues, depthColor, sampleDepth, undersea } =
      await import("/bathymetry.ts");
    const rows = await undersea();
    const point = (lng, lat, water = { class: "ocean" }) =>
      sampleDepth({ lng, lat }, water, new AbortController().signal);
    const { localIndex } = await import("/search.ts");
    const lookup = await localIndex(atlas);
    return {
      colors: depths.every((d, i) => depthColor(d) === blues[i]),
      dateline: (await point(180, 0.001))?.depth,
      wrap: (await point(-180, 0.001))?.depth,
      forbidden: await Promise.all([
        point(51, 42),
        point(-116.828, 36.23),
        point(-87, 44, { class: "lake", id: 1 }),
        point(-140, 0, { class: "river" }),
      ]),
      count: rows.length,
      unique: new Set(rows.map((f) => f.id)).size,
      search: ["Challenger Deep", "Mariana Trench", "Puerto Rico Trench"].every(
        (q) => lookup(q).some((r) => r.id?.startsWith("scufn-")),
      ),
    };
  });
  console.log(check);
  assert(
    check.colors &&
      check.search &&
      check.dateline > 0 &&
      check.wrap === check.dateline &&
      check.count === check.unique &&
      check.count > 50 &&
      check.forbidden.every((v) => v == null),
  );
  async function view(x, y, z) {
    const before = urls.length;
    await p.evaluate(
      ([x, y, z]) => atlas.jumpTo({ center: [x, y], zoom: z }) && true,
      [x, y, z],
    );
    await p.waitForFunction(() => atlas.loaded() && !atlas.isMoving(), null, {
      timeout: 40000,
    });
    const result = await p.evaluate(async () => {
      const { waterAt, sampleDepth } = await import("/bathymetry.ts");
      const pt = atlas.getCenter(),
        water = waterAt(atlas, atlas.project(pt));
      return [
        water,
        await sampleDepth(pt, water ?? {}, new AbortController().signal),
      ];
    });
    console.log(
      x,
      y,
      z,
      urls.length - before,
      "blocks",
      result[0]?.class,
      result[1]?.source,
      result[1]?.depth,
    );
    return result;
  }
  // Numeric expectations from the original 15 arc-second GEBCO_2026.nc grid.
  for (const [x, y, z, expected] of [
    [2.001, 54.001, 7, 73],
    [34.001, 43.001, 7, 2203],
    [-140.001, 0.001, 5, 4326],
    [-140.001, 0.001, 9, 4326],
  ]) {
    assert.equal((await view(x, y, z))[1]?.depth, expected);
  }
  // Read a small patch of the composited map. Check the displayed colour
  // against the sampled basin without requiring neighbouring pixels to match.
  async function centrePixel() {
    const { x, y, width, height } = await p
      .locator(".maplibregl-canvas")
      .boundingBox();
    const png = await p.screenshot({
      clip: { x: x + width / 2, y: y + height / 2, width: 1, height: 1 },
    });
    return p.evaluate(async (data) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(data)], { type: "image/png" }),
      );
      const ctx = new OffscreenCanvas(1, 1).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, Array.from(png));
  }
  const pixel = await centrePixel();
  const expected = await p.evaluate(async () =>
    (await import("/bathymetry.ts")).depthColor(4326),
  );
  assert(
    pixel.every(
      (v, i) =>
        Math.abs(v - parseInt(expected.slice(1 + 2 * i, 3 + 2 * i), 16)) < 5,
    ),
    pixel.join(","),
  );
  const n = urls.length;
  await p.locator(".maplibregl-canvas").click();
  await p
    .locator(".point-panel")
    .getByText(/GEBCO 2026/)
    .first()
    .waitFor();
  assert.equal(urls.length, n);
  await p.locator(".maplibregl-popup-close-button").click();
  for (const [x, y, z, source] of [
    [-87, 44, 7, "NOAA NCEI"],
    [6.55, 46.45, 10, "GLOBathy v1"],
    [35.5, 31.5, 10, "GLOBathy v1"],
    [51, 42, 6, "GLOBathy v1"],
  ]) {
    const [, reading] = await view(x, y, z);
    assert.equal(reading?.source, source);
    assert(reading.depth > 0 && reading.bedElevation == null);
  }
  for (const xy of [
    [-155.5, 19.5, 9],
    [-116.828, 36.23, 10],
    [29.6, -5.5, 9],
  ]) {
    const [water, reading] = await view(...xy);
    if (xy[0] === 29.6) assert.equal(water?.class, "lake");
    assert(!reading);
  }
  await p.locator(".maplibregl-canvas").click();
  await p
    .locator(".point-panel")
    .getByText(/Depth unavailable/)
    .first()
    .waitFor({ timeout: 4000 });
  await p.locator(".maplibregl-popup-close-button").click();
  // MapLibre can finish loading tiles before symbol collision placement ends.
  function markerReady(name) {
    return p.waitForFunction(
      (name) =>
        atlas
          .queryRenderedFeatures(atlas.project(atlas.getCenter()), {
            layers: ["undersea"],
          })
          .some((f) => f.properties.name === name),
      name,
      { timeout: 8000 },
    );
  }
  for (const name of ["Puerto Rico Trench", "Mariana Trench"]) {
    const [x, y] = await p.evaluate(async (name) => {
      const { undersea } = await import("/bathymetry.ts");
      const row = (await undersea()).find((r) => r.name === name);
      return [row.x, row.y];
    }, name);
    await view(x, y, 7);
    await markerReady(name);
    await p.locator(".maplibregl-canvas").click();
    await p
      .locator(".point-panel h3")
      .filter({ hasText: name })
      .waitFor({ timeout: 4000 });
    assert.match(await p.locator(".point-panel").innerText(), /not a maximum/);
    await p.locator(".maplibregl-popup-close-button").click();
  }
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal((await view(142.591667, 11.373333, 8))[1]?.depth, 10925);
  assert(
    await p.evaluate(
      () =>
        document.querySelector(".symbols").getBoundingClientRect().bottom <=
        document.querySelector("aside").getBoundingClientRect().top,
    ),
  );
  await markerReady("Challenger Deep");
  await p.locator(".maplibregl-canvas").tap();
  await p
    .locator(".point-panel")
    .getByText("Challenger Deep")
    .waitFor({ timeout: 4000 });
  assert.match(await p.locator(".point-panel").innerText(), /Local grid depth/);
  assert.equal(await p.locator(".point-directions").count(), 0);
  await p.locator(".maplibregl-popup-close-button").click();
  await p.getByLabel("Layers", { exact: true }).click();
  await p.getByRole("checkbox", { name: "Bathymetry" }).uncheck();
  assert.equal(
    await p.evaluate(() => atlas.getLayoutProperty("bathymetry", "visibility")),
    "none",
  );
  assert.equal(await p.locator(".depth-key").count(), 0);
  await p.route("**/manifest.json", (r) =>
    r.fulfill({ status: 503, body: "" }),
  );
  await p.reload();
  await p.waitForFunction(() => window.atlas?.loaded(), null, {
    timeout: 60000,
  });
  assert(
    await p.evaluate(
      () => !!atlas.getLayer("water") && !atlas.getLayer("bathymetry"),
    ),
  );
  assert.deepEqual(errors, []);
  console.log("Bathymetry checks passed");
} finally {
  await browser.close();
}
