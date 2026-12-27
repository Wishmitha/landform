import { featureNames, type Selection } from "./features";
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
  pageid?: number;
  description?: string;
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
      signal: AbortSignal.any([signal, AbortSignal.timeout(9500)]),
      headers: {
        "Api-User-Agent":
          "Landform/1.0 (https://github.com/Wishmitha/landform)",
      },
    },
  );
  if (response.status === 429)
    next =
      Date.now() + 1000 * (Number(response.headers.get("Retry-After")) || 60);
  if (!response.ok) throw Error("Wikimedia HTTP " + response.status);
  const data = await response.json();
  if (data.error) throw Error("Wikimedia " + data.error.code);
  return data;
}
// Large lakes can span tiles that do not contain their label. Only join identical IDs.
const lakeNames = new Map<number, ReturnType<typeof featureNames>>();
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
      const info = featureNames(label.properties);
      if (!info.name) continue;
      if (lakeNames.size >= 40)
        lakeNames.delete(lakeNames.keys().next().value!);
      lakeNames.set(id, info);
      return info;
    }
  }
}
const extended = (f: Selection) => f.kind === "lake" || f.kind === "river";
function trace(...args: unknown[]) {
  if (import.meta.env.DEV) console.debug("[Landform Wikipedia]", ...args);
}
type Facts = {
  types: string[];
  countries: string[];
  aliases: string[];
  relations: string[];
  length: number;
  point?: { lon: number; lat: number };
};
const kinds = {
  peak: ["Q8502", "Q8072", "Q54050", "Q169358", "Q207326"],
  lake: ["Q23397", "Q131681"],
  river: ["Q4022"],
  fall: ["Q34038"],
  place: [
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
    "Q200250",
    "Q15284",
  ],
};
function category(f: Selection) {
  switch (f.kind) {
    case "peak":
    case "volcano":
      return "peak";
    case "lake":
    case "river":
    case "fall":
      return f.kind;
    default:
      return "place";
  }
}
const descriptions = {
  peak: /\b(mountain|summit|peak|volcano|stratovolcano|hill)\b/i,
  lake: /\b(lake|reservoir|loch)\b/i,
  river: /\b(river|stream|tributary|watercourse)\b/i,
  fall: /\b(waterfalls?|cascade)\b/i,
  place:
    /\b(city|town|village|settlement|hamlet|capital|municipality|suburb|commune)\b/i,
};
function base(s: string) {
  return normal(
    s
      .split(",")[0]
      .replace(/\s*\([^()]+\)$/, "")
      .replace(
        /^(?:mount|mt\.?|lake|river|city of)\s+|\s+(?:river|lake|mountain|falls|waterfall)$/gi,
        "",
      ),
  );
}
function similar(a: string, b: string) {
  if (a === b && a) return 3;
  const x = base(a),
    y = base(b);
  if (x && x === y) return 2;
  // One spelling edit is only supporting evidence for a long, close, typed match.
  if (Math.min(x.length, y.length) < 7 || Math.abs(x.length - y.length) > 1)
    return 0;
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return x.slice(i + Number(x.length >= y.length)) ===
    y.slice(i + Number(y.length >= x.length))
    ? 1
    : 0;
}
function radius(f: Selection) {
  return f.kind === "city" || f.capital
    ? 25
    : f.kind === "town"
      ? 8
      : category(f) === "peak"
        ? 6
        : extended(f)
          ? 10
          : 4;
}
type Row = Record<string, { value: string }>;
// Only fetch identity evidence. Missing statements must not remove the entire candidate.
async function evidence(
  ids: string[],
  code: string,
  f: Selection,
  signal: AbortSignal,
) {
  const result = new Map<string, Facts>();
  if (!ids.length) return result;
  // Separate rows prevent aliases × types × coordinates from multiplying.
  const items = ids.map((id) => "wd:" + id).join(" ");
  const fields = [
    "wdt:P31 ?type",
    "wdt:P17/wdt:" + (code.length === 3 ? "P298" : "P297") + " ?iso",
    "wdt:P625 ?point",
    'skos:altLabel ?alias FILTER(LANG(?alias)="en")',
  ];
  if (extended(f))
    fields.push(
      "wdt:P402 ?relation",
      "p:P2043/psn:P2043 ?v . ?v wikibase:quantityAmount ?length ; wikibase:quantityUnit wd:Q11573",
    );
  const clauses = fields.map(
    (field) => `{ VALUES ?item { ${items} } ?item ${field} }`,
  );
  const data = await request(
    "https://query.wikidata.org/sparql",
    {
      query: `SELECT DISTINCT ?item ?type ?iso ?alias ?point ?relation ?length WHERE { ${clauses.join(" UNION ")} } LIMIT 500`,
    },
    signal,
  );
  for (const r of data.results.bindings as Row[]) {
    const id = r.item.value.split("/").pop()!;
    const fact: Facts = result.get(id) ?? {
      types: [],
      countries: [],
      aliases: [],
      relations: [],
      length: 0,
    };
    if (r.type) fact.types.push(r.type.value.split("/").pop()!);
    if (r.iso) fact.countries.push(r.iso.value);
    if (r.alias) fact.aliases.push(r.alias.value);
    if (r.relation) fact.relations.push(r.relation.value);
    if (r.length)
      fact.length = Math.max(fact.length, Number(r.length.value) / 1000);
    const pt = r.point?.value.match(/Point\(([-.\d]+) ([-.\d]+)\)/);
    if (pt) fact.point = { lon: +pt[1], lat: +pt[2] };
    result.set(id, fact);
  }
  return result;
}
function score(
  f: Selection,
  names: string[],
  code: string,
  regions: string[],
  p: Page,
  d: Facts | undefined,
  explicit: boolean,
  redirect: boolean,
) {
  const reject = (why: string) => {
    trace("rejected", p.title, why);
    return 0;
  };
  const kind = category(f),
    desc = p.description ?? "";
  const typed =
    d?.types.some((t) => kinds[kind].includes(t)) ||
    descriptions[kind].test(desc);
  if (
    (!typed && d?.types.some((t) => Object.values(kinds).flat().includes(t))) ||
    (/^(?:airport|railway station|national park|film|album|district|province|state|county|mountain range|bridge|museum|university|island|stadium)\b/i.test(
      desc,
    ) &&
      !d?.types.some((t) => kinds[kind].includes(t)))
  )
    return reject("conflicting type");
  const relation = !!f.relation && d?.relations.includes(f.relation);
  if (f.relation && d?.relations.length && !relation)
    return reject("different lake relation");
  const country = !!code && d?.countries.includes(code);
  if (code && d?.countries.length && !country && !relation)
    return reject("country");
  const point = p.coordinates?.[0] ?? d?.point;
  const distance = point ? km(point.lon, point.lat, f.x, f.y) : undefined;
  const range = radius(f) + (d?.length ?? 0);
  if (
    distance != null &&
    !relation &&
    distance > range &&
    !(explicit && extended(f) && !d?.length && typed)
  )
    return reject("distance " + distance.toFixed(1));
  const matches = [p.title, ...new Set(d?.aliases)];
  const name = Math.max(
    ...names.map((a) => Math.max(...matches.map((b) => similar(a, b)))),
  );
  const region = regions.some(
    (r) => r.length > 3 && normal(desc + " " + p.title).includes(normal(r)),
  );
  const close = distance != null && distance <= Math.min(3, range / 2);
  if (relation) return 30;
  if (
    !name &&
    !redirect &&
    !(explicit && typed && (close || (country && distance == null)))
  )
    return reject("name");
  if (!explicit) {
    if (!typed && !(close && country && name >= 2 && !d?.types.length && !desc))
      return reject("insufficient type evidence");
    if (distance == null && !(redirect && country && region && typed))
      return reject("no verified location");
    if (name === 1 && !redirect && !(typed && close && country))
      return reject("weak spelling");
    if (!country && !close && !redirect && !region)
      return reject("weak location");
  }
  return (
    (explicit ? 12 : 0) +
    (redirect ? 5 : 0) +
    name +
    (typed ? 4 : 0) +
    (country ? 2 : 0) +
    (region ? 2 : 0) +
    (close ? 4 : distance != null ? 1 : 0)
  );
}
async function resolve(
  f: Selection,
  country: string,
  code: string,
  signal: AbortSignal,
  regions: string[],
) {
  const names = [
    ...new Set(
      [f.name, ...(f.aliases ?? []), ...(f.aliasText ?? "").split(";")].filter(
        (s) => s && s.length < 160 && !s.includes("|"),
      ),
    ),
  ].slice(0, 5);
  if (!names.length) return;
  const seen = new Set<string>();
  const aliases = new Map<string, string[]>();
  let ambiguous = false;
  const facts = new Map<string, Facts>();
  const titles = (values: string[]) => ({ titles: values.join("|") });
  async function tryPages(
    method: string,
    params: Record<string, string>,
    lang = "en",
    id?: string,
  ) {
    if (ambiguous) return;
    const explicit = method === "tag" || method === "qid";
    const data = await request(
      api(lang),
      {
        action: "query",
        formatversion: "2",
        redirects: "1",
        prop: "coordinates|pageprops|description|info|extracts|pageimages",
        ppprop: "wikibase_item|disambiguation",
        exintro: "1",
        exsentences: "2",
        explaintext: "1",
        exlimit: "10",
        piprop: "thumbnail|name",
        pithumbsize: "400",
        inprop: "url",
        pilicense: "free",
        ...params,
      },
      signal,
    );
    const pages: Page[] = data.query?.pages ?? [];
    trace(
      method,
      pages.map((p) => p.title),
    );
    const candidates = pages.filter((p) => {
      const key = lang + "/" + (p.pageid ?? p.title);
      const q = p.pageprops?.wikibase_item;
      if (
        p.missing ||
        p.pageprops?.disambiguation !== undefined ||
        (id && q && q !== id) ||
        !p.canonicalurl?.startsWith("https://" + lang + ".wikipedia.org/")
      ) {
        trace("rejected", p.title, "missing, ambiguous or mismatched identity");
        return false;
      }
      if (
        !explicit &&
        seen.has(key) &&
        !(method === "entity search" && q && aliases.has(q))
      )
        return false;
      if (!explicit) seen.add(key);
      return true;
    });
    const ids = [
      ...new Set(
        candidates
          .map((p) => p.pageprops?.wikibase_item)
          .filter((v): v is string => !!v && /^Q\d+$/.test(v) && !facts.has(v)),
      ),
    ];
    if (ids.length) {
      const batch = await evidence(ids, code, f, signal);
      for (const [key, value] of batch) {
        value.aliases.push(...(aliases.get(key) ?? []));
        facts.set(key, value);
      }
    }
    const ranked = candidates
      .map((p) => {
        const redirect =
          (explicit || method === "titles") &&
          data.query?.redirects?.some(
            (r: { to: string; from: string }) =>
              r.to === p.title &&
              (explicit || names.some((n) => similar(n, r.from) >= 2)),
          );
        return {
          p,
          score: score(
            f,
            names,
            code,
            regions,
            p,
            facts.get(p.pageprops?.wikibase_item ?? ""),
            explicit,
            !!redirect,
          ),
        };
      })
      .filter((r) => r.score)
      .sort((a, b) => b.score - a.score);
    if (!ranked.length) return;
    if (ranked[1] && ranked[0].score - ranked[1].score < 3) {
      trace(
        "ambiguous",
        ranked.map((r) => r.p.title),
      );
      ambiguous = true;
      return;
    }
    const { p, score: confidence } = ranked[0];
    if (!p.extract && p.pageid) {
      const extra = await request(
        api(lang),
        {
          action: "query",
          formatversion: "2",
          pageids: String(p.pageid),
          prop: "extracts",
          exintro: "1",
          explaintext: "1",
          exsentences: "2",
        },
        signal,
      );
      p.extract = extra.query?.pages?.[0]?.extract;
    }
    if (!p.extract) {
      trace("empty extract", p.title);
      return;
    }
    trace("selected", method, p.title, confidence);
    return p;
  }
  async function entities(ids: string[], explicit = false) {
    if (!ids.length) return;
    const data = await request(
      wd,
      {
        action: "wbgetentities",
        ids: ids.join("|"),
        redirects: "yes",
        props: "sitelinks/urls",
        ...(!explicit ? { sitefilter: "enwiki" } : {}),
      },
      signal,
    );
    type Link = { title: string; url: string };
    const english: string[] = [];
    for (const e of Object.values(data.entities ?? {}) as {
      id: string;
      sitelinks?: Record<string, Link>;
    }[]) {
      const links = e.sitelinks ?? {};
      if (explicit) {
        const link =
          links.enwiki ??
          Object.values(links).find((s) =>
            /^https:\/\/[a-z-]+\.wikipedia\.org\//.test(s.url),
          );
        if (link)
          return tryPages(
            "qid",
            titles([link.title]),
            links.enwiki ? "en" : new URL(link.url).hostname.split(".")[0],
            e.id,
          );
      } else if (links.enwiki) english.push(links.enwiki.title);
    }
    if (english.length) return tryPages("entity search", titles(english));
  }
  const tag = f.wiki?.match(
    /^(?:https?:\/\/([a-z-]{2,15})\.wikipedia\.org\/wiki\/|([a-z-]{2,15}):)([^?#|]+)/,
  );
  if (tag) {
    let title = tag[3];
    try {
      title = decodeURIComponent(title);
    } catch {
      trace("malformed tag");
    }
    const match = await tryPages("tag", titles([title]), tag[1] || tag[2]);
    if (match) return match;
  }
  if (f.qid && /^Q\d+$/.test(f.qid)) {
    const match = await entities([f.qid], true);
    if (match) return match;
  }
  const qualified = regions
    .filter((r) => r && !r.includes("|"))
    .map((r) => f.name + ", " + r);
  const direct = await tryPages(
    "titles",
    titles([...names, ...qualified].slice(0, 5)),
  );
  if (direct || ambiguous) return direct;
  const term = names
    .slice(0, 3)
    .map((n) => 'intitle:"' + n.replace(/["\\]/g, "") + '"')
    .join(" OR ");
  const search = await tryPages("search", {
    generator: "search",
    gsrlimit: "6",
    gsrsearch:
      term +
      (names.length === 1 && country && !extended(f)
        ? ' "' + country.replace(/"/g, "") + '"'
        : ""),
  });
  if (search || ambiguous) return search;
  const results = await request(
    wd,
    {
      action: "wbsearchentities",
      search: names[0],
      language: "en",
      limit: "5",
      type: "item",
    },
    signal,
  );
  for (const r of results.search ?? []) {
    if (r.match?.text && r.match.type === "alias") {
      aliases.set(r.id, [r.match.text]);
      facts.get(r.id)?.aliases.push(r.match.text);
    }
  }
  const found = await entities(
    (results.search ?? [])
      .map((r: { id: string }) => r.id)
      .filter((id: string) => /^Q\d+$/.test(id)),
  );
  if (found || ambiguous) return found;
  return tryPages("geosearch", {
    generator: "geosearch",
    ggscoord: f.y + "|" + f.x,
    ggsradius: String(Math.min(10000, radius(f) * 1000)),
    ggslimit: "10",
  });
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
type Pending = {
  controller: AbortController;
  users: number;
  promise: Promise<Preview | undefined>;
};
const pending = new Map<string, Pending>();
export async function preview(
  f: Selection,
  country: string,
  code: string,
  signal: AbortSignal,
  regions: string[] = [],
) {
  signal.throwIfAborted();
  const key = JSON.stringify([
    f.kind,
    f.id,
    f.name,
    ...(extended(f) && f.waterId != null ? [] : [f.x, f.y]),
  ]);
  const cached = cache.get(key);
  if (cached) {
    trace("cached", cached.title);
    return cached;
  }
  let task = pending.get(key);
  if (!task) {
    const controller = new AbortController();
    const promise = resolve(f, country, code, controller.signal, regions)
      .then(async (p) => {
        if (!p) {
          trace("no match", f.name);
          return;
        }
        const result = {
          title: p.title,
          url: p.canonicalurl!,
          intro: p.extract!,
          photo: await photo(p, controller.signal).catch((e) => {
            trace("photo unavailable", e);
            return undefined;
          }),
        };
        controller.signal.throwIfAborted();
        cache.set(key, result);
        if (cache.size > 40) cache.delete(cache.keys().next().value!);
        trace("ready", result.title);
        return result;
      })
      .catch((e) => {
        trace("lookup failed", f.name, e);
        throw e;
      })
      .finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
    task = { controller, promise, users: 0 };
    pending.set(key, task);
  }
  const current = task;
  current.users++;
  return new Promise<Preview | undefined>((resolve, reject) => {
    const cancel = () => {
      current.users--;
      if (!current.users) {
        pending.delete(key);
        current.controller.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
    current.promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel));
  });
}
