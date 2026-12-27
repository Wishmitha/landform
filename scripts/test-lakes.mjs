import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  }),
  p = await b.newPage({ viewport: { width: 1040, height: 760 } });
try {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.text().includes("Lake labels")) errors.push(m.text());
  });
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  for (const [x, y, z, name, bearing = 0] of [
    [14.09, 46.36, 14, "Lake Bled"],
    [50, 45, 11, "Caspian Sea"],
    [51, 39, 10, "Caspian Sea"],
    [-87, 44, 8, "Lake Michigan"],
    [-87.4, 42.4, 12, "Lake Michigan"],
    [6.55, 46.45, 10, "Lake Geneva"],
    [33, -1, 9, "Lake Victoria"],
    [-111.38, 37.03, 13, "Lake Powell"],
    [7.71, 46.69, 12, "Lake Thun", 32],
    [34, 43, 9, ""],
    [6, 46, 4, ""],
  ]) {
    await p.evaluate(
      ([x, y, z, bearing]) => {
        atlas.jumpTo({ center: [x, y], zoom: z, bearing });
      },
      [x, y, z, bearing],
    );
    await p.waitForFunction(() => atlas.isSourceLoaded("atlas"), null, {
      timeout: 25000,
    });
    await p.waitForTimeout(1100);
    if (name)
      await p
        .waitForFunction(
          (n) =>
            atlas
              .queryRenderedFeatures({ layers: ["lakeLabels"] })
              .some((f) => f.properties.name === n),
          name,
          { timeout: 7000 },
        )
        .catch(() => {});
    const info = await p.evaluate(() => {
      const labels = atlas.queryRenderedFeatures({ layers: ["lakeLabels"] });
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = "italic 14px sans-serif";
      return {
        static: atlas
          .queryRenderedFeatures({ layers: ["seas"] })
          .map((f) => f.properties.name),
        labels: labels.map((f) => {
          const pos = atlas.project(f.geometry.coordinates),
            w = ctx.measureText(f.properties.name).width / 2;
          let safe = true;
          for (let dx = -w; dx <= w; dx += 4)
            for (let dy = -8; dy <= 8; dy += 4) {
              if (
                !atlas
                  .queryRenderedFeatures([pos.x + dx, pos.y + dy], {
                    layers: ["water"],
                  })
                  .some((t) => t.id === f.id)
              )
                safe = false;
            }
          return { name: f.properties.name, id: f.id, safe };
        }),
      };
    });
    console.log(name, JSON.stringify(info).slice(0, 450));
    if (name === "Lake Bled") {
      // Pan until just 12 pixels of the island lake remain in view.
      const id = info.labels.find((l) => l.name === name).id;
      await p.evaluate((id) => {
        const water = atlas
          .queryRenderedFeatures({ layers: ["water"] })
          .filter((f) => f.id === id);
        const min = Math.min(
          ...water.flatMap((f) =>
            f.geometry.coordinates
              .flat(f.geometry.type === "Polygon" ? 1 : 2)
              .map((v) => atlas.project(v).x),
          ),
        );
        atlas.panBy([min - atlas.getCanvas().clientWidth + 12, 0], {
          duration: 250,
        });
      }, id);
      await p.waitForTimeout(1800);
      const sliver = await p.evaluate(
        (id) =>
          ["water", "lakeLabels"].map((layer) =>
            atlas
              .queryRenderedFeatures({ layers: [layer] })
              .some((f) => f.id === id),
          ),
        id,
      );
      assert.deepEqual(sliver, [true, false]);
    }
    assert.equal(
      new Set(info.labels.map((l) => l.id)).size,
      info.labels.length,
    );
    assert(info.labels.every((l) => l.safe && !info.static.includes(l.name)));
    if (name)
      assert(
        info.labels.some((l) => l.name === name),
        name,
      );
    else assert.equal(info.labels.length, 0);
  }
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
