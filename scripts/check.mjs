import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const p = await browser.newPage({ viewport: { width: 1080, height: 760 } });
p.on("pageerror", console.error);
p.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404"))
    console.log(m.text().slice(0, 240));
});
try {
  await p.goto("http://localhost:5173");
  const settle = async () => {
    await p.waitForFunction(
      () => window.atlas?.loaded() && !atlas.isMoving(),
      null,
      { timeout: 30000 },
    );
    await p.waitForTimeout(900);
    assert.equal(await p.locator(".status").count(), 0);
  };
  await settle();
  const legend = await p.locator("aside").innerText();
  const toggle = async (name) => {
    await p.getByLabel("Layers", { exact: true }).click();
    await p.getByLabel(name, { exact: true }).click();
    await p.getByLabel("Layers", { exact: true }).click();
  };
  await toggle("Subdivision names");
  const results = [];
  for (const [place, x, y, z, expected] of [
    ["world", 0, 25, 2],
    ["Europe", 8, 47, 4],
    ["Britain", -2, 54, 6],
    ["England", -1.258, 51.753, 9.8, "Oxfordshire"],
    ["LocalEngland", -2, 52, 12.75],
    ["Scotland", -3.19, 55.95, 9.8, "City of Edinburgh"],
    ["LocalScotland", -3.4, 56, 12.75],
    ["States", -77.1, 39, 6],
    ["USA", -77.31, 38.85, 10, "Fairfax"],
    ["LocalUSA", -77.305, 38.85, 12.75],
    ["Provinces", 80.5, 7, 7],
    ["Districts", 80.38, 6.14, 9.8],
    ["Galle", 80.217, 6.045, 11.4, "Galle District"],
    ["Matara", 80.548, 5.954, 13, "Matara District"],
  ]) {
    await p.evaluate(
      ([x, y, z]) => {
        atlas.jumpTo({ center: [x, y], zoom: z });
      },
      [x, y, z],
    );
    await settle();
    assert.equal(await p.locator("aside").innerText(), legend);
    const data = await p.evaluate(() => {
      const features = atlas
        .queryRenderedFeatures()
        .filter((f) => /^(boundary-|local-|division-name)/.test(f.layer.id));
      return {
        lines: [
          ...new Set(
            features
              .filter((f) => f.layer.type === "line")
              .map((f) => f.properties.admin_level || f.layer.id),
          ),
        ],
        names: features
          .filter((f) => f.layer.type === "symbol")
          .map((f) => f.properties.name)
          .slice(0, 6),
        sea: features.some((f) => f.properties.maritime === 1),
      };
    });
    console.log(place, data);
    assert(!data.sea);
    if (z === 2) assert.equal(data.lines.length, 0);
    const required = {
      Europe: [2],
      Britain: [4],
      England: [6],
      Scotland: [6],
      States: [4],
      USA: [4, 6],
      Provinces: [4],
      Districts: [4, 5],
      Galle: ["local-3"],
      Matara: ["local-3", "local-4"],
    };
    for (const tier of required[place] ?? [])
      assert(data.lines.includes(tier), place + " missing " + tier);
    if (place === "Matara") assert(data.names.length);
    if (place === "Districts") assert(data.names.includes("Southern Province"));
    if (expected) {
      await p.mouse.click(540, 415);
      await p.waitForFunction(
        (name) =>
          [...document.querySelectorAll(".point-unit")].some((row) =>
            row.innerText.includes(name),
          ) &&
          document
            .querySelector(".point-elevation")
            ?.innerText.endsWith(" m"),
        expected,
        { timeout: 15000 },
      );
      const text = await p.locator(".maplibregl-popup").innerText();
      console.log(text);
      if (["Galle", "Matara"].includes(place))
        assert(
          text.includes("Southern Province") &&
            text.includes("Grama Niladhari") &&
            text.includes("Divisional Secretariat"),
        );
      results.push([
        place,
        text.includes(expected) && /Elevation\s*-?[\d,.]+ m/.test(text),
      ]);
    }
    await p.screenshot({ path: "/tmp/admin-" + place + ".png" });
  }
  await toggle("Administrative borders");
  await settle();
  assert.equal(
    await p.evaluate(
      () =>
        atlas
          .queryRenderedFeatures()
          .filter((f) => /^(boundary-|local-)/.test(f.layer.id)).length,
    ),
    0,
  );
  await toggle("Subdivision names");
  await p.setViewportSize({ width: 390, height: 844 });
  await toggle("Administrative borders");
  await settle();
  // Rotation preserves the previous selection, which can cover the map centre.
  assert.match(await p.locator(".point-panel").innerText(), /Matara District/);
  await p.locator(".point-popup .maplibregl-popup-close-button").click();
  const canvas = await p.locator(".maplibregl-canvas").boundingBox();
  await p.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await p.waitForFunction(() =>
    document
      .querySelector(".maplibregl-popup")
      ?.innerText.includes("Matara District"),
  );
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 390);
  await p.screenshot({ path: "/tmp/admin-mobile.png" });
  console.log(results);
  assert(results.every((r) => r[1]));
} finally {
  await browser.close();
}
