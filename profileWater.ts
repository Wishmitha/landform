import type { Sample } from "./transect";

const ocean = (s?: Sample) => s?.water && s.body?.class === "ocean";

// Resolve a whole crossing at once, without borrowing anchors across land,
// a failed mask tile, or another water body.
export function inlandSurfaces(samples: Sample[]) {
  for (let i = 0; i < samples.length; ) {
    const start = i,
      first = samples[i++];
    if (!first.water || ocean(first)) continue;
    while (
      samples[i]?.water &&
      samples[i].body?.class === first.body?.class &&
      samples[i].body?.id === first.body?.id
    )
      i++;
    const run = samples.slice(start, i);
    const before = samples[start - 1],
      after = samples[i];
    const left = before?.water === false ? before.elevation : undefined;
    const right = after?.water === false ? after.elevation : undefined;
    // Some DEMs zero-fill inland water. Prefer nonzero local readings
    // and adjacent banks, but keep zero when it is the only evidence.
    const nonzero = run.flatMap((s) =>
      s.surface != null && s.surface !== 0 ? [s.surface] : [],
    );
    const zero = run.some((s) => s.surface === 0) ? 0 : undefined;
    if (first.body?.class !== "river") {
      nonzero.sort((a, b) => a - b);
      const banks = [left, right].filter((h): h is number => h != null);
      const surface =
        nonzero[Math.floor(nonzero.length / 2)] ??
        (banks.length ? Math.min(...banks) : zero);
      for (const s of run) s.surface = surface;
      continue;
    }
    // Fill missing stretches by distance. A single anchor holds its level
    // to an open endpoint. Local DEM readings retain the river's slope.
    let previous = before?.distance,
      height = left;
    let from = 0;
    for (let j = 0; j <= run.length; j++) {
      const anchor = run[j] ?? after;
      const next = j === run.length ? right : run[j].surface;
      if (j < run.length && (next == null || next === 0)) continue;
      for (let k = from; k < j; k++) {
        const s = run[k];
        s.surface =
          height != null && next != null
            ? Math.round(
                height +
                  ((next - height) * (s.distance - previous)) /
                    (anchor.distance - previous),
              )
            : (height ?? next ?? zero);
      }
      from = j + 1;
      previous = anchor?.distance;
      height = next;
    }
  }
}

export function illustrative(s: Sample) {
  return (
    !!s.water &&
    !ocean(s) &&
    s.surface != null &&
    !s.depth &&
    s.elevation == null
  );
}

const maxInternalGap = 5000; // metres between valid marine anchors
export function plottedSamples(samples: Sample[]) {
  const plotted = samples.map((s) => {
    if (!illustrative(s)) return s;
    const surface = s.surface!;
    return {
      ...s,
      elevation: surface - Math.max(5, Math.min(25, Math.abs(surface) * 0.25)),
    };
  });
  for (let i = 0; i < samples.length; ) {
    const start = i,
      first = samples[i++];
    if (!ocean(first) || first.elevation != null) continue;
    while (ocean(samples[i]) && samples[i].elevation == null) i++;
    const a = samples[start - 1],
      b = samples[i];
    // The shoreline is halfway to the next confirmed dry sample, exactly
    // as drawn by the chart. A missing mask is never a coast.
    const left = a?.water === false ? 0 : ocean(a) ? a.elevation : undefined;
    const right = b?.water === false ? 0 : ocean(b) ? b.elevation : undefined;
    if (left == null || right == null || (!ocean(a) && !ocean(b))) continue;
    if (ocean(a) && ocean(b) && b.distance - a.distance > maxInternalGap)
      continue;
    const x0 = ocean(a) ? a.distance : (a.distance + first.distance) / 2;
    const x1 = ocean(b)
      ? b.distance
      : (b.distance + samples[i - 1].distance) / 2;
    if (x1 <= x0) continue;
    for (let j = start; j < i; j++) {
      const s = samples[j];
      plotted[j] = {
        ...s,
        elevation: left + ((right - left) * (s.distance - x0)) / (x1 - x0),
      };
    }
  }
  return plotted;
}
