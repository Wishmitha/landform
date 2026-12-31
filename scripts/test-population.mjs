import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const rows = JSON.parse(
  gunzipSync(readFileSync("public/features/guppd-v1-2025.gz")),
);
assert.equal(rows.length, new Set(rows.map((r) => r[4])).size);
assert.equal(rows.length, new Set(rows.map((r) => r[0])).size);
assert(
  !rows.some((r) => r[4] === "30_10389"),
  "Conflicting names for a merged footprint",
);
assert(rows.every((r) => Number.isSafeInteger(r[6]) && r[6] > 0));
assert.deepEqual(
  rows
    .filter((r) => r[3] === "Paris" && ["FR", "US"].includes(r[5]))
    .map((r) => r[6])
    .sort((a, b) => a - b),
  [5613, 8577, 9855, 19206, 9860171],
);
const b = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await b.newPage({ viewport: { width: 1160, height: 800 } });
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  await p.evaluate(async () => {
    const { icons, settlement } = await import("/symbols.ts");
    for (const [i, pop] of [
      1e6,
      500000,
      100000,
      10000,
      1000,
      999,
      null,
    ].entries()) {
      const pixels = (cap) =>
        icons
          .get(settlement(pop, cap))
          .getContext("2d")
          .getImageData(0, 0, 48, 48).data;
      const plain = pixels(false),
        capital = pixels(true);
      let red = 0;
      for (let j = 0; j < plain.length; j += 4) {
        if (plain[j + 3] !== capital[j + 3]) throw Error("Changed size " + i);
        if (capital[j] > 150 && capital[j + 1] < 100) red++;
        if (
          plain[j] === 51 &&
          plain[j + 1] === 47 &&
          plain[j + 3] === 255 &&
          plain[j] !== capital[j]
        )
          throw Error("Changed ink " + i);
      }
      if (!red) throw Error("Missing red " + i);
    }
  });
  const expected = {
    Paris: 9860171,
    Rotterdam: null,
    Tokyo: 33258422,
    "New York": 16597746,
    Jakarta: 41322387,
    "São Paulo": 19227479,
    Galle: 204444,
    Ystad: 19486,
    Colombo: 4623806,
  };
  const icons = new Map();
  const failures = [];
  for (const [name, x, y, z] of [
    ["Paris", 2.35, 48.86, 5],
    ["Paris", 2.35, 48.86, 10],
    ["Rotterdam", 4.48, 51.92, 9],
    ["Tokyo", 139.69, 35.69, 8],
    ["New York", -74, 40.71, 9],
    ["Jakarta", 106.84, -6.21, 8],
    ["São Paulo", -46.63, -23.55, 8],
    ["Galle", 80.21, 6.05, 10],
    ["Ystad", 13.82, 55.43, 9],
    ["Ystad", 13.82, 55.43, 12],
    ["Colombo", 79.85, 6.94, 10],
  ]) {
    await p.evaluate(
      ({ x, y, z }) => atlas.jumpTo({ center: [x, y], zoom: z }),
      { x, y, z },
    );
    await p.waitForFunction(() => atlas.loaded());
    await p.waitForTimeout(1000);
    const places = await p.evaluate(() =>
      atlas
        .queryRenderedFeatures({
          layers: ["cities", "capitals", "villages", "towns"],
        })
        .map((f) => f.properties),
    );
    const codes = places
      .map((r) => r.detail.match(/projection · (\d+_\d+)/)?.[1])
      .filter(Boolean);
    assert.equal(codes.length, new Set(codes).size);
    const detail = places.find((r) => r.name === name)?.detail ?? "";
    console.log(name, detail);
    const icon = places.find((r) => r.name === name)?.icon;
    if (icons.has(name)) assert.equal(icon, icons.get(name));
    icons.set(name, icon);
    if (expected[name]) {
      if (
        !detail.includes(expected[name].toLocaleString("en") + " people") ||
        !detail.includes("GUPPD · 2025 · urban settlement projection")
      )
        failures.push(name);
    } else assert(detail.includes("Population unavailable"));

    if (name === "Paris") await p.screenshot({ path: "/tmp/popParis.png" });
  }
  assert.deepEqual(failures, []);
  let attempts = 0;
  await p.route("**/features/guppd-v1-2025.gz", (route) => {
    attempts++;
    return route.fulfill({ status: 404 });
  });
  await p.reload();
  await p.waitForFunction(() => window.atlas?.loaded());
  await p.evaluate(() => atlas.jumpTo({ center: [2.35, 48.86], zoom: 8 }));
  await p.waitForFunction(() =>
    atlas
      .queryRenderedFeatures({ layers: ["capitals"] })
      .some(
        ({ properties: r }) =>
          r.name === "Paris" &&
          r.icon === "capital6" &&
          r.detail.includes("Population unavailable"),
      ),
  );
  assert.equal(attempts, 1);
} finally {
  await b.close();
}
