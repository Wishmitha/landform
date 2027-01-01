import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const bytes = readFileSync(
  new URL("../../public/bathymetry/v1/manifest.json", import.meta.url),
);
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  "71937780cc84189ecc2fee14de796101498312c971c61647c3a72b109893cbe4",
);
const { size, grids } = JSON.parse(bytes);
const inventory = {
  size,
  grids: grids.map(({ key, w, h, levels }) => ({ key, w, h, levels })),
};
console.log(readFileSync(new URL("./worker.mjs", import.meta.url), "utf8"));
console.log("export default createWorker(" + JSON.stringify(inventory) + ");");
