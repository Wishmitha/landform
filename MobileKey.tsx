import { ListTree, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

const labels = ["Elevation & depth", "Map symbols"];

export function MobileKey({
  visible,
  toggle,
  elevation,
  symbols,
}: {
  visible: boolean;
  toggle: () => void;
  elevation: ReactNode;
  symbols: ReactNode;
}) {
  const [tab, setTab] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    toggle();
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className="mobile-key"
      onKeyDown={(e) => {
        if (visible && e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        className="key-trigger"
        title={visible ? "Close map key" : "Open map key"}
        aria-expanded={visible}
        onClick={toggle}
      >
        <ListTree size={18} aria-hidden="true" />
        Map key
      </button>
      {visible && (
        <div className="key-box" role="region" aria-label="Map key">
          <div className="key-head">
            <div role="tablist" aria-label="Map key">
              {labels.map((label, i) => (
                <button
                  key={label}
                  role="tab"
                  id={"key-tab-" + i}
                  aria-selected={tab === i}
                  tabIndex={tab === i ? 0 : -1}
                  aria-controls="key-content"
                  onClick={() => setTab(i)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                      e.preventDefault();
                      setTab(1 - i);
                      document.getElementById("key-tab-" + (1 - i))?.focus();
                    }
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              className="key-close"
              aria-label="Close map key"
              title="Close map key"
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
          <div
            className="key-scroll"
            key={tab}
            id="key-content"
            role="tabpanel"
            tabIndex={0}
            aria-labelledby={"key-tab-" + tab}
          >
            {tab === 0 ? (
              <aside>{elevation}</aside>
            ) : (
              <div className="symbols">{symbols}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
