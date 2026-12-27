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
  await first();
  assert.equal(await page.locator(".search-target").count(), 1);
  assert.match(
    await page.locator(".maplibregl-ctrl-scale").innerText(),
    /^(500|300|200|100)\s*m$/,
  );
  assert(
    Math.abs((await page.evaluate(() => atlas.getCenter().lng)) - 86.92529) <
      0.0001,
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
  await query("broken");
  assert.match(await page.locator(".suggestions").innerText(), /unavailable/i);
  await query("zzzzzzzz");
  assert.match(await page.locator(".suggestions").innerText(), /no places/i);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
