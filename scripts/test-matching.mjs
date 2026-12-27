import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  }),
  p = await b.newPage();
try {
  await p.goto("http://localhost:5173");
  await p.waitForFunction(() => window.atlas?.loaded());
  p.on("console", async (m) => {
    if (m.text().includes("[Landform Wikipedia]")) console.log(m.text());
  });
  for (const [name, kind, x, y, c, k, title] of [
    [
      "Kilimanjaro",
      "peak",
      37.355,
      -3.067,
      "Tanzania",
      "TZ",
      "Mount Kilimanjaro",
    ],
    ["Mt. Fuji", "peak", 138.727, 35.36, "Japan", "JP", "Mount Fuji"],
    [
      "Keswick",
      "town",
      -3.135,
      54.601,
      "United Kingdom",
      "GB",
      "Keswick, Cumbria",
    ],
    ["Mumbai", "city", 72.88, 19.08, "India", "IN", "Mumbai"],
    ["Sao Paulo", "city", -46.63, -23.55, "Brazil", "BR", "São Paulo"],
    [
      "Oxford",
      "city",
      -89.519,
      34.366,
      "United States",
      "US",
      "Oxford, Mississippi",
    ],
    ["Oxford", "city", -1.26, 51.75, "United Kingdom", "GB", "Oxford"],
  ]) {
    const value = await p
      .evaluate(
        async ([name, kind, x, y, c, k]) =>
          (
            await (
              await import("/preview.ts")
            ).preview(
              { name, kind, x, y, id: name },
              c,
              k,
              AbortSignal.timeout(24000),
            )
          )?.title,
        [name, kind, x, y, c, k],
      )
      .catch((e) => console.log(e.message));
    console.log(name, value, title);
    assert.equal(value, title);
  }
  // Controlled responses exercise fallback paths that depend on changing search results.
  const checks = await p.evaluate(async () => {
    const { preview } = await import("/preview.ts");
    const original = window.fetch;
    let mode = "",
      calls = 0,
      coord = "";
    const f = { name: "Northvale", kind: "town", x: 15, y: 45 };
    const page = {
      title: f.name,
      pageid: 1,
      canonicalurl: "https://en.wikipedia.org/wiki/Northvale",
      extract: "Intro",
      description: "town",
      coordinates: [{ lon: 15, lat: 45 }],
    };
    const read = (id, extra = {}, signal = new AbortController().signal) =>
      preview({ ...f, id, ...extra }, "", "", signal).then((r) => r?.title);
    window.fetch = async (url, ...args) => {
      const u = new URL(url, location.href);
      if (!u.hostname.includes("wiki")) return original(url, ...args);
      calls++;
      if (u.hostname === "query.wikidata.org")
        return Response.json({ results: { bindings: [] } });
      const q = u.searchParams;
      const stage = q.get("generator"),
        title = q.get("titles");
      if (q.get("action") === "wbgetentities")
        return Response.json({
          entities: {
            Q20: { id: "Q20", sitelinks: { enwiki: { title: "Wrong" } } },
          },
        });
      if (q.get("action") === "wbsearchentities")
        return Response.json({ search: [] });
      if (mode === "geo") {
        if (stage !== "geosearch")
          return Response.json({ query: { pages: [] } });
        coord = q.get("ggscoord");
        return Response.json({
          query: {
            pages: [
              {
                ...page,
                title: "Northvale Station",
                description: "railway station",
                pageid: 2,
              },
              {
                ...page,
                title: "Northvale (town)",
                coordinates: [{ lon: 15, lat: 45.01 }],
              },
            ],
          },
        });
      }
      if (mode === "tie")
        return Response.json({
          query: {
            pages: [
              { ...page, title: "Northvale, East" },
              { ...page, title: "Northvale, West", pageid: 3 },
            ],
          },
        });
      if (title === "Wrong")
        return Response.json({
          query: {
            pages: [
              {
                ...page,
                title,
                coordinates: [{ lat: -30, lon: 80 }],
                pageprops: { wikibase_item: "Q21" },
              },
            ],
          },
        });
      return Response.json({
        query: {
          pages: [
            {
              ...page,
              coordinates: mode === "explicit" ? undefined : page.coordinates,
            },
          ],
        },
      });
    };
    try {
      const stale = await read("stale", { qid: "Q20", wiki: "en:Wrong" });
      mode = "explicit";
      const absent = await read("explicit", { wiki: "en:Northvale" });
      mode = "geo";
      const geo = await read("geo");
      mode = "tie";
      const tie = await read("tie");
      mode = "shared";
      calls = 0;
      const controller = new AbortController();
      const a = read("shared", {}, controller.signal).catch((e) => e.name);
      const b = read("shared");
      controller.abort();
      return [stale, absent, geo, coord, tie, await a, await b, calls];
    } finally {
      window.fetch = original;
    }
  });
  assert.deepEqual(checks, [
    "Northvale",
    "Northvale",
    "Northvale (town)",
    "45|15",
    undefined,
    "AbortError",
    "Northvale",
    1,
  ]);
} finally {
  await b.close();
}
