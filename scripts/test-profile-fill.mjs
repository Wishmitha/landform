// Check the rendered water boundaries independently of the depth calculation.
// Run with Vite on localhost:5173.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  // Supply known surfaces at the sampling boundary. Use the application's
  // actual chart, signed elevation scale, path builder and mode control.
  await page.route(/\/transect\.ts(?:\?t=\d+)?$/, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export * from "/transect.ts?original";
      export async function sampleProfile(path) {
        return path.map((s,i) => i===0 || i===path.length-1
          ? {...s,water:false,elevation:window.surface+10}
          : {...s,water:true,body:{class:"lake"},surface:window.surface});
      }`,
    }),
  );
  await page.goto("http://localhost:5173");
  await page.waitForFunction(() => window.atlas?.loaded());
  const canvas = page.locator(".maplibregl-canvas");
  const graph = page.locator(".profile-plot");
  for (const [surface, bed] of [
    [100, 75],
    [0, -5],
    [-100, -125],
    [-28, -35],
    [-400, -425],
  ]) {
    await page.evaluate((h) => {
      window.surface = h;
    }, surface);
    await canvas.click();
    await page
      .getByRole("button", { name: "Elevation profile", exact: true })
      .click();
    await canvas.click({ position: { x: 830, y: 300 } });
    await graph.waitFor();
    for (const mode of ["absolute", "relative"]) {
      if (mode === "relative")
        await page.getByLabel("Relative elevation", { exact: true }).click();
      const bounds = await graph.evaluate(async (node) => {
        const { heights } = await import("/atlas.ts");
        const ramp = node.querySelector("#profile-relief");
        const start = Number(ramp.getAttribute("y1")),
          end = Number(ramp.getAttribute("y2"));
        const elevation = (y) =>
          heights[0] +
          ((y - start) * (heights.at(-1) - heights[0])) / (end - start);
        const paths = node.querySelectorAll('path[fill^="url(#profile-depth"]');
        if (paths.length !== 1) throw Error("Expected one water column");
        const { y, height } = paths[0].getBBox();
        return [elevation(y), elevation(y + height)];
      });
      console.log(mode, surface, bounds);
      assert(Math.abs(bounds[0] - surface) < 0.001);
      assert(Math.abs(bounds[1] - bed) < 0.001);
    }
    await page.getByLabel("Close elevation profile").click();
  }
} finally {
  await browser.close();
}
