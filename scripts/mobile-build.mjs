import { build, loadEnv } from "vite";
import { cp, readdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";

const mode = "mobile";
const outDir = "dist-mobile";
const endpoint = new URL(
  loadEnv(mode, process.cwd()).VITE_BATHYMETRY_URL ||
    "https://landform-bathymetry.wishmithas-projects.workers.dev/v1",
);
if (
  endpoint.protocol !== "https:" ||
  endpoint.username ||
  endpoint.password ||
  endpoint.search ||
  endpoint.hash ||
  !/\/v1\/?$/.test(endpoint.pathname)
)
  throw Error(
    "Use a public HTTPS bathymetry v1 URL without credentials or query parameters",
  );

await build({
  mode,
  publicDir: false,
  build: { outDir, emptyOutDir: true },
  define: {
    "import.meta.env.VITE_BATHYMETRY_URL": JSON.stringify(endpoint.href),
  },
  plugins: [
    {
      name: "mobile-entry",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          html
            .replace("/main.tsx", "/mobile.ts")
            .replace("initial-scale=1", "initial-scale=1,viewport-fit=cover"),
      },
    },
  ],
});

// Never walk the multi-GB public/bathymetry tree. Only copy runtime data.
for (const name of ["admin", "features", "serif", "depth-sources.html"])
  await cp(join("public", name), join(outDir, name), {
    recursive: true,
    filter: (file) => !file.split("/").at(-1).startsWith("."),
  });
let bytes = 0;
for (const file of await readdir(outDir, {
  recursive: true,
  withFileTypes: true,
})) {
  if (file.isSymbolicLink()) throw Error("Unexpected symlink " + file.name);
  if (file.isFile()) {
    const path = join(file.parentPath, file.name);
    bytes += (await stat(path)).size;
    if (file.name.endsWith(".gz")) await rename(path, path + ".bin");
  }
}
console.log("Mobile assets", (bytes / 2 ** 20).toFixed(1), "MiB");
if (bytes > 150 * 2 ** 20) throw Error("Review mobile asset size before sync");
