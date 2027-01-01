import { useEffect, useRef, useState, type RefObject } from "react";
import { MapPin, Search, LoaderCircle } from "lucide-react";
import type gl from "maplibre-gl";
import {
  localIndex,
  rank,
  remote,
  label,
  unambiguous,
  type Hit,
} from "./search";
import { highlight } from "./highlight";

const bookmarks: Hit[] = [
  { name: "Scotland", xy: [-4.25, 56.8], zoom: 6, kind: "region" },
  {
    name: "Galle & Matara, Sri Lanka",
    xy: [80.426, 6.025],
    zoom: 10,
    kind: "region",
  },
  { name: "Himalayas", xy: [86.9, 27.97], zoom: 8, kind: "range" },
];
export function SearchBox({
  map,
  visible,
  onSelect,
  open,
}: {
  map: RefObject<gl.Map | null>;
  visible: boolean;
  onSelect: () => void;
  open: (panel: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState(bookmarks);
  const [active, setActive] = useState(-1);
  const navigating = useRef(false);
  const [message, setMessage] = useState("Explore");
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const local = useRef<ReturnType<typeof localIndex> | null>(null);
  const clear = useRef<(() => void) | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const lastRequest = useRef(0);
  function cancel() {
    pending.current?.abort();
    pending.current = null;
  }
  function dismiss() {
    clear.current?.();
    clear.current = null;
  }
  useEffect(
    () => () => {
      cancel();
      dismiss();
    },
    [],
  );
  useEffect(() => {
    if (!visible) {
      cancel();
      local.current = null;
    }
  }, [visible]);
  useEffect(() => {
    if (active >= 0)
      document
        .getElementById("hit-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function select(hit: Hit) {
    cancel();
    dismiss();
    open("");
    input.current?.blur();
    const m = map.current;
    if (!m) return;
    if (hit.zoom != null) {
      setQuery("");
      m.flyTo({ center: hit.xy, zoom: hit.zoom, duration: 1100 });
    } else {
      setQuery(hit.name);
      clear.current = highlight(m, hit, dismiss);
    }
    onSelect();
  }
  function search(value: string, explicit = false) {
    cancel();
    setQuery(value);
    open("search");
    setActive(-1);
    navigating.current = false;
    const q = value.trim(),
      m = map.current;
    setLoading(false);
    setHits(q ? [] : bookmarks);
    setMessage(q ? "Type at least two characters" : "Explore");
    if (!m || q.length < 2) return;
    const controller = (pending.current = new AbortController());
    const { signal } = controller;
    setLoading(true);
    setMessage("Searching…");
    local.current ??= localIndex(m);
    let native: Hit[] = [];
    const localReady = local.current
      .then((find) => {
        if (signal.aborted) return;
        native = find(q);
        setHits(rank(q, native, m.getCenter()));
      })
      .catch(() => {
        local.current = null;
      });
    const timer = setTimeout(
      async () => {
        lastRequest.current = Date.now();
        const timeout = setTimeout(() => controller.abort("timeout"), 9000);
        const sources = [remote(q, signal)];
        if (explicit) sources.push(remote(q, signal, true));
        const responses = await Promise.allSettled(sources);
        clearTimeout(timeout);
        await localReady;
        if (pending.current !== controller) return;
        const online = responses.flatMap((r) =>
          r.status === "fulfilled" ? r.value : [],
        );
        const results = rank(q, [...native, ...online], m.getCenter());
        const failed = responses.some((r) => r.status === "rejected");
        const single = explicit && !failed && unambiguous(q, results);
        if (single && !navigating.current) return select(single);
        setLoading(false);
        // Do not move an option under the keyboard cursor when the network catches up.
        if (navigating.current) {
          setMessage("Search results");
          return;
        }
        setHits(results);
        setMessage(
          failed
            ? results.length
              ? "Some sources unavailable"
              : "Search unavailable. Try again."
            : results.length
              ? "Search results"
              : "No places found",
        );
      },
      Math.max(explicit ? 0 : 450, 900 + lastRequest.current - Date.now()),
    );
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (visible && hits[active]) select(hits[active]);
        else search(query, true);
      }}
    >
      <button aria-label="Search">
        <Search size={19} />
      </button>
      <input
        ref={input}
        type="search"
        placeholder="Search places"
        aria-label="Search places"
        autoComplete="off"
        role="combobox"
        aria-expanded={visible}
        aria-autocomplete="list"
        aria-controls="suggestions"
        aria-activedescendant={
          visible && active >= 0 ? "hit-" + active : undefined
        }
        value={query}
        onFocus={() => search(query)}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            cancel();
            open("");
            input.current?.blur();
            return;
          }
          if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
          e.preventDefault();
          if (!visible) return search(query);
          if (hits.length) navigating.current = true;
          if (hits.length)
            setActive(
              e.key === "ArrowDown"
                ? (active + 1) % hits.length
                : active < 1
                  ? hits.length - 1
                  : active - 1,
            );
        }}
      />
      {visible && (
        <section className="suggestions">
          <b role="status">
            {loading && <LoaderCircle className="locating" size={14} />}{" "}
            {message}
          </b>
          <div id="suggestions" role="listbox" aria-label="Places">
            {hits.map((h, i) => (
              <button
                key={i}
                type="button"
                role="option"
                id={"hit-" + i}
                aria-selected={i === active}
                onClick={() => select(h)}
              >
                <MapPin size={16} />
                <span>
                  {h.name}
                  {h.zoom == null && (
                    <span>
                      {label(h.kind)}
                      {h.kind === "country"
                        ? ""
                        : " · " +
                          (h.region ||
                            h.xy
                              .slice()
                              .reverse()
                              .map((v) => v.toFixed(3) + "°")
                              .join(", "))}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
          <a href="https://github.com/komoot/photon" target="_blank">
            Photon
          </a>{" "}
          ·{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank">
            © OpenStreetMap contributors
          </a>{" "}
          ·{" "}
          <a href="https://open-meteo.com/" target="_blank">
            Open-Meteo · GeoNames
          </a>
        </section>
      )}
    </form>
  );
}
