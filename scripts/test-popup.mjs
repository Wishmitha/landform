import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  page.on("pageerror", console.error);
  page.on("console", (m) => {
    if (m.text().includes("CORS")) console.log(m.text().slice(0, 250));
  });
  let requests = 0;
  page.on("response", (r) => {
    if (r.url().includes("wiki") && r.request().resourceType() === "fetch") {
      requests++;
      console.log(r.status(), r.url().slice(0, 80));
    }
  });
  await page.goto("http://localhost:5173");
  await page.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  const areas = await page.evaluate(async () => {
    const { hierarchy } = await import("/coverage.ts");
    const results = [];
    for (const [lng, lat] of [
      [80.217, 6.045],
      [-73.98, 40.75],
      [2.3522, 48.8566],
      [139.69, 35.68],
      [36.8219, -1.2921],
      [-46.63, -23.55],
      [-140, 0],
    ]) {
      const a = await hierarchy({ lng, lat });
      results.push([
        a?.code,
        a?.units.map((u) => u.type + " " + u.name).join("/"),
      ]);
    }
    return results;
  });
  console.log(areas);
  assert.deepEqual(
    areas.map((a) => a[0]),
    ["LK", "US", "FRA", "JP", "KE", "BR", undefined],
  );
  assert.match(areas[0][1], /Grama Niladhari/);
  assert.match(areas[1][1], /New York.*New York/);
  assert.match(areas[5][1], /São Paulo.*São Paulo/);
  assert.equal(requests, 0);
  for (const [lng, lat, zoom, name] of [
    [80.217, 6.045, 11, "Galle"],
    [86.9253, 27.988, 12, "Everest"],
    [2.3522, 48.8566, 5, "Paris"],
  ]) {
    await page.evaluate(
      ({ lng, lat, zoom }) =>
        atlas.jumpTo({ center: [lng, lat], zoom }) && null,
      { lng, lat, zoom },
    );
    await page.waitForTimeout(4000);
    const pos = await page.evaluate((name) => {
      const item = atlas
        .queryRenderedFeatures()
        .find((i) => i.properties.detail && i.properties.name.includes(name));
      if (!item) return;
      const { x, y } = atlas.project([item.properties.x, item.properties.y]),
        box = atlas.getCanvas().getBoundingClientRect();
      return [box.left + x, box.top + y];
    }, name);
    console.log(name, pos);
    assert(pos);
    await page.mouse.click(...pos);
    await page.waitForTimeout(9000);
    const panel = page.locator(".point-panel");
    const text = await panel.innerText();
    console.log(text);
    assert.equal(await panel.locator("h4").first().innerText(), "Map point");
    assert.match(
      text,
      /Map point\s+Coordinates\s*-?[\d.]+°, -?[\d.]+°\s+Elevation\s*-?[\d,.]+ m/,
    );
    const box = await page.locator(".point-popup").boundingBox();
    // Tall articles extend into the scrollable page. Short panels should fit.
    const available =
      box.height >
      (await page.locator("#map").evaluate((el) => el.clientHeight)) - 8
        ? await page.evaluate(() => document.documentElement.scrollHeight)
        : page.viewportSize().height;
    assert(
      box.y >= 0 && box.y + box.height <= available + 1,
      JSON.stringify({ box, available }),
    );
    if (name === "Paris" || name === "Galle") {
      const details = await panel
        .locator("details")
        .filter({ hasText: "Population" })
        .textContent();
      assert.match(details, /2025 · GUPPD/);
      assert.match(details, /urban settlement projection/);
      assert(details.includes(name === "Paris" ? "9,860,171" : "204,444"));
    }
    if (name === "Galle") {
      assert.match(text, /Galle District/);
      assert.match(text, /Population\s*204,444/);
      assert.match(text, /Galle · City/);
      if (await panel.locator(".point-article").count()) {
        const before = requests;
        await page.mouse.click(...pos);
        await page.waitForSelector(".point-article");
        assert.equal(requests, before);
      }
    }
    if (name === "Everest") assert.match(text, /Mount Everest · 8,848 m/);
    if (name === "Paris") assert.match(text, /National Capital/);
    await page.screenshot({ path: "/tmp/" + name + ".png" });
  }
  const checks = await page.evaluate(async () => {
    const { settlements, mountains, km } = await import("/nearby.ts");
    const signal = new AbortController().signal;
    const edge = await settlements(86.9239, 28.024, signal);
    const sea = await mountains(-140, 0, signal);
    return [edge, sea, km(179.99, 0, -179.99, 0)];
  });
  console.log(checks);
  assert.equal(checks[0].closest.name, "Gorak Shep");
  assert(!checks[1].closest);
  assert(Math.abs(checks[2] - 2.224) < 0.001);
  await page.mouse.click(350, 320);
  await page.mouse.click(440, 330);
  await page.waitForTimeout(1500);
  assert.equal(await page.locator(".point-popup").count(), 1);
  assert(
    !(await page.locator(".point-panel").innerText()).includes(
      "National Capital",
    ),
  );
  // Exercise missing, ambiguous, text-only, cached and failed responses without depending on live articles.

  const scenarios = await page.evaluate(async () => {
    const { preview } = await import("/preview.ts");
    const original = window.fetch;
    let count = 0;
    let outcome = "text";
    const signal = new AbortController().signal;
    const f = { kind: "peak", x: 0, y: 0, name: "Example", wiki: "en:Example" };
    try {
      window.fetch = async (url, ...args) => {
        if (String(url).startsWith("https://www.wikidata.org/"))
          return Response.json({ search: [] });
        if (!String(url).startsWith("https://en.wikipedia.org/"))
          return original(url, ...args);
        count++;
        if (outcome === "missing")
          return Response.json({ query: { pages: [] } });
        if (outcome === "failed") return new Response("", { status: 503 });
        return Response.json({
          query: {
            pages: [
              {
                title: f.name,
                canonicalurl: "https://en.wikipedia.org/wiki/Example",
                extract: "Intro",
                pageprops:
                  outcome === "ambiguous" ? { disambiguation: "" } : {},
              },
            ],
          },
        });
      };
      const a = await preview({ ...f, id: "text" }, "", "", signal);
      await preview({ ...f, id: "text" }, "", "", signal);
      const cacheCalls = count;
      outcome = "ambiguous";
      const b = await preview({ ...f, id: "ambiguous" }, "", "", signal);
      outcome = "failed";
      const c = await preview({ ...f, id: "failed" }, "", "", signal).catch(
        () => "failed",
      );
      outcome = "missing";
      const d = await preview(
        { ...f, id: "missing", wiki: undefined },
        "",
        "",
        signal,
      );
      outcome = "text";
      const retry = await preview({ ...f, id: "failed" }, "", "", signal);
      return [a?.intro, a?.photo, b, c, d, cacheCalls, retry?.intro];
    } finally {
      window.fetch = original;
    }
  });
  assert.deepEqual(scenarios, [
    "Intro",
    undefined,
    undefined,
    "failed",
    undefined,
    1,
    "Intro",
  ]);
} finally {
  await browser.close();
}
