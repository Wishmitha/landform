import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
  ignoreDefaultArgs: ["--hide-scrollbars"],
});
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 368 } });
  function requestStart() {
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(
      () => reject(new Error("Expected preview request")),
      12000,
    );
    return { promise: promise.finally(() => clearTimeout(timer)), resolve };
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const panel = page.locator(".point-panel");
  const spinner = panel.locator(".wiki-check");
  const article = panel.locator(".point-article");
  let reply,
    requests = 0;
  const photo = "https://upload.wikimedia.org/wikipedia/commons/test.png";
  const image = Promise.withResolvers();
  let firstImage = true;
  await page.route(photo, async (route) => {
    if (firstImage) {
      firstImage = false;
      await image.promise;
      return route.abort();
    }
    await new Promise((r) => setTimeout(r, 600));
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"></svg>',
    });
  });
  await page.route(/wiki.*\/w\/api\.php/, async (route) => {
    if (route.request().url().includes("commons.wikimedia.org")) {
      await route.fulfill({
        json: {
          query: {
            pages: [
              {
                imageinfo: [
                  {
                    descriptionurl:
                      "https://commons.wikimedia.org/wiki/File:test.png",
                    extmetadata: { LicenseShortName: { value: "CC0" } },
                  },
                ],
              },
            ],
          },
        },
      });
      return;
    }
    requests++;
    await reply(route);
  });
  await page.goto("http://localhost:5173");
  await page.waitForFunction(() => window.atlas?.isStyleLoaded(), null, {
    timeout: 60000,
  });
  await page.addStyleTag({ content: "::-webkit-scrollbar{width:16px}" });
  async function go(x, y, zoom, name) {
    await page.evaluate(
      ({ x, y, zoom }) => {
        atlas.jumpTo({ center: [x, y], zoom });
      },
      { x, y, zoom },
    );
    await page.waitForFunction(
      (name) =>
        atlas
          .queryRenderedFeatures()
          .some((f) => f.properties.name === name && f.source === "gazetteer"),
      name,
      { timeout: 45000 },
    );
  }
  async function select(name) {
    const point = await page.evaluate(async (name) => {
      const { featureAt } = await import("/features.ts");
      for (const f of atlas.queryRenderedFeatures()) {
        if (f.source !== "gazetteer" || f.properties.name !== name) continue;
        const p = atlas.project([f.properties.x, f.properties.y]);
        if (featureAt(atlas, p)?.name !== name) continue;
        atlas.fire("click", { point: p, lngLat: atlas.unproject(p) });
        return true;
      }
    }, name);
    assert(point, name);
    await spinner.waitFor({ timeout: 5000 });
    assert((await panel.innerText()).includes(name));
    return panel.elementHandle();
  }
  async function same(node) {
    assert(
      await node.evaluate(
        (el) => el.isConnected && el === document.querySelector(".point-panel"),
      ),
    );
    assert.match(await panel.innerText(), /Map point\s+Coordinates/);
  }
  function success(route, title, lon, lat, description) {
    return route.fulfill({
      json: {
        query: {
          pages: [
            {
              title,
              description,
              coordinates: [{ lon, lat }],
              canonicalurl:
                "https://en.wikipedia.org/wiki/" + encodeURIComponent(title),
              extract: "Test introduction for " + title,
              pageimage: "test.png",
              thumbnail: { source: photo },
            },
          ],
        },
      },
    });
  }
  const falls = "Catarata Del Toro";
  await go(-84.272585, 10.25324, 15, falls);
  const close = page.locator(".point-popup .maplibregl-popup-close-button");
  for (const mode of ["reject", "timeout", "limit", "success"]) {
    const started = requestStart(),
      gate = Promise.withResolvers();
    const before = requests;
    reply = async (route) => {
      started.resolve();
      await gate.promise;
      if (mode === "limit")
        return route.fulfill({
          status: 429,
          headers: {
            "Retry-After": "1",
            "Access-Control-Expose-Headers": "Retry-After",
          },
        });
      if (mode !== "success") return route.abort();
      return success(route, falls, -84.272585, 10.25324, "waterfall");
    };
    const node = await select(falls);
    await started.promise;
    // Exercise both document overflow and MapLibre's synchronous resize cycle.
    await page.setViewportSize({ width: 880, height: 350 });
    await page.evaluate(async () => {
      atlas.resize();
      const source = atlas.getSource("gazetteer");
      source.setData(await source.getData());
    });
    await page.waitForTimeout(400);
    await same(node);
    assert(await spinner.isVisible());
    if (mode !== "timeout") gate.resolve();
    await spinner.waitFor({ state: "hidden", timeout: 26000 });
    gate.resolve();
    await same(node);
    if (mode === "success") {
      await article
        .locator("img")
        .waitFor({ state: "attached", timeout: 4000 });
      await page.setViewportSize({ width: 560, height: 420 });
      await same(node);
      image.resolve();
      await article
        .locator("a[hidden] img")
        .waitFor({ state: "attached", timeout: 4000 });
      assert.match(await article.innerText(), /Test introduction/);
    } else assert.equal(await article.count(), 0);
    await page.waitForTimeout(450);
    assert.equal(requests - before, 1);
    await same(node);
    await close.click();
    assert.equal(await panel.count(), 0);
    await page.setViewportSize({ width: 900, height: 368 });
    console.log(mode, "kept the same panel");
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await go(86.92529, 27.98791, 13, "Mount Everest");
  const first = requestStart(),
    late = Promise.withResolvers();
  reply = async (route) => {
    first.resolve();
    await late.promise;
    await success(route, "Mount Everest", 86.92529, 27.98791, "mountain");
  };
  const old = await select("Mount Everest");
  await first.promise;
  const other = await page.evaluate(async () => {
    const { featureAt } = await import("/features.ts");
    return atlas
      .queryRenderedFeatures()
      .map((f) => f.properties)
      .find(
        (p) =>
          p.kind === "peak" &&
          p.name !== "Mount Everest" &&
          featureAt(atlas, atlas.project([p.x, p.y]))?.id === p.id,
      );
  });
  assert(other);
  reply = (route) => success(route, other.name, other.x, other.y, "mountain");
  const current = await select(other.name);
  assert(!(await old.evaluate((el) => el.isConnected)));
  await article.waitFor({ timeout: 9000 });
  late.resolve();
  await article.locator("img").waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  await same(current);
  assert(
    (await article.innerText()).includes("Test introduction for " + other.name),
  );
  await close.click();
  for (const action of ["pan", "zoom", "close"]) {
    const gate = Promise.withResolvers();
    reply = async (route) => {
      await gate.promise;
      await route.abort();
    };
    await select("Mount Everest");
    if (action === "close") await close.click();
    else
      await page.evaluate((action) => {
        if (action === "pan") atlas.panBy([12, 0], { duration: 0 });
        else atlas.zoomIn({ duration: 0 });
      }, action);
    gate.resolve();
    await panel.waitFor({ state: "detached", timeout: 3000 });
    await page.waitForTimeout(750);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Rapid replacement, stale response and deliberate dismissals passed",
  );
} finally {
  await browser.close();
}
