import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  }),
  p = await b.newPage();
try {
  p.on("pageerror", console.error);
  p.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("404"))
      console.log(m.text().slice(0, 180));
  });
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  await p.route(/https:.*wiki.*\//, (route) => route.abort());
  for (const [x, y, z, expected] of [
    [19.04, 47.5, 11, "2,850 km"],
    [-121.51, 38.58, 12, "644 km"],
    [-0.12, 51.506, 13, undefined],
  ]) {
    await p.evaluate(
      ([x, y, z]) => {
        atlas.jumpTo({ center: [x, y], zoom: z });
      },
      [x, y, z],
    );
    await p.waitForFunction(() => atlas.isSourceLoaded("atlas"));
    await p.waitForTimeout(1600);
    const pos = await p.evaluate(async () => {
      const { featureAt } = await import("/features.ts");
      const hits = atlas.queryRenderedFeatures({ layers: ["riverNames"] });
      const c = atlas.getCanvas().getBoundingClientRect();
      const center = atlas.project(atlas.getCenter());
      const points = hits
        .filter((h) => h.geometry.type === "LineString")
        .flatMap((h) => h.geometry.coordinates.map((pt) => atlas.project(pt)))
        .sort((a, b) => a.dist(center) - b.dist(center));
      for (const pt of points.slice(0, 30)) {
        const f = featureAt(atlas, pt);
        if (f?.kind === "river") {
          const text = atlas.getLayoutProperty("riverNames", "text-field");
          const label =
            f.name + (f.riverLength ? " (" + f.riverLength + ")" : "");
          const match = atlas
            .queryRenderedFeatures({
              layers: ["riverNames"],
              filter: ["==", text, label],
            })
            .some((h) => h.id === f.waterId);
          if (match)
            return [pt.x + c.left, pt.y + c.top, f.name, f.riverLength, label];
        }
      }
    }, null);
    console.log(x, pos);
    assert(pos);
    assert.equal(pos[3], expected);
    await p.screenshot({ path: "/tmp/riv" + x + ".png" });
    await p.mouse.click(pos[0], pos[1]);
    await p.waitForTimeout(300);
    const text = (
      await p.locator(".point-panel").innerText({ timeout: 2000 })
    ).split("Map point")[0];
    console.log(text);
    assert(text.includes(pos[2]) && text.includes("River"));
    assert.equal(text.includes("Length"), !!expected);
    if (expected) assert(text.includes(expected));
  }
} finally {
  await b.close();
}
