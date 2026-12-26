import { topology } from "topojson-server";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
// Quantize once per shard so shared vertices and reversed arcs retain both owners.
for await (const line of createInterface({ input: process.stdin })) {
  const [key, geometries] = JSON.parse(line);
  const t = topology(
    {
      units: {
        type: "FeatureCollection",
        features: geometries.map(({ id, properties, ...geometry }) => ({
          type: "Feature",
          id,
          properties,
          geometry,
        })),
      },
    },
    1e6,
  );
  writeFileSync(
    "public/admin/world/" + key + ".json.gz",
    gzipSync(JSON.stringify(t), { level: 6 }),
  );
}
