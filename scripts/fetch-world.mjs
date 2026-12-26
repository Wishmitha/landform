import fs from "node:fs";
const dir = ".boundary-cache/";
fs.mkdirSync(dir, { recursive: true });
async function download(url, path) {
  if (fs.existsSync(dir + path)) return;
  if (!url.startsWith("https://www.geoboundaries.org/")) throw Error(url);
  const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw Error(r.status + " " + url);
  const data = await r.text();
  JSON.parse(data);
  fs.writeFileSync(dir + path, data);
}
await download(
  "https://www.geoboundaries.org/api/current/gbOpen/ALL/ALL/",
  "all.json",
);
const rows = JSON.parse(fs.readFileSync(dir + "all.json"))
  .filter(
    (d) =>
      d.boundaryType !== "ADM0" &&
      +d.admUnitCount <= 20000 &&
      !d.boundaryLicense.startsWith("Other"),
  )
  .sort((a, b) => a.boundaryType.localeCompare(b.boundaryType));
async function worker() {
  while (rows.length) {
    const d = rows.shift();
    try {
      await download(
        d.simplifiedGeometryGeoJSON,
        d.boundaryISO + d.boundaryType.at(-1) + ".geojson",
      );
    } catch (e) {
      console.warn(d.boundaryID, e.message);
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
