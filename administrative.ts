import data from "./config/administrative-regions.json" with { type: "json" };

interface Region {
  iso: string;
  country?: string;
  units?: string[];
  zoom?: number[];
  osm?: number[];
  aliases?: Record<string, string>;
  nationalSideName?: string;
  prepare?: { steps: number[]; simplify?: number };
  replacement?: { levels: number[]; ring: number[][] };
}
interface Policy {
  tiers: { levels: number[]; start: number; rank: number }[];
  priorities: Record<number, number[]>;
  sideZoom: number[];
  areaZoom: number[];
  lineLead: number;
  countries?: Region[];
}

function check(ok: boolean, field: string) {
  if (!ok) throw Error("Invalid config/administrative-regions.json: " + field);
}
const zoom = (v: number) => Number.isFinite(v) && v >= 0 && v <= 24;
const ordered = (a: number[]) =>
  Array.isArray(a) && a.every((v, i) => !i || v >= a[i - 1]);
const levels = (a: number[], min: number, max: number) =>
  Array.isArray(a) &&
  a.length > 0 &&
  new Set(a).size === a.length &&
  a.every((v) => Number.isInteger(v) && v >= min && v <= max);

export function compilePolicy(config: Policy) {
  const { tiers, priorities, sideZoom, areaZoom, lineLead } = config;
  check(
    ordered(sideZoom) && sideZoom.length === 6 && sideZoom.every(zoom),
    "sideZoom (ADM0–5)",
  );
  check(
    ordered(areaZoom) && areaZoom.length === 4 && areaZoom.every(zoom),
    "areaZoom (ADM1–4)",
  );
  check(zoom(lineLead) && lineLead <= areaZoom[2], "lineLead");
  check(
    ordered(tiers.map((t) => t.start)) &&
      levels(
        tiers.flatMap((t) => t.levels),
        2,
        11,
      ) &&
      tiers.every(
        (t, i) =>
          zoom(t.start) &&
          t.start < 14 &&
          t.rank === Math.min(i, 3) &&
          (i ? levels(t.levels, 3, 11) : levels(t.levels, 2, 2)),
      ),
    "OSM tiers, ranks or zooms",
  );
  for (const [osm, adm] of Object.entries(priorities))
    check(
      levels([+osm], 3, 11) && levels(adm, 1, 5),
      "priorities for OSM " + osm,
    );

  const regions: Record<string, Region> = Object.create(null);
  const aliases = new Map<string, string>();
  const replacements = [];
  check(
    config.countries === undefined || Array.isArray(config.countries),
    "countries must be an array",
  );
  for (const entry of config.countries ?? []) {
    check(!!entry && typeof entry === "object", "invalid country entry");
    const { iso, country, units = [], osm = [], prepare, replacement } = entry;
    check(
      typeof iso === "string" && /^[A-Z]{3}$/.test(iso) && !regions[iso],
      "invalid or duplicate ISO code " + iso,
    );
    check(
      country === undefined ||
        (typeof country === "string" && !!country.trim()),
      iso + " country",
    );
    check(
      Array.isArray(units) &&
        units.length <= 5 &&
        units.every((n) => typeof n === "string" && !!n.trim()),
      iso + " units",
    );
    check(
      ordered(osm) && (!osm.length || levels(osm, 3, 11)) && osm.length <= 5,
      iso + " OSM hierarchy",
    );
    check(
      entry.nationalSideName === undefined ||
        (typeof entry.nationalSideName === "string" &&
          !!entry.nationalSideName.trim()),
      iso + " nationalSideName",
    );
    const starts = entry.zoom ?? [];
    const effective = areaZoom.map((z, i) => starts[i] ?? z);
    check(
      ordered(starts) &&
        starts.length <= areaZoom.length &&
        starts.every(zoom) &&
        ordered(effective),
      iso + " zoom hierarchy",
    );
    if (units.length)
      check(
        osm.length <= units.length && starts.length <= units.length,
        iso + " mappings exceed named hierarchy",
      );
    if (prepare)
      check(
        Array.isArray(prepare.steps) &&
          prepare.steps.length === units.length &&
          units.length <= 4 &&
          prepare.steps.every((v) => Number.isFinite(v) && v >= 0) &&
          Number.isFinite(prepare.simplify ?? 0) &&
          (prepare.simplify ?? 0) >= 0,
        iso + " preparation",
      );
    if (replacement) {
      const { ring, levels: local } = replacement;
      check(
        osm.length === 2 &&
          levels(local, 3, 4) &&
          local.every(
            (v, i) =>
              v === i + 3 &&
              v <= units.length &&
              effective[v - 1] >= lineLead &&
              effective[v - 1] - lineLead < 14,
          ),
        iso + " replacement levels",
      );
      check(
        Array.isArray(ring) &&
          ring.length >= 4 &&
          ring.every(
            (p) =>
              Array.isArray(p) &&
              p.length === 2 &&
              Math.abs(p[0]) <= 180 &&
              Math.abs(p[1]) <= 90 &&
              p.every(Number.isFinite),
          ) &&
          ring[0].join() === ring.at(-1)!.join(),
        iso + " replacement ring",
      );
      replacements.push({ iso, osm, ring, levels: local });
    }
    for (const [from, to] of Object.entries(entry.aliases ?? {})) {
      check(
        !aliases.has(from) && typeof to === "string" && !!to.trim(),
        iso + " alias " + from,
      );
      aliases.set(from, to);
    }
    regions[iso] = entry;
  }
  function regionalZoom(iso: string, level: number) {
    return regions[iso]?.zoom?.[level - 1] ?? areaZoom[level - 1];
  }
  function candidates(iso: string, osm: number) {
    const primary = (regions[iso]?.osm?.indexOf(osm) ?? -1) + 1;
    return { primary, ranks: primary ? [primary] : (priorities[osm] ?? []) };
  }
  return {
    regions,
    aliases,
    replacements,
    regionalZoom,
    candidates,
    tiers,
    priorities,
    sideZoom,
    areaZoom,
    lineLead,
  };
}

export const policy = compilePolicy(data);
