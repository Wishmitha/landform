import type {
  ExpressionSpecification,
  Map as Atlas,
  MapGeoJSONFeature,
  Point,
} from "maplibre-gl";
import records from "./river-data.json";

type RecordRow = (typeof records)[number];
const byId = new Map(records.map((r) => [r.id, r]));
const byName = new Map<string, RecordRow | null>();
for (const river of records) {
  for (const name of river.names)
    byName.set(name, byName.has(name) ? null : river);
}
const label: ExpressionSpecification = [
  "coalesce",
  ["get", "name:en"],
  ["get", "name"],
];
function lengthText(r: RecordRow) {
  return r.km.toLocaleString("en") + " km";
}
// Natural Earth is generalized. Use the line only for identity, never for measuring length.
function nearCourse(r: RecordRow): ExpressionSpecification {
  return [
    "<=",
    ["distance", { type: "MultiLineString", coordinates: r.lines }],
    3500,
  ];
}
export const riverLabel: ExpressionSpecification = [
  "concat",
  label,
  [
    "case",
    ["has", "wikidata"],
    [
      "match",
      ["get", "wikidata"],
      ...records.flatMap((r) => [r.id, " (" + lengthText(r) + ")"]),
      "",
    ],
    [
      "match",
      label,
      ...records.flatMap((r) => {
        const names = r.names.filter((n) => byName.get(n) === r);
        return names.length
          ? [names, ["case", nearCourse(r), " (" + lengthText(r) + ")", ""]]
          : [];
      }),
      "",
    ],
  ],
] as unknown as ExpressionSpecification;

export function riverLength(m: Atlas, p: Point, hit: MapGeoJSONFeature) {
  const props = hit.properties;
  const row = props.wikidata
    ? byId.get(props.wikidata)
    : byName.get(props["name:en"] ?? props.name);
  if (!row) return;
  if (!props.wikidata) {
    const matches = m.queryRenderedFeatures(
      [
        [p.x - 3, p.y - 3],
        [p.x + 3, p.y + 3],
      ],
      { layers: [hit.layer.id], filter: nearCourse(row) },
    );
    if (hit.id == null || !matches.some((t) => t.id === hit.id)) return;
  }
  return lengthText(row);
}
