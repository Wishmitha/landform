// Bundle with build-worker.mjs. Only keys in the reviewed v1 manifest are public.
const origins = new Set([
  "https://landform.earth",
  "https://landform-nu.vercel.app",
  "https://landform-wishmithas-projects.vercel.app",
  "https://landform-git-main-wishmithas-projects.vercel.app",
  "https://landform-git-dev-wishmithas-projects.vercel.app",
  "https://localhost", // Capacitor Android
  "capacitor://localhost", // Capacitor iOS
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

export function createWorker(manifest) {
  const grids = new Map(manifest.grids.map((g) => [g.key, g]));
  function approved(key) {
    if (key === "v1/manifest.json" || key === "v1/features.json") return true;
    const m =
      /^v1\/([a-z0-9]+)\/([1-9]\d{0,2})\/(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})\.gz$/.exec(
        key,
      );
    if (!m) return false;
    const grid = grids.get(m[1]),
      factor = Number(m[2]),
      x = Number(m[3]),
      y = Number(m[4]);
    const mask = grid?.levels[Math.log2(factor)];
    if (!mask) return false;
    const cols = Math.ceil(Math.floor(grid.w / factor) / manifest.size);
    if (x >= cols || y * manifest.size >= Math.floor(grid.h / factor))
      return false;
    const bit = y * cols + x;
    return Boolean(atob(mask).charCodeAt(bit >> 3) & (128 >> (bit % 8)));
  }
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url),
        key = url.pathname.slice(1);
      const origin = request.headers.get("Origin");
      const headers = new Headers({
        Vary: "Origin",
        "X-Content-Type-Options": "nosniff",
      });
      const empty = (status) => new Response(null, { status, headers });
      if (origin && !origins.has(origin)) return empty(403);
      if (origin) headers.set("Access-Control-Allow-Origin", origin);
      if (!approved(key)) return empty(404);
      if (request.method === "OPTIONS") {
        headers.set("Access-Control-Allow-Methods", "GET, HEAD");
        headers.set("Access-Control-Allow-Headers", "Range, If-None-Match");
        headers.set("Access-Control-Max-Age", "3600");
        return empty(204);
      }
      if (!["GET", "HEAD"].includes(request.method)) {
        headers.set("Allow", "GET, HEAD, OPTIONS");
        return empty(405);
      }
      const head = request.method === "HEAD";
      // Cache the raw response, adding origin-specific headers only on the way out.
      const cache = caches.default,
        cacheKey = new Request(url.origin + url.pathname);
      let response = await cache.match(cacheKey);
      const hit = !!response;
      if (!response) {
        const object = head
          ? await env.DEPTH.head(key)
          : await env.DEPTH.get(key);
        if (!object) return empty(404);
        response = new Response(head ? null : object.body, {
          headers: {
            "Content-Type": key.endsWith(".gz")
              ? "application/octet-stream"
              : "application/json",
            "Content-Length": String(object.size),
            ETag: object.httpEtag,
            "Cache-Control":
              "public, max-age=31536000, immutable, no-transform",
          },
        });
        if (!head)
          ctx.waitUntil(
            cache
              .put(cacheKey, response.clone())
              .catch(() => console.warn("Cache write failed")),
          );
      }
      response.headers.forEach((v, k) => headers.set(k, v));
      headers.set("Access-Control-Expose-Headers", "ETag, X-Depth-Cache");
      headers.set("X-Depth-Cache", hit ? "HIT" : "MISS");
      if (request.headers.get("If-None-Match") === headers.get("ETag")) {
        headers.delete("Content-Length");
        return empty(304);
      }
      return new Response(head ? null : response.body, { headers });
    },
  };
}
