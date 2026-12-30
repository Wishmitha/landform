import policy from "../config/administrative-regions.json" with { type: "json" };
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const j = await (await fetch("https://tiles.openfreemap.org/planet")).json();
console.log(
  j.tiles,
  j.vector_layers.find((l) => l.id === "boundary"),
);
for (const { iso, prepare } of policy.countries ?? []) {
  if (!prepare) continue;
  for (let a = 0; a <= 5; a++) {
    let r = await fetch(
      "https://www.geoboundaries.org/api/current/gbOpen/" +
        iso +
        "/ADM" +
        a +
        "/",
    );
    let d = await r.json().catch(() => null);
    console.log(
      iso,
      a,
      r.status,
      d?.boundaryCanonical,
      d?.admUnitCount,
      d?.boundaryLicense,
      d?.simplifiedGeometryGeoJSON?.slice(-55),
    );
  }
}
for (const [lon, lat] of [
  [80.37, 6.12],
  [-2, 52],
  [-3.4, 56],
  [-77.2, 39],
]) {
  for (const z of [3, 5, 6, 7, 8, 9, 10, 12, 14]) {
    const n = 2 ** z,
      x = Math.floor(((lon + 180) / 360) * n),
      y = Math.floor(
        (n * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2,
      );
    let r = await fetch(
      j.tiles[0].replace("{z}", z).replace("{x}", x).replace("{y}", y),
    );
    if (!r.ok) continue;
    let t = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer())))
      .layers;
    let props = (l) =>
      Array.from({ length: l?.length || 0 }, (_, i) => l.feature(i).properties);
    let b = props(t.boundary);
    console.log(
      lon,
      z,
      [...new Set(b.map((p) => p.admin_level))].join(),
      props(t.place)
        .filter((p) =>
          ["state", "county", "province", "region"].includes(p.class),
        )
        .map((p) => p.name)
        .slice(0, 3),
      z === 8 ? b.slice(0, 1) : "",
    );
  }
}
