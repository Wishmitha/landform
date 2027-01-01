// AAPT strips .gz and unpacks its contents. Keep the original compressed
// bytes under a neutral suffix in both native copies (see mobile-build.mjs).
export function localShard(path: string) {
  return import.meta.env?.MODE === "mobile" ? path + ".bin" : path;
}
