import type { Selection } from "./features";
import { km } from "./nearby";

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
  if (!country || !code) return;
  const query = [f.name, country].map((t) => t.replace(/["\\]/g, ""));
  const data = await request(
    api("en"),
    {
      action: "query",
      formatversion: "2",
      generator: "search",
      gsrlimit: "5",
      gsrsearch: `intitle:"${query[0]}" "${query[1]}"`,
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
      coordinateOK(p, f) &&
      normal(p.title.split(",")[0]) === normal(f.name),
  );
  if (!candidates.length) return;
  const ids = candidates
    .map((p) => "wd:" + p.pageprops!.wikibase_item)
    .join(" ");
  const types =
    f.kind === "peak" || f.kind === "volcano"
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
      query: `SELECT DISTINCT ?item ?iso WHERE { VALUES ?item { ${ids} } VALUES ?type { ${types.map((t) => "wd:" + t).join(" ")} } ?item wdt:P31 ?type; wdt:P17/wdt:${code.length === 3 ? "P298" : "P297"} ?iso }`,
    },
    signal,
  );
  const verified = candidates.filter((p) =>
    check.results.bindings.some(
      (r: { item: { value: string }; iso: { value: string } }) =>
        r.iso.value === code &&
        r.item.value.endsWith("/" + p.pageprops!.wikibase_item),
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
  const key = [f.id, f.x, f.y, f.name].join("/");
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
    (p.coordinates?.length && !coordinateOK(p, f)) ||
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
