import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  }),
  p = await b.newPage();
try {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  let requests = 0;
  p.on("request", (r) => {
    if (r.url().includes("wiki") && r.resourceType() === "fetch") requests++;
  });
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  const spinner = p.locator(".wiki-check");
  for (const [x, y, z, kind, name, article] of [
    [6.55, 46.45, 10, "lake", "Lake Geneva", "Lake Geneva"],
    [-0.121, 51.506, 13, "river", "River Thames", "River Thames"],
    [-84.272585, 10.25324, 15, "fall", "Catarata Del Toro"],
    [-87, 44, 7, "lake", "Lake Michigan", "Lake Michigan"],
    [2.35, 48.853, 13, "river", "Seine"],
    [6.85, 46.9, 11, "lake", "Lake Neuchâtel", "Lake Neuchâtel"],
    [-20.121682, 64.32661, 14, "fall", "Gullfoss Falls", "Gullfoss"],
  ]) {
    const before = requests;
    await p.evaluate(
      ([x, y, z]) => {
        atlas.jumpTo({ center: [x, y], zoom: z });
      },
      [x, y, z],
    );
    await p.waitForTimeout(3600);
    if (kind === "fall")
      await p.waitForFunction(
        (n) =>
          atlas
            .queryRenderedFeatures()
            .some(
              (f) => f.properties.kind === "fall" && f.properties.name === n,
            ),
        name,
        { timeout: 18000 },
      );
    const pos = await p.evaluate((kind) => {
      const canvas = atlas.getCanvas().getBoundingClientRect();
      let x = canvas.width / 2,
        y = canvas.height / 2;
      if (kind === "river") {
        const points = atlas
          .queryRenderedFeatures({ layers: ["rivers"] })
          .filter((f) => f.properties.name && f.geometry.type === "LineString")
          .flatMap((f) => f.geometry.coordinates.map((c) => atlas.project(c)));
        const dist = (a) => Math.hypot(a.x - x, a.y - y);
        const point = points.sort((a, b) => dist(a) - dist(b))[0];
        if (point) {
          x = point.x;
          y = point.y;
        }
      }
      return [x + canvas.left, y + canvas.top];
    }, kind);
    assert.equal(requests, before);
    await p.emulateMedia({
      reducedMotion: kind === "fall" ? "reduce" : "no-preference",
    });
    await p.mouse.click(...pos);
    await spinner.waitFor({ state: "visible", timeout: 4000 });
    assert.equal(
      await spinner.evaluate(
        (el) => getComputedStyle(el, "::before").animationName,
      ),
      kind === "fall" ? "none" : "wiki-spin",
    );
    const text = await p.locator(".point-panel").innerText();
    console.log(text.split("\n").slice(0, 3));
    assert(text.includes(name) && text.includes("Map point"));
    if (name === "Catarata Del Toro")
      assert(text.includes("90 m · vertical drop"));
    await spinner.waitFor({ state: "hidden", timeout: 21000 });
    assert(requests > before);
    const title = await p
      .locator(".point-article > a[target]")
      .allTextContents();
    console.log(title);
    if (article) assert(title.includes(article + " ↗"));
    else assert.equal(title.length, 0);
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
