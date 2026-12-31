import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const p = await browser.newPage({ viewport: { width: 1160, height: 800 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
try {
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  const all = [];
  for (const [tag, x, y, zoom] of [
    ["Europe", 2.35, 48.85, 5],
    ["Alps", 8.1, 46.55, 9],
    ["Lauterbrunnen", 7.91, 46.59, 13],
    ["Himalaya", 86.925, 27.988, 12],
    ["Andes", -78.4, -0.68, 10],
    ["Victoria", 25.85, -17.93, 11],
    ["Argentina", -66.98333, -26.83333, 11],
    ["CostaRica", -84.272585, 10.25324, 15],
  ]) {
    await p.evaluate(
      ({ x, y, zoom }) => atlas.jumpTo({ center: [x, y], zoom }),
      { x, y, zoom },
    );
    await p.waitForFunction(() => atlas.loaded() && !atlas.isMoving(), null, {
      timeout: 60000,
    });
    await p.waitForTimeout(1100);
    const rows = await p.evaluate(() =>
      atlas
        .queryRenderedFeatures()
        .filter((f) => f.source === "gazetteer")
        .map((f) => f.properties),
    );
    console.log(
      tag,
      rows.length,
      rows
        .filter(
          (r) =>
            ["fall", "peak", "volcano"].includes(r.icon) ||
            r.icon.startsWith("capital"),
        )
        .slice(0, 4)
        .map((r) => [r.name, r.icon, r.caption]),
    );
    assert.equal(
      new Set(rows.map((r) => r.id)).size,
      rows.length,
      tag + " repeated ID",
    );
    all.push(...rows);
    await p.screenshot({ path: "/tmp/" + tag + ".png" });
  }
  await p.mouse.click(580, 435);
  await p.waitForTimeout(1500);
  assert.match(
    await p.locator(".maplibregl-popup").innerText(),
    /Height\s*90 m/,
  );
  console.log([...new Set(all.map((r) => r.icon))], errors);
  assert(all.some((r) => r.icon === "volcano"));
  for (const r of all.filter((r) => /^(pop|capital)/.test(r.icon))) {
    const pop = Number(
      r.detail.match(/([\d,]+) people/)?.[1].replaceAll(",", "") ?? 0,
    );
    assert.equal(
      +r.icon.at(-1),
      [1e6, 500000, 100000, 10000, 1000, 1, 0].findIndex((n) => pop >= n),
    );
  }
  await p.getByLabel("Layers", { exact: true }).click();
  for (const label of ["Feature labels", "Waterfalls", "Settlements", "Peaks"])
    await p.getByLabel(label, { exact: true }).click();
  assert.deepEqual(
    await p.evaluate(() => [
      atlas.getLayoutProperty("falls", "visibility"),
      atlas.getLayoutProperty("capitals", "visibility"),
      atlas.getLayoutProperty("peaks", "visibility"),
      atlas.getLayoutProperty("passes", "text-field"),
    ]),
    ["none", "none", "none", ""],
  );
  await p.getByLabel("Layers", { exact: true }).click();
  if (await p.locator(".maplibregl-popup-close-button").count())
    await p.locator(".maplibregl-popup-close-button").click();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".symbols summary").click();
  await p.screenshot({ path: "/tmp/legend.png" });
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 390);
  assert(all.some((r) => r.icon === "peak" && r.caption.includes(" m")));
  assert(all.some((r) => r.icon.startsWith("capital")));
  assert(
    all.some(
      (r) => r.icon === "pop6" && r.detail.includes("Population unavailable"),
    ),
  );
  assert(all.some((r) => r.icon === "fall" && r.caption === r.name));
  assert(
    all.some(
      (r) => r.icon === "fall" && r.detail.includes("90 m · vertical drop"),
    ),
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
