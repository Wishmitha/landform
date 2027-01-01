// Run after publishing, before pointing the dev preview at this origin.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const base = new URL(process.argv[2]);
assert.equal(base.protocol, "https:");
assert.equal(base.pathname, "/v1");
const Origin = "https://landform-git-dev-wishmithas-projects.vercel.app";
const url = (key) => base.href + "/" + key;
const preflight = await fetch(url("manifest.json"), {
  method: "OPTIONS",
  headers: {
    Origin,
    "Access-Control-Request-Method": "GET",
    "Access-Control-Request-Headers": "Range",
  },
});
assert(preflight.ok);
assert.equal(preflight.headers.get("access-control-allow-origin"), Origin);
assert.equal((await fetch(url("missing.gz"))).status, 404);
async function verify(key) {
  const response = await fetch(url(key), {
    headers: { Origin, "Accept-Encoding": "identity" },
    redirect: "error",
  });
  assert.equal(response.status, 200, key);
  const get = (name) => response.headers.get(name);
  assert.equal(get("access-control-allow-origin"), Origin, key);
  assert.match(get("cache-control") ?? "", /immutable/i, key);
  const json = key.endsWith(".json");
  assert.match(
    get("content-type") ?? "",
    json ? /^application\/json/ : /^application\/(gzip|octet-stream)/,
    key,
  );
  if (!json) assert.equal(get("content-encoding"), null, key);
  const data = Buffer.from(await response.arrayBuffer());
  assert(data.equals(readFileSync("public/bathymetry/v1/" + key)), key);
  if (!json) gunzipSync(data);
  console.log("Verified", key, data.length);
  return json ? JSON.parse(data) : undefined;
}
const manifest = await verify("manifest.json");
assert.equal((await verify("features.json")).length, 62);
for (const grid of manifest.grids) {
  const levels = grid.key === "ocean" ? [0, grid.levels.length - 1] : [0];
  for (const level of levels) {
    const bits = Buffer.from(grid.levels[level], "base64");
    const cols = Math.ceil((grid.w >> level) / manifest.size);
    const bit = bits.findIndex((b) => b !== 0);
    assert(bit >= 0);
    const i = bit * 8 + Math.clz32(bits[bit]) - 24;
    await verify(
      grid.key +
        "/" +
        2 ** level +
        "/" +
        (i % cols) +
        "-" +
        Math.floor(i / cols) +
        ".gz",
    );
  }
}

// Production Worker also restricts methods, paths and browser origins.
if (base.hostname.endsWith(".workers.dev")) {
  const production = "https://landform-nu.vercel.app";
  const headers = { Origin: production };
  const manifestURL = url("manifest.json");
  const head = await fetch(manifestURL, { method: "HEAD", headers });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("access-control-allow-origin"), production);
  const etag = head.headers.get("etag");
  assert(etag);
  assert.equal(
    (
      await fetch(manifestURL, {
        headers: { ...headers, "If-None-Match": etag },
      })
    ).status,
    304,
  );
  assert.equal(
    (
      await fetch(manifestURL, {
        headers: { Origin: "https://example.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(manifestURL, { method: "POST" })).status, 405);
  for (const path of ["", "ocean/1/999-999.gz", "not-approved.json"])
    assert.equal((await fetch(url(path))).status, 404);
  console.log(
    "Verified production origin, conditional reads and access restrictions",
  );
}
