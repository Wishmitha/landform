import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let calls = 0;
  await page.route("https://photon.komoot.io/**", async (route) => {
    calls++;
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "broken") return route.abort();
    const features =
      q === "Old query" || q === "Point test"
        ? [
            {
              properties: {
                name: q,
                osm_key: "natural",
                osm_value: "peak",
                osm_type: "N",
                osm_id: 42,
                country: "Nepal",
              },
              geometry: { type: "Point", coordinates: [86.92, 27.99] },
            },
          ]
        : [];
    if (q === "Old query") await new Promise((r) => setTimeout(r, 1600));
    await route.fulfill({ json: { features } });
  });
  await page.route("https://geocoding-api.open-meteo.com/**", (route) =>
    route.fulfill({ json: { results: [] } }),
  );
  await page.goto("http://localhost:5173");
  await page.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  // The DOM ring, camera and clickable atlas symbol must share an anchor.
  async function aligned(name) {
    await page.waitForFunction(
      (name) => {
        const ring = document.querySelector(".search-target");
        if (!ring?.dataset.feature || atlas.isMoving()) return false;
        const canvas = atlas.getCanvas().getBoundingClientRect(),
          box = ring.getBoundingClientRect();
        const x = box.left + box.width / 2 - canvas.left,
          y = box.top + box.height / 2 - canvas.top;
        const f = atlas
          .queryRenderedFeatures([x, y])
          .find(
            (f) =>
              f.source === "gazetteer" &&
              f.properties.id === ring.dataset.feature,
          )?.properties;
        if (!f || f.name !== name) return false;
        const pt = atlas.project([f.x, f.y]);
        return (
          Math.hypot(pt.x - x, pt.y - y) < 1 &&
          Math.hypot(pt.x - canvas.width / 2, pt.y - canvas.height / 2) < 1
        );
      },
      name,
      { timeout: 45000 },
    );
    const selected = await page.evaluate(async () => {
      const { featureAt } = await import("/features.ts");
      return featureAt(atlas, atlas.project(atlas.getCenter()))?.id;
    });
    assert.equal(
      selected,
      await page.locator(".search-target").getAttribute("data-feature"),
    );
    console.log(
      "Aligned",
      name,
      await page.locator(".search-target").getAttribute("data-feature"),
    );
  }
  async function select(hit) {
    await page.evaluate(async (hit) => {
      const { highlight } = await import("/highlight.ts");
      window.clearSearch?.();
      window.clearSearch = highlight(atlas, hit, () => window.clearSearch());
    }, hit);
  }
  const identities = await page.evaluate(async () => {
    const { resolvePoint } = await import("/search.ts");
    const origin = {
      kind: "pass",
      xy: [8.5, 46.5],
      name: "Col Test",
      countryCode: "CH",
    };
    const first = {
      kind: "pass",
      name: "Testpass",
      aliasText: "Col Test",
      countryCode: "CH",
      id: "mountain_peak:11",
      x: 8.502,
      y: 46.5,
    };
    const second = { ...first, x: 8.501, id: "mountain_peak:21" };
    const resolve = (hit, ...rows) =>
      resolvePoint(
        hit,
        rows.map((properties) => ({ properties })),
      )?.id ?? null;
    return [
      resolve(origin, first, first),
      resolve(origin, first, second),
      resolve(origin, { ...first, countryCode: "IT" }),
      resolve(origin, { ...first, kind: "peak" }),
      resolve(
        { ...origin, name: "Other", qid: "Q1" },
        { ...first, qid: "Q1" },
        second,
      ),
      resolve({ ...origin, id: "g42" }, second, { ...first, searchIds: "g42" }),
      resolve({ ...origin, linked: ["mountain_peak:11"] }, first, second),
      resolve(origin, { ...first, x: 8.6 }),
      resolve({ ...origin, qid: "Q2" }, { ...first, qid: "Q1" }),
    ];
  });
  const expected = "mountain_peak:11";
  assert.deepEqual(identities, [
    expected,
    null,
    null,
    null,
    expected,
    expected,
    expected,
    null,
    null,
  ]);
  const field = page.getByRole("combobox");
  const options = page.getByRole("option");
  const idle = () =>
    page
      .locator(".suggestions .locating")
      .waitFor({ state: "hidden", timeout: 12000 });
  const query = async (s) => {
    await field.fill(s);
    await idle();
    console.log(s, (await options.allInnerTexts()).slice(0, 3));
  };
  const first = async () => {
    await field.press("ArrowDown");
    await field.press("Enter");
    await page.waitForSelector(".search-target");
  };
  await field.fill("E");
  await page.waitForTimeout(550);
  assert.equal(calls, 0);
  await field.fill("Ev");
  await field.fill("Eve");
  await query("Everes");
  assert.equal(calls, 1);
  assert.match(await options.first().innerText(), /Mount Everest/);
  // Hold the destination tiles past the former 15-second alignment deadline.
  const tiles = /tiles\.openfreemap\.org\/planet\/[^/]+\/1[0-4]\//;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let delayed = 0;
  await page.route(tiles, async (route) => {
    delayed++;
    await gate;
    await route.continue();
  });
  await first();
  await page.waitForTimeout(15500);
  assert(delayed > 0);
  release();
  await page.unroute(tiles);
  assert.equal(await page.locator(".search-target").count(), 1);
  assert.match(
    await page.locator(".maplibregl-ctrl-scale").innerText(),
    /^(500|300|200|100)\s*m$/,
  );
  await aligned("Mount Everest");
  assert.match(
    await page.locator(".search-target").getAttribute("data-feature"),
    /^mountain_peak:/,
  );
  await query("Everes");
  assert.equal(calls, 1);
  await field.press("Escape");
  assert.equal(await options.count(), 0);
  await query("Córdoba");
  assert((await options.count()) > 1);
  await field.press("ArrowUp");
  assert.equal(await options.last().getAttribute("aria-selected"), "true");
  await field.press("Escape");
  await field.fill("Córdoba");
  await field.press("Enter");
  await idle();
  assert((await options.count()) > 1);
  assert.match(await page.locator(".search-target").innerText(), /Everest/);
  await query("Lac Leman");
  await page
    .getByRole("option", { name: /Lake Geneva/ })
    .first()
    .click();
  await page.waitForFunction(
    () => atlas.getLayer("search-outline")?.source === "search-outline",
  );
  assert.equal(await page.locator(".search-target").count(), 1);
  await query("Danube");
  await first();
  await page.waitForFunction(() => !!atlas.getLayer("search-outline"));
  await query("Sri Lanka");
  await first();
  await page.waitForFunction(() => !!atlas.getLayer("search-outline"));
  await page.getByRole("button", { name: /Clear selection/ }).click();
  assert.equal(await page.locator(".search-target").count(), 0);
  assert(!(await page.evaluate(() => !!atlas.getLayer("search-outline"))));
  await query("Sao Paulo");
  assert.match(await options.first().innerText(), /São Paulo/);
  await field.fill("Old query");
  await page.waitForTimeout(1100);
  await field.fill("Point test");
  await field.press("Enter");
  await page.waitForSelector(".search-target");
  await page.waitForTimeout(950);
  assert.match(await page.locator(".search-target").innerText(), /Point test/);
  assert.equal(await page.locator(".search-fallback").count(), 1);
  await page.getByRole("button", { name: /Clear selection/ }).click();
  await page.setViewportSize({ width: 375, height: 745 });
  // Natural Earth and the native city point differ by nearly two kilometres.
  await select({
    name: "Edinburgh",
    kind: "metro",
    id: "e1159146365",
    xy: [-3.219091, 55.948328],
  });
  await aligned("Edinburgh");
  assert((await page.evaluate(() => atlas.getZoom())) > 13);
  const native = await page.evaluate(async () => {
    const { localIndex } = await import("/search.ts");
    return (await localIndex(atlas))("Edinburgh").find(
      (h) => h.native && h.kind === "city",
    );
  });
  assert(native);
  await select(native);
  await aligned("Edinburgh");
  await page.evaluate(() => atlas.panBy([70, 0], { duration: 0 }) && null);
  const panned = await page.evaluate(() => atlas.getCenter().lng);
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => atlas.getCenter().lng), panned);
  await select({
    name: "Catarata Del Toro",
    kind: "waterfall",
    xy: [-84.271, 10.25324],
  });
  await aligned("Catarata Del Toro");
  await select({
    name: "Mount Fuji",
    aliases: ["Fujiyama"],
    kind: "volcano",
    xy: [138.7299, 35.3607],
  });
  await aligned("Mount Fuji");
  await select({
    name: "Mount Fuji",
    id: "g1864094",
    aliases: ["Fujiyama"],
    kind: "volcano",
    xy: [138.7299, 35.3607],
  });
  await aligned("Fujiyama");
  await select({
    name: "Everest",
    aliases: ["Mount Everest"],
    kind: "peak",
    xy: [86.927, 27.988],
  });
  await aligned("Mount Everest");
  await page.evaluate(() => window.clearSearch());
  assert.equal(await page.locator(".search-target").count(), 0);
  await query("broken");
  assert.match(await page.locator(".suggestions").innerText(), /unavailable/i);
  await query("zzzzzzzz");
  assert.match(await page.locator(".suggestions").innerText(), /no places/i);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
