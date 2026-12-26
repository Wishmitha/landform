import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const rows = JSON.parse(
  gunzipSync(readFileSync("public/features/population.gz")),
);
assert.equal(rows.length, new Set(rows.map((r) => r[4])).size);
assert.equal(rows.length, new Set(rows.map((r) => r[7].id)).size);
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
    Paris: 9381921,
    Rotterdam: 1023590,
    Tokyo: 33412512,
    "New York": 13920148,
    Jakarta: 41913860,
    "São Paulo": 18949790,
    Galle: 346263,
    Ystad: 21493,
  };
  const failures = [];
  for (const [name, x, y, z] of [
    ["Paris", 2.35, 48.86, 8],
    ["Rotterdam", 4.48, 51.92, 9],
    ["Tokyo", 139.69, 35.69, 8],
    ["New York", -74, 40.71, 9],
    ["Jakarta", 106.84, -6.21, 8],
    ["São Paulo", -46.63, -23.55, 8],
    ["Galle", 80.21, 6.05, 10],
    ["Ystad", 13.82, 55.43, 11],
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
      .map((r) => r.detail.match(/UN WUP (\d+)/)?.[1])
      .filter(Boolean);
    assert.equal(codes.length, new Set(codes).size);
    const detail = places.find((r) => r.name === name)?.detail ?? "";
    console.log(name, detail);
    if (expected[name]) {
      if (
        !detail.includes(expected[name].toLocaleString("en") + " people") ||
        !detail.includes(name === "Ystad" ? "Wikidata" : "urban centre")
      )
        failures.push(name);
    } else assert(!detail.includes("UN WUP"));

    if (name === "Paris") await p.screenshot({ path: "/tmp/popParis.png" });
  }
  assert.deepEqual(failures, []);
} finally {
  await b.close();
}
