import { phoneLayout } from "./responsive";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowRight, MountainSnow, X } from "lucide-react";

const legendKey = "landform.legend";
const tourKey = "landform.tour.v1";
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private browsing can disable storage. */
  }
}

export function useLegend() {
  const [choice, setChoice] = useState(() => read(legendKey));
  const [mobile, setMobile] = useState(() => matchMedia(phoneLayout).matches);
  useEffect(() => {
    const media = matchMedia(phoneLayout);
    const resize = () => setMobile(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const expanded = choice === null ? !mobile : choice === "open";
  return [
    expanded,
    () => {
      const next = expanded ? "closed" : "open";
      setChoice(next);
      remember(legendKey, next);
    },
  ] as const;
}

export function useTour() {
  const [visible, show] = useState(() => !read(tourKey));
  useEffect(() => {
    if (!read(tourKey)) remember(tourKey, "offered");
  }, []);
  const searchSelected = useRef<(() => void) | null>(null);
  const [session, restart] = useState(0);
  return {
    visible,
    searchSelected,
    session,
    start() {
      restart((n) => n + 1);
      show(true);
    },
    exit(finished: boolean) {
      remember(tourKey, finished ? "finished" : "dismissed");
      show(false);
    },
  };
}

const tourSteps = (phone: boolean) => [
  [
    "Welcome to Landform",
    "Explore mountains, lakes and the ocean floor in a physical world atlas. Take a quick tour or start exploring.",
    "",
  ],
  [
    "Explore the map",
    "Drag to move. Zoom with + and −, the mouse wheel or a two-finger pinch. The globe restores the world view.",
    "nav",
  ],
  [
    "Find a place",
    "Type a name and choose a suggestion. The map will move to the result and highlight it.",
    "form[role=search]",
  ],
  [
    "Choose map layers",
    "Open Layers to show or hide borders, labels and more. Bathymetry colours the water by depth.",
    ".layers",
  ],
  [
    "Locate me",
    "Use this button to find your position. Your browser may ask permission. Location sharing is optional.",
    "nav [aria-label='Locate me']",
  ],
  [
    phone ? "Map key" : "Read the colours",
    phone
      ? "Open Map key and choose Elevation & depth. Greens through browns to white show land elevation. Darker blues mark deeper water."
      : "Toggle Legend. Greens through browns to white show land elevation. Darker blues mark deeper water.",
    phone ? ".key-trigger" : ".legend-toggle",
  ],
  [
    "Map symbols",
    phone
      ? "In Map key, choose Map symbols to compare settlements, capital insets and geographical features. Scroll for the full list."
      : "Open the key to compare settlement sizes, red capital insets, mountain peaks and inverted triangles for trenches.",
    phone ? ".key-trigger" : ".symbols summary",
  ],
  [
    "Inspect a point",
    "Select a feature or any point on the map to see coordinates, elevation or water depth and local details.",
    "#map",
  ],
  [
    "Draw a profile",
    "Select the profile button below Locate me, then choose points A and B on the map.",
    ".profile-tool",
  ],
  [
    "Explore on your own",
    "Try a route from a mountain ridge to the sea. You can replay this tour with the question mark in the header.",
    ".tour-help",
  ],
] as const;

const phoneSteps = tourSteps(true);
const desktopSteps = tourSteps(false);

type Phase = "idle" | "a" | "b" | "chart";
const guidance: Record<Exclude<Phase, "idle">, string> = {
  a: "Tap the map to set Point A. Try starting on a ridge or near a coastline.",
  b: "Choose Point B to draw the cross-section. With a mouse, the dotted line previews your route.",
  chart:
    "Select the line to add waypoints and drag them to edit. Use − and + for sample density, or Relative elevation to focus on height differences.",
};

export function QuickTour({
  phone,
  phase,
  searchSelected,
  onExit,
  closePanel,
  closePoint,
  clearProfile,
}: {
  phone: boolean;
  phase: Phase;
  searchSelected: React.RefObject<(() => void) | null>;
  onExit: (finished: boolean) => void;
  closePanel: () => void;
  closePoint: () => void;
  clearProfile: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [inspected, setInspected] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const focusNext = useRef(
    document.activeElement?.classList.contains("tour-help"),
  );
  const startedHere = useRef(false);
  const steps = phone ? phoneSteps : desktopSteps;
  const [title, description, selector] = steps[index];
  const profileStep = index === 8;
  const last = index === steps.length - 1;
  const target =
    profileStep && phase === "chart" ? ".profile-heading" : selector;

  function leave() {
    if (startedHere.current && (phase === "a" || phase === "b")) clearProfile();
    startedHere.current = false;
    if (index === 7 && inspected) closePoint();
    if (index !== 0) closePanel();
  }
  function go(next: number) {
    if (
      !(phone && ((index === 5 && next === 6) || (index === 6 && next === 5)))
    )
      leave();
    setInspected(false);
    focusNext.current = true;
    setIndex(next);
  }
  function exit(finished = false, restoreFocus = true) {
    leave();
    onExit(finished);
    if (restoreFocus)
      document
        .querySelector<HTMLButtonElement>(".tour-help")
        ?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const symbols =
      index === 6
        ? document.querySelector<HTMLDetailsElement>("details.symbols")
        : null;
    const wasOpen = symbols?.open;
    const el = target ? document.querySelector(target) : null;
    el?.classList.add("tour-target");
    if (focusNext.current) {
      card.current
        ?.querySelector<HTMLButtonElement>(".tour-next")
        ?.focus({ preventScroll: true });
      focusNext.current = false;
    }
    return () => {
      el?.classList.remove("tour-target");
      if (symbols && !wasOpen) symbols.open = false;
    };
  }, [index, target]);
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      exit();
    }
  });
  const selected = useEffectEvent(() => {
    if (index === 2) go(3);
  });
  const action = useEffectEvent((event: Event) => {
    const el = event.target;
    if (!(el instanceof Element) || card.current?.contains(el)) return;
    if (el.closest(".tour-help")) {
      leave();
      return;
    }
    if (index === 0) {
      exit(false, false);
      return;
    }

    if (index === 5 && el.closest(".legend-toggle")) go(6);
    if (index === 7 && el.closest("#map canvas")) setInspected(true);
    if (index === 7 && el.closest(".start-profile")) {
      setInspected(false);
      startedHere.current = true;
      setIndex(8);
    }
    if (
      profileStep &&
      phase === "idle" &&
      el.closest(".profile-tool,.start-profile")
    )
      startedHere.current = true;
  });
  useEffect(() => {
    searchSelected.current = selected;
    document.addEventListener("click", action, true);
    window.addEventListener("keydown", key, true);
    return () => {
      searchSelected.current = null;
      document.removeEventListener("click", action, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  return (
    <div
      className="tour"
      ref={card}
      role="dialog"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      data-step={index}
      data-phase={phase}
    >
      <div className="tour-top">
        <MountainSnow size={17} /> Quick tour{" "}
        <span>
          {index + 1} / {steps.length}
        </span>
        <button aria-label="Close tour" onClick={() => exit()}>
          <X size={16} />
        </button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="tour-title">{title}</h2>
        <p id="tour-body">
          {profileStep && phase !== "idle"
            ? guidance[phase]
            : inspected
              ? "Read the details in the panel. Close it when you’re ready to draw a profile."
              : description}
        </p>
      </div>
      <div className="tour-actions">
        {index > 0 && <button onClick={() => go(index - 1)}>Back</button>}
        {!last && <button onClick={() => exit()}>Skip</button>}
        <button
          className="tour-next"
          onClick={() => (last ? exit(true) : go(index + 1))}
        >
          {last ? "Finish" : index === 0 ? "Start tour" : "Next"}
          {!last && <ArrowRight size={15} />}
        </button>
      </div>
    </div>
  );
}
