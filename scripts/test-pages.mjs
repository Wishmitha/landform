import { chromium } from "playwright";
import assert from "node:assert/strict";

const origin = process.env.ATLAS_ORIGIN || "http://localhost:5173";
const pages = ["/about", "/privacy", "/support"];
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const width of [1366, 390, 320, 844]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 844 ? 390 : 850 },
      hasTouch: width < 1000,
      isMobile: width < 1000,
    });
    const errors = [],
      links = new Set();
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.url());
    });
    p.on("request", (r) => {
      const u = new URL(r.url());
      if (
        u.origin !== origin ||
        /^\/(admin|features|bathymetry|serif)\/|maplibre|main\.tsx/.test(
          u.pathname,
        )
      )
        errors.push(u.href);
    });
    for (const slug of pages) {
      const response = await p.goto(origin + slug);
      assert.equal(response.status(), 200);
      await p.reload();
      assert.equal(
        await p.locator('link[rel="canonical"]').getAttribute("href"),
        "https://landform.earth" + slug,
      );
      assert.equal(await p.locator("main h1").count(), 1);
      assert.equal(await p.locator("canvas").count(), 0);
      assert.equal(await p.locator("header .cta").getAttribute("href"), "/");
      await p.keyboard.press("Tab");
      assert(
        await p
          .locator(".skip")
          .evaluate((el) => el === document.activeElement),
      );
      await p.keyboard.press("Enter");
      if (slug === "/support") {
        const summary = p.locator("summary").last();
        await summary.focus();
        await p.keyboard.press("Enter");
        assert(await summary.evaluate((el) => el.parentElement.open));
      }
      for (const img of await p.locator("main img").all()) {
        await img.scrollIntoViewIfNeeded();
        await img.evaluate((el) => el.decode());
      }
      for (const href of await p
        .locator("a")
        .evaluateAll((nodes) => nodes.map((el) => el.getAttribute("href")))) {
        if (href.startsWith("/")) links.add(href);
        if (href.startsWith("#"))
          assert.equal(await p.locator(href).count(), 1);
      }
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        slug + " overflow " + width,
      );
      if (process.env.SHOTS)
        await p.screenshot({
          path: `/tmp/lfshot-${slug.slice(1)}${width}.png`,
          fullPage: true,
        });
      if (process.env.AXE) {
        await p.addScriptTag({ path: process.env.AXE });
        const violations = await p.evaluate(async () =>
          (
            await window.axe.run({
              runOnly: {
                type: "tag",
                values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
              },
            })
          ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
        );
        if (violations.length) errors.push([slug, violations]);
      }
      await p
        .locator(
          'header nav a[href="' +
            (slug === "/support" ? "/about" : "/support") +
            '"]',
        )
        .click();
      await p.waitForLoadState();
    }
    for (const path of links)
      assert((await p.request.get(origin + path)).ok(), path);
    console.log(width, JSON.stringify(errors).slice(0, 900));
    assert.deepEqual(errors, []);
    await p.close();
  }
  for (const isMobile of [false, true]) {
    const atlas = await browser.newPage({
      hasTouch: isMobile,
      isMobile,
      viewport: isMobile
        ? { width: 390, height: 844 }
        : { width: 1280, height: 800 },
    });
    await atlas.goto(origin);
    await atlas.reload();
    await atlas.locator(".maplibregl-canvas").waitFor();
    const panel = atlas.locator(".maplibregl-ctrl-attrib-inner");
    const toggle = atlas.locator(".maplibregl-ctrl-attrib-button");
    assert(!(await panel.isVisible()));
    if (isMobile) await toggle.tap();
    else await toggle.press("Enter");
    await panel.locator('a[href*="openstreetmap.org"]').waitFor();
    assert.equal(
      await panel.locator("footer").innerText(),
      "Not for navigation",
    );
    assert.equal(
      await panel.locator('a[href="/admin/credits.html"]').count(),
      1,
    );
    assert.equal(await panel.locator('a[href="/depth-sources.html"]').count(), 1);
    assert(await panel.evaluate((el) => el.scrollWidth === el.clientWidth));
    for (const slug of pages)
      await atlas
        .locator('.maplibregl-ctrl-attrib a[href="' + slug + '"]')
        .waitFor();
    const [policy] = await Promise.all([
      atlas.waitForEvent("popup"),
      atlas.locator('.maplibregl-ctrl-attrib a[href="/privacy"]').click(),
    ]);
    await policy.locator("h1").waitFor();
    assert.equal(await policy.locator("h1").innerText(), "Privacy policy");
    await policy.close();
    await toggle.click();
    assert(!(await panel.isVisible()));
    await atlas
      .locator('.map-credit-line a[href*="openstreetmap.org"]')
      .waitFor();
    await atlas.locator('header a[aria-label="About Landform"]').click();
    await atlas.waitForURL(origin + "/about");
    await atlas.close();
  }
  console.log("Atlas links and informational routes passed");
} finally {
  await browser.close();
}
