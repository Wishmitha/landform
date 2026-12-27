import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { feature } from "topojson-client";

// Cold browser contexts make every case independent of the last country's cache.
const cases = [
  ["India", 73.62, 21.12, 8, 1, "Gujarat", "Maharashtra"],
  ["Bangladesh", 89, 24, 8, 0, "India", "Bangladesh"],
  ["Australia", 146, -36, 8, 1, "New South Wales", "Victoria"],
  ["Canada", -79.09, 46.68, 8, 1, "Ontario", "Quebec"],
  ["China", 113, 25.03, 8, 1, "Guangdong", "Hunan"],
  ["Brazil", -45.78, -22.63, 8, 1, "São Paulo", "Minas Gerais"],
  ["Utrecht", 5.15, 52.1, 12.4, 2, "Utrecht", "Bunnik"],
  ["Guarulhos", -46.57, -23.53, 12, 2, "São Paulo", "Guarulhos"],
  ["Kenya", 37, -1, 8, 1, "Kiambu", "Murang"],
  ["Galle", 80.41, 6.07, 11, 2, "Galle", "Matara"],
  ["Kalutara", 80.15, 6.4, 10, 2, "Galle", "Kalutara"],
  ["Florida", -86.5, 31, 9, 1, "Alabama", "Florida"],
  ["Okaloosa", -86.79, 30.7, 10, 2, "Santa Rosa", "Okaloosa"],
  ["Scotland", -2.7, 55.65, 8, 1, "Scotland", "England"],
  ["Yorkshire", -1.5, 54.475, 10, 2, "North Yorkshire", "Darlington"],
  ["France", 7.6, 48.3, 8, 0, "France", "Germany"],
];
function verifyAnchors(anchors, files) {
  const shapes = new Map();
  for (const path of files) {
    const t = JSON.parse(
      gunzipSync(readFileSync("public/admin/" + path + ".json.gz")),
    );
    const rows =
      t.type === "Topology"
        ? feature(t, t.objects.units).features.map((f) => [
            f.properties.name,
            f.geometry,
            f.id,
          ])
        : t;
    for (const [, g, id] of rows) {
      if (!shapes.has(id)) shapes.set(id, []);
      shapes.get(id).push(g.coordinates);
    }
  }
  for (const [id, x, y] of anchors) {
    function inside(ring) {
      let winding = 0;
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = ring[i - 1],
          [c, d] = ring[i];
        const cross = (c - a) * (y - b) - (x - a) * (d - b);
        if (b <= y && d > y && cross > 0) winding++;
        if (b > y && d <= y && cross < 0) winding--;
      }
      return winding !== 0;
    }
    assert(
      shapes
        .get(id)
        ?.some(([outer, ...holes]) => inside(outer) && !holes.some(inside)),
      id,
    );
  }
}
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const failures = [];
try {
  for (const [country, lng, lat, z, rank, a, b] of cases) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(country))
      continue;
    const p = await browser.newPage({ viewport: { width: 1080, height: 760 } });
    const requests = [];
    p.on("response", (r) => {
      if (r.url().includes("/admin/"))
        requests.push(r.status() + ":" + r.url().split("/admin/")[1]);
    });
    p.on("pageerror", (e) => console.error(e.message));
    try {
      if (country === "Utrecht") {
        // Let MapLibre settle before a transient failure. The pair should
        // recover without another camera event.
        await p.route(
          "**/admin/world/*.json.gz",
          async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            await route.fulfill({
              status: 503,
              body: "Temporary test failure",
            });
          },
          { times: 1 },
        );
      }
      await p.goto("http://localhost:5173/?debugBorders");
      await p.waitForFunction(() => window.atlas?.isStyleLoaded());
      async function view(x, y, zoom) {
        await p.evaluate(
          ([x, y, zoom]) => {
            atlas.jumpTo({ center: [x, y], zoom });
          },
          [x, y, zoom],
        );
        await p.waitForFunction(
          () =>
            atlas.loaded() &&
            !atlas.isMoving() &&
            document.querySelector(".side-labels")?.dataset.trace,
        );
        await p.waitForTimeout(450);
        const { trace, anchors } = await p.evaluate(() => {
          const overlay = document.querySelector(".side-labels");
          const root = atlas.getCanvas().getBoundingClientRect();
          return {
            trace: JSON.parse(overlay.dataset.trace),
            anchors: [...overlay.querySelectorAll("span")].map((el) => {
              const rect = el.getBoundingClientRect();
              const { lng, lat } = atlas
                .unproject([
                  rect.left + rect.width / 2 - root.left,
                  rect.top + rect.height / 2 - root.top,
                ])
                .wrap();
              return [el.dataset.id, lng, lat];
            }),
          };
        });
        console.log(
          country,
          zoom,
          trace.levels,
          trace.rendered.map((pair) => pair.slice(1).join("/")).join(", "),
          requests.length,
        );
        const ok = trace.rendered.some(
          ([key, ...names]) =>
            key.startsWith(rank + ":") &&
            [a, b].every((expected) =>
              names.some((name) => name.includes(expected)),
            ),
        );
        if (!ok) {
          console.log(JSON.stringify(trace).slice(0, 1600));
          await p.screenshot({ path: "/tmp/rejected-" + country + ".png" });
        }
        assert(ok, country + " " + a + " / " + b);
        assert.deepEqual(trace.failed, []);
        assert.equal(
          trace.rendered.length,
          new Set(trace.rendered.map(([id]) => id)).size,
        );
        assert.equal(anchors.length, trace.rendered.length * 2);
        verifyAnchors(anchors, trace.requested);
      }
      await view(lng, lat, z);
      if (country === "Utrecht") {
        assert(requests.some((r) => r.startsWith("503:world/")));
        await view(5.09, 52.08, z);
        await view(lng, lat, z);
      }
      await p.screenshot({ path: "/tmp/global-" + country + ".png" });
      if (country === "India" || country === "Bangladesh") {
        const tile = 360 / 2 ** z;
        const edge = Math.round((lng + 180) / tile) * tile - 180;
        await view(edge - 0.03, lat, z);
        await view(edge + 0.03, lat, z);
        await view(lng, lat, z + 1);
        await view(lng, lat, z);
      }
    } catch (e) {
      console.error(country, e.message);
      failures.push(country);
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
