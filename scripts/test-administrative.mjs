import assert from "node:assert/strict";
import data from "../config/administrative-regions.json" with { type: "json" };
import { compilePolicy, policy } from "../administrative.ts";

const example = {
  iso: "XAA",
  country: "Example",
  units: ["Region", "District"],
  osm: [4, 7],
  zoom: [6, 9],
};
const withExample = (...countries) => compilePolicy({ ...data, countries });
const custom = withExample(example, { iso: "XAB", country: "Partial" });
assert.equal(custom.regions.XAA.units[1], "District");
assert.deepEqual(custom.candidates("XAA", 7).ranks, [2]);
assert.equal(custom.regionalZoom("XAA", 1), 6);
for (const iso of ["XAB", "XAC"]) {
  assert.deepEqual(custom.candidates(iso, 7).ranks, [3]);
  assert.equal(custom.regionalZoom(iso, 1), 5);
}
assert.deepEqual(policy.candidates("LKA", 5).ranks, [2]);
assert.deepEqual(policy.candidates("IND", 5).ranks, [2, 1]);
assert.throws(() => withExample(example, example), /duplicate ISO/);
for (const invalid of [
  { osm: [4, 12] },
  { osm: [6, 4] },
  { zoom: [7, 5] },
  { zoom: [5, 25] },
  { units: ["Region"] },
]) {
  assert.throws(() => withExample({ ...example, ...invalid }), /XAA/);
}

const defaults = [[1], [1], [2, 1], [2], [3], [3, 4], [4], [4, 5], [5]];
for (const iso of ["GBR", "USA", "LKA", "IND", "FRA"]) {
  const overrides = { GBR: [4, 6], USA: [4, 6], LKA: [4, 5] }[iso] ?? [];
  defaults.forEach((fallback, i) => {
    const osm = i + 3;
    const adm = overrides.indexOf(osm) + 1;
    assert.deepEqual(policy.candidates(iso, osm).ranks, adm ? [adm] : fallback);
  });
}
assert.deepEqual(
  policy.replacements.find((r) => r.iso === "LKA")?.levels,
  [3, 4],
);
assert.equal(policy.aliases.get("Galle4Gravets"), "Galle Four Gravets");
assert.equal(policy.regions.USA.nationalSideName, "United States");
