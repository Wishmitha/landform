import { chromium } from "playwright";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (m) => {
  if (m.type() === "error") console.log(m.text().slice(0, 200));
});
page.on("pageerror", console.error);
page.on("response", (r) => {
  if (r.status() >= 400) console.log(r.status(), r.url());
});
await page.goto("http://localhost:5173");
await page.waitForFunction(() => window.atlas?.loaded(), null, {
  timeout: 60000,
});
const legend = await page.locator("aside").innerText();
for (const place of ["World", "Scotland", "Galle & Matara"]) {
  if (place !== "World") {
    await page.locator("input[type=search]").click();
    await page.getByText(place, { exact: false }).first().click();
    await page.waitForTimeout(1400);
    await page.waitForFunction(() => atlas.loaded() && !atlas.isMoving());
  }
  await page.waitForTimeout(700);
  if (legend !== (await page.locator("aside").innerText()))
    throw Error("Legend changed");
  console.log(
    place,
    await page.evaluate(() => [
      atlas.getZoom(),
      atlas
        .queryRenderedFeatures({ layers: ["cities", "towns", "countries"] })
        .map((f) => f.properties["name:en"] || f.properties.name)
        .slice(0, 18),
    ]),
  );
  await page.screenshot({ path: "/tmp/" + place.split(" ")[0] + ".png" });
}
await page.mouse.click(650, 280);
await page.waitForFunction(() =>
  document
    .querySelector(".maplibregl-popup")
    ?.innerText.includes("m elevation"),
);
console.log(await page.locator(".maplibregl-popup").innerText());
await page.getByLabel("Layers", { exact: true }).click();
await page.getByText("Contours", { exact: true }).click();
await page.waitForTimeout(4500);
console.log(
  await page.evaluate(() => [
    atlas.getLayoutProperty("lines", "visibility"),
    atlas.queryRenderedFeatures({ layers: ["lines"] }).length,
    atlas
      .querySourceFeatures("contours", { sourceLayer: "contours" })
      .slice(0, 2)
      .map((f) => f.properties),
  ]),
);
await page.evaluate(() => {
  atlas.jumpTo({ center: [80.43, 6.27], zoom: 12 });
});
await page.waitForTimeout(4000);
await page.screenshot({ path: "/tmp/hills.png" });
console.log(
  await page.evaluate(() => [
    atlas
      .queryRenderedFeatures({ layers: ["lines"] })
      .slice(0, 3)
      .map((f) => f.properties),
    atlas.getZoom(),
    atlas.getLayoutProperty("altitudes", "visibility"),
    atlas.queryRenderedFeatures({ layers: ["lines"] }).length,
    atlas.queryRenderedFeatures({ layers: ["altitudes"] }).length,
  ]),
);
await page.setViewportSize({ width: 390, height: 844 });
await page.getByLabel("World view").click();
await page.waitForTimeout(1800);
await page.screenshot({ path: "/tmp/mobile.png" });
await page.locator("input[type=search]").fill("Edinburgh");
await page.keyboard.press("Enter");
await page.waitForTimeout(2500);
console.log(await page.locator("section").innerText());
await browser.close();
