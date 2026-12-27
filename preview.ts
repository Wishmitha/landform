import { waterName, type Selection } from "./features";
import { km, atlasTile } from "./nearby";

type Photo = { src: string; file: string; credit: string };
export type Preview = {
  title: string;
  url: string;
  intro: string;
  photo?: Photo;
};
type Page = {
  title: string;
  missing?: boolean;
  canonicalurl?: string;
  extract?: string;
  thumbnail?: { source: string };
  pageimage?: string;
  pageprops?: { wikibase_item?: string; disambiguation?: string };
  coordinates?: { lon: number; lat: number }[];
};
const cache = new Map<string, Preview>();
const api = (lang: string) => "https://" + lang + ".wikipedia.org/w/api.php";
const wd = "https://www.wikidata.org/w/api.php";
const normal = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\s*\([^()]+\)$/, "")
    .replace(/[\p{M}\p{P}\s]/gu, "");
let next = 0;
async function request(
  url: string,
  params: Record<string, string>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (next - Date.now() > 5000) throw Error("Rate limit");
  const start = Math.max(Date.now(), next);
  next = start + 300;
  await new Promise((r) => setTimeout(r, Math.max(0, start - Date.now())));
  signal.throwIfAborted();
  const response = await fetch(
    url + "?" + new URLSearchParams({ format: "json", origin: "*", ...params }),
    {
      signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
      headers: {
        "Api-User-Agent":
          "Landform/1.0 (https://github.com/Wishmitha/landform)",
      },
    },
  );
  if (response.status === 429)
    next =
      Date.now() + 1000 * (Number(response.headers.get("Retry-After")) || 60);
  if (!response.ok) throw Error("Wikimedia unavailable");
  return response.json();
}
// Large lakes can span tiles that do not contain their label. Only join identical IDs.
const lakeNames = new Map<number, ReturnType<typeof waterName>>();
export async function lakeName(
  f: Selection,
  zoom: number,
  signal: AbortSignal,
) {
  const id = f.lakeId!;
  if (lakeNames.has(id)) return lakeNames.get(id);
  for (const z of [9, 6, 4]) {
    if (z >= zoom) continue;
    signal.throwIfAborted();
    const n = 2 ** z;
    const tile = await atlasTile(
      z,
      Math.floor(((f.x + 180) * n) / 360),
      Math.floor(
        (n * (1 - Math.asinh(Math.tan((f.y * Math.PI) / 180)) / Math.PI)) / 2,
      ),
      signal,
    );
    const layer = tile.layers.water_name;
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const label = layer.feature(i);
      if (label.id !== id || label.properties.class !== "lake") continue;
      const info = waterName(label.properties);
      if (!info.name) continue;
      if (lakeNames.size >= 40)
        lakeNames.delete(lakeNames.keys().next().value!);
      lakeNames.set(id, info);
      return info;
    }
  }
}
const extended = (f: Selection) => f.kind === "lake" || f.kind === "river";
function waterTitle(name: string) {
  return normal(
    name
      .split(",")[0]
      .replace(/\s*\([^()]+\)$/, "")
      .replace(/^(river|lake)\s+|\s+(river|lake)$/gi, ""),
  );
}
const coordinateOK = (p: Page, f: Selection) => {
  const c = p.coordinates?.[0];
  return (
    c &&
    km(c.lon, c.lat, f.x, f.y) <
      (f.kind === "city"
        ? 10
        : f.kind === "peak" || f.kind === "volcano"
          ? 2
          : 3)
  );
};
async function resolve(
  f: Selection,
  country: string,
  code: string,
  signal: AbortSignal,
) {
  const url = f.wiki?.match(
    /^https?:\/\/([a-z-]{2,15})\.wikipedia\.org\/wiki\/([^?#]+)/,
  );
  if (url)
    return { lang: url[1], title: decodeURIComponent(url[2]), id: f.qid };
  const tag = f.wiki?.match(/^([a-z-]{2,15}):(.+)$/);
  if (tag) return { lang: tag[1], title: tag[2], id: f.qid };
  if (f.qid && /^Q\d+$/.test(f.qid)) {
    const params = {
      action: "wbgetentities",
      ids: f.qid,
      props: "sitelinks/urls",
    };
    const first = await request(
      wd,
      { ...params, sitefilter: "enwiki" },
      signal,
    );
    const en = first.entities?.[f.qid]?.sitelinks?.enwiki;
    if (en) return { lang: "en", title: en.title, id: f.qid };
    const data = await request(wd, params, signal);
    const alt = Object.values(data.entities?.[f.qid]?.sitelinks ?? {}).find(
      (s: any) => /^https:\/\/[a-z-]+\.wikipedia\.org\//.test(s.url),
    ) as { title: string; url: string } | undefined;
    if (alt)
      return {
        lang: new URL(alt.url).hostname.split(".")[0],
        title: alt.title,
        id: f.qid,
      };
    return;
  }
  if ((!country || !code) && !f.relation) return;
  const water = extended(f) || f.kind === "fall";
  const names = f.aliases ?? [f.name];
  const terms = [
    ...new Set(
      names.map((n) => n.replace(/["\\]/g, "").trim()).filter(Boolean),
    ),
  ].slice(0, 3);
  if (!terms.length) return;
  const query = [f.name, country].map((t) => t.replace(/["\\]/g, ""));
  const data = await request(
    api("en"),
    {
      action: "query",
      formatversion: "2",
      generator: "search",
      gsrlimit: "5",
      gsrsearch: water
        ? terms.map((n) => 'intitle:"' + n + '"').join(" OR ")
        : `intitle:"${query[0]}" "${query[1]}"`,
      prop: "coordinates|pageprops",
      ppprop: "wikibase_item|disambiguation",
    },
    signal,
  );
  const pages: Page[] = data.query?.pages ?? [];
  const candidates = pages.filter(
    (p) =>
      p.pageprops?.disambiguation === undefined &&
      /^Q\d+$/.test(p.pageprops?.wikibase_item ?? "") &&
      (extended(f) || coordinateOK(p, f)) &&
      (water
        ? names.some((n) => waterTitle(n) === waterTitle(p.title))
        : normal(p.title.split(",")[0]) === normal(f.name)),
  );
  if (!candidates.length) return;
  const ids = candidates
    .map((p) => "wd:" + p.pageprops!.wikibase_item)
    .join(" ");
  const types =
    f.kind === "lake"
      ? ["Q23397", "Q131681"]
      : f.kind === "river"
        ? ["Q4022"]
        : f.kind === "fall"
          ? ["Q34038"]
          : f.kind === "peak" || f.kind === "volcano"
            ? ["Q8502", "Q8072", "Q54050", "Q169358", "Q207326"]
            : [
                "Q515",
                "Q3957",
                "Q532",
                "Q5084",
                "Q486972",
                "Q1549591",
                "Q51929311",
                "Q7930989",
                "Q12813115",
                "Q1093829",
              ];
  const check = await request(
    "https://query.wikidata.org/sparql",
    {
      query: `SELECT DISTINCT ?item ?iso ${extended(f) ? "?relation ?length" : ""} WHERE { VALUES ?item { ${ids} } VALUES ?type { ${types.map((t) => "wd:" + t).join(" ")} } ?item wdt:P31${water ? "/wdt:P279*" : ""} ?type; wdt:P17/wdt:${code.length === 3 ? "P298" : "P297"} ?iso .
       ${extended(f) ? "OPTIONAL { ?item wdt:P402 ?relation } OPTIONAL { ?item p:P2043/psn:P2043 ?v . ?v wikibase:quantityAmount ?length ; wikibase:quantityUnit wd:Q11573 }" : ""} }`,
    },
    signal,
  );
  const verified = candidates.filter((p) =>
    check.results.bindings.some(
      (r: {
        item: { value: string };
        iso: { value: string };
        relation?: { value: string };
        length?: { value: string };
      }) => {
        if (!r.item.value.endsWith("/" + p.pageprops!.wikibase_item))
          return false;
        if (f.relation && r.relation) return r.relation.value === f.relation;
        if (!code || r.iso.value !== code) return false;
        if (!extended(f)) return true;
        // A river's article coordinate can be at its mouth. Bound the distance by its recorded length.
        const c = p.coordinates?.[0];
        return (
          c &&
          km(c.lon, c.lat, f.x, f.y) <= 5 + Number(r.length?.value ?? 0) / 1000
        );
      },
    ),
  );
  if (verified.length !== 1) return;
  return {
    lang: "en",
    title: verified[0].title,
    id: verified[0].pageprops!.wikibase_item,
  };
}
async function photo(p: Page, signal: AbortSignal): Promise<Photo | undefined> {
  const src = p.thumbnail?.source;
  if (
    !p.pageimage ||
    (!src?.startsWith("https://upload.wikimedia.org/wikipedia/commons/") &&
      !src?.startsWith("https://thumb.wikimedia.org/wikipedia/commons/"))
  )
    return;
  const data = await request(
    "https://commons.wikimedia.org/w/api.php",
    {
      action: "query",
      formatversion: "2",
      titles: "File:" + p.pageimage,
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiextmetadatafilter: "Artist|LicenseShortName|Restrictions|Copyrighted",
    },
    signal,
  );
  const info = data.query?.pages?.[0]?.imageinfo?.[0],
    m = info?.extmetadata;
  const license = m?.LicenseShortName?.value;
  if (
    !/^(CC BY(-SA)? [1-4]\.0|Public domain|CC0)$/i.test(license) ||
    m?.Restrictions?.value ||
    !info.descriptionurl?.startsWith("https://commons.wikimedia.org/")
  )
    return;
  const artist = new DOMParser()
    .parseFromString(m.Artist?.value ?? "", "text/html")
    .body.textContent.trim();
  if (!artist && !/^(Public domain|CC0)$/i.test(license)) return;
  return {
    src,
    file: info.descriptionurl,
    credit: [artist, license].filter(Boolean).join(" · "),
  };
}
export async function preview(
  f: Selection,
  country: string,
  code: string,
  signal: AbortSignal,
) {
  const key =
    extended(f) && f.waterId != null
      ? [f.id, f.name].join("/")
      : [f.id, f.x, f.y, f.name].join("/");
  const cached = cache.get(key);
  if (cached) return cached;
  const link = await resolve(f, country, code, signal);
  if (!link) return;
  const data = await request(
    api(link.lang),
    {
      action: "query",
      formatversion: "2",
      redirects: "1",
      titles: link.title,
      prop: "extracts|pageimages|info|pageprops|coordinates",
      exintro: "1",
      exsentences: "2",
      explaintext: "1",
      piprop: "thumbnail|name",
      pithumbsize: "400",
      inprop: "url",
      pilicense: "free",
    },
    signal,
  );
  const p: Page = data.query?.pages?.[0];
  if (
    !p ||
    p.missing ||
    p.pageprops?.disambiguation !== undefined ||
    (link.id && p.pageprops?.wikibase_item !== link.id) ||
    (!extended(f) && p.coordinates?.length && !coordinateOK(p, f)) ||
    !p.canonicalurl?.startsWith("https://" + link.lang + ".wikipedia.org/") ||
    !p.extract
  )
    return;
  const result = {
    title: p.title,
    url: p.canonicalurl,
    intro: p.extract,
    photo: await photo(p, signal).catch(() => undefined),
  };
  signal.throwIfAborted();
  cache.set(key, result);
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  return result;
}
