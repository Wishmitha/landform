// Deterministic profile cases independent of external tiles (Node 24).
import assert from "node:assert/strict";
import { inlandSurfaces, plottedSamples } from "../profileWater.ts";

const land = (elevation) => ({ water: false, elevation });
const inland = (surface, kind = "lake", id = 1) => ({
  water: true,
  body: { class: kind, id },
  surface,
});
const river = (surface) => inland(surface, "river");
const sea = (elevation) => ({
  water: true,
  body: { class: "ocean" },
  surface: 0,
  elevation,
});
function section(points, spacing = 100) {
  const samples = points.map((s, i) => ({ ...s, distance: i * spacing }));
  inlandSurfaces(samples);
  const original = structuredClone(samples);
  const plotted = plottedSamples(samples);
  assert.deepEqual(samples, original);
  return plotted.map((s) => s.elevation);
}
for (const kind of ["lake", "reservoir", "river", "inland sea"]) {
  for (const [h, bed] of [
    [100, 75],
    [1000, 975],
    [0, -5],
    [-100, -125],
    [-28, -35],
    [40, 30],
    [2, -3],
  ]) {
    assert.deepEqual(section([inland(h, kind)]), [bed]);
  }
}
for (const count of [50, 100, 200, 500, 1000, 2000, 5000]) {
  const lake = Array.from({ length: count }, () => inland());
  assert(
    section([land(120), ...lake, land(110)], 1000 / count)
      .slice(1, -1)
      .every((h) => h === 85),
  );
}
assert.deepEqual(section([river(), river(), land(120)]), [95, 95, 120]);
assert.deepEqual(section([land(120), inland(), inland()]), [120, 95, 95]);
assert.deepEqual(
  section([land(130), river(), river(), land(100)]),
  [130, 95, 85, 100],
);
assert.deepEqual(section([river(120), river(), river(100)]), [95, 85, 75]);
assert.deepEqual(section([inland(), inland(100, "lake", 2)]), [undefined, 75]);
const measured = { ...inland(100), depth: { depth: 60 }, elevation: 40 };
assert.deepEqual(section([inland(), measured, inland()]), [75, 40, 75]);
assert.deepEqual(
  section([land(12), sea(), sea(), sea(-50)]),
  [12, -10, -30, -50],
);
assert.deepEqual(section([sea(-30), sea(), land(4)]), [-30, -10, 4]);
assert.deepEqual(section([sea(-10), sea(), sea(-30)]), [-10, -20, -30]);
assert.deepEqual(section([sea(-10), sea(), sea(-30)], 3000), [
  -10,
  undefined,
  -30,
]);
for (const blocker of [{}, inland(30)]) {
  assert.equal(section([sea(-20), sea(), blocker, sea(-30)])[1], undefined);
}
assert.deepEqual(section([sea(), land(10), sea()]), [undefined, 10, undefined]);
assert.deepEqual(section([land(-20), sea(), land(-10)]), [-20, undefined, -10]);
console.log("Water gap cases passed");
