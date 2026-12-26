import { chromium } from "playwright";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
// Independent winding-number check of the DOM anchor centres against the
// shipped polygons, without calling the application's placement code.
const parts = new Map();
function add(file) {
  for (const [, g, id] of JSON.parse(
    gunzipSync(fs.readFileSync("public/admin/" + file + ".json.gz")),
  )) {
    if (!parts.has(id)) parts.set(id, []);
    parts.get(id).push(g.coordinates);
  }
}
for (const [key, type] of JSON.parse(
  fs.readFileSync("public/admin/index.json"),
))
  if (type === "polygon") add(key);
function verify({ id, lng, lat }) {
  if (!parts.has(id) && /^[A-Z]{3}$/.test(id)) add("countries/" + id);
  function inside(ring) {
    let winding = 0;
    for (let i = 1; i < ring.length; i++) {
      const [x, y] = ring[i - 1],
        [u, v] = ring[i];
      const cross = (u - x) * (lat - y) - (lng - x) * (v - y);
      if (y <= lat && v > lat && cross > 0) winding++;
      if (y > lat && v <= lat && cross < 0) winding--;
    }
    return winding !== 0;
  }
  assert(
    parts
      .get(id)
      ?.some(([outer, ...holes]) => inside(outer) && !holes.some(inside)),
    JSON.stringify({ id, lng, lat }),
  );
}
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const p = await browser.newPage({ viewport: { width: 1080, height: 760 } });
p.on("pageerror", console.error);
p.on("console", (m) => {
  if (/Boundary|Error|layers\[/.test(m.text()))
    console.log(m.text().slice(0, 280));
});
try {
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  for (const [name, lng, lat, zoom, bearing = 0] of [
    ["Galle", 80.411, 6.069, 11],
    ["pan", 80.412, 6.072, 11],
    ["rotate", 80.417, 6.079, 12, 58],
    ["short", 80.411, 6.069, 14, 35],
    ["detail", 80.411, 6.069, 16, 101],
    ["province", 80.217, 6.38, 10],
    ["Oxford", -1.682, 51.804, 10],
    ["Edinburgh", -3.18, 55.892, 11],
    ["Colorado", -104, 41, 10],
    ["Fairfax", -77.422, 38.962, 11],
    ["Canada", -110.5, 49, 10],
    ["Idaho", -117.04, 49, 10],
    ["Matara", 80.548, 5.954, 13],
  ]) {
    await p.evaluate(
      ([name, lng, lat, zoom, bearing]) => {
        const options = { center: [lng, lat], zoom, bearing };
        if (name === "pan" || name === "rotate")
          atlas.easeTo({ ...options, duration: 360 });
        else atlas.jumpTo(options);
      },
      [name, lng, lat, zoom, bearing],
    );
    await p.waitForFunction(() => atlas.loaded() && !atlas.isMoving());
    await p.waitForTimeout(850);
    let labels = await p.evaluate(() =>
      [
        ...document.querySelectorAll(".side-labels:not([hidden]) [data-pair]"),
      ].map((g) => [
        g.dataset.pair,
        ...[...g.children].map((el) => el.textContent),
      ]),
    );
    console.log(
      name,
      await p.locator(".side-labels").getAttribute("data-duration"),
      labels.map((l) => l.slice(1).join("/")).join(", "),
    );
    const anchors = await p.evaluate(() => {
      const r = atlas.getCanvas().getBoundingClientRect();
      return [
        ...document.querySelectorAll(".side-labels:not([hidden]) [data-id]"),
      ].map((el) => {
        const b = el.getBoundingClientRect(),
          x = b.x + b.width / 2 - r.x,
          y = b.y + b.height / 2 - r.y;
        const { lng, lat } = atlas.unproject([x, y]).wrap();
        return { id: el.dataset.id, lng, lat, x, y };
      });
    });
    for (const a of anchors) verify(a);
    for (let i = 0; i < anchors.length; i += 2) {
      const a = anchors[i],
        b = anchors[i + 1];
      const separation = Math.hypot(a.x - b.x, a.y - b.y);
      assert(separation > 33 && separation < 41);
    }
    const expected = {
      Galle: ["Galle", "Matara"],
      pan: ["Galle", "Matara"],
      rotate: ["Galle", "Matara"],
      short: ["Galle", "Matara"],
      detail: ["Galle", "Matara"],
      province: ["Southern Province"],
      Oxford: ["Oxfordshire", "Gloucestershire"],
      Edinburgh: ["City of Edinburgh", "Midlothian"],
      Colorado: ["Colorado"],
      Fairfax: ["Fairfax", "Loudoun"],
      Canada: ["Canada", "United States"],
    };
    if (expected[name])
      assert(
        labels.some((l) => expected[name].every((n) => l.includes(n))),
        name,
      );
    if (name === "Matara") assert(labels.some((l) => l[0].startsWith("4:")));
    assert.equal(new Set(labels.map((l) => l[0])).size, labels.length);
    assert(labels.every((l) => l.length === 3));
    await p.screenshot({ path: "/tmp/pairs-" + name + ".png" });
  }
  await p.getByLabel("Layers", { exact: true }).click();
  await p.getByLabel("Boundary-side labels", { exact: true }).click();
  assert.equal(await p.locator(".side-labels:visible span").count(), 0);
  assert(
    !(await p.getByLabel("Subdivision names", { exact: true }).isChecked()),
  );
  await p.getByLabel("Boundary-side labels", { exact: true }).click();
  await p.getByLabel("Layers", { exact: true }).click();
  await p.waitForSelector(".side-labels:visible span");
} finally {
  await browser.close();
}
