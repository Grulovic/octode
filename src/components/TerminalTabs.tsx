import { useEffect, useLayoutEffect, useState } from "react";
import { useTabReorder } from "../hooks/useTabReorder";
import { middleClose } from "../lib/middleClose";
import { X } from "./DesignIcons";

type TerminalTab = {
  id: string;
  number: number;
  label: string;
  tooltip?: string;
  status: string;
  activity?: boolean;
};

export default function TerminalTabs({
  tabs, active, visible, close, onSelect, onRename, onMove,
}: {
  tabs: TerminalTab[];
  active: string;
  visible: boolean;
  close: (id: string) => Promise<void>;
  onSelect: (id: string) => void;
  onRename: (id: string, title?: string) => void;
  onMove: (source: string, target: string, after: boolean) => void;
}) {
  const tabReorder = useTabReorder(onMove);
  const [rename, setRename] = useState<{ id: string; value: string } | null>(null);
  const tabStrip = tabReorder.container;
  useLayoutEffect(() => {
    const strip = tabStrip.current;
    const selected = strip?.querySelector(".selected");
    if (!visible || !strip || !selected) return;
    const bounds = strip.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
  }, [active, visible, tabStrip]);
  useEffect(() => {
    const strip = tabStrip.current;
    if (!strip) return;
    const scrollTabs = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaX || !event.deltaY || strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
      strip.scrollLeft += event.deltaY * scale;
    };
    strip.addEventListener("wheel", scrollTabs, { passive: false });
    return () => strip.removeEventListener("wheel", scrollTabs);
  }, [tabStrip]);
  const finishRename = () => {
    if (!rename) return;
    const title = rename.value.trim() || undefined;
    onRename(rename.id, title);
    setRename(null);
  };
  return (
    <div className="local-terminal-tabs" ref={tabStrip}>
      {tabs.map((tab) => {
        const { label } = tab;
        const startRename = () => setRename({ id: tab.id, value: label });
        return (
          <div
            key={tab.id}
            {...tabReorder.tabProps(tab.id)}
            className={active === tab.id ? "selected" : ""}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
              tabReorder.tabProps(tab.id).onMouseDown(event);
            }}
            onMouseUp={(event) =>
              middleClose(event, () => {
                void close(tab.id);
              })
            }
            onAuxClick={(event) =>
              middleClose(event, () => {
                void close(tab.id);
              })
            }
          >
            {rename?.id === tab.id ? (
              <input
                className="terminal-tab-rename"
                aria-label={`Rename terminal ${tab.number}`}
                autoFocus
                value={rename.value}
                onFocus={(event) => event.currentTarget.select()}
                onMouseDown={(event) => event.stopPropagation()}
                onChange={(event) => setRename({ id: tab.id, value: event.target.value })}
                onBlur={finishRename}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setRename(null);
                  }
                }}
              />
            ) : (
              <button
                title={tab.tooltip}
                aria-pressed={active === tab.id}
                onClick={() => onSelect(tab.id)}
                onDoubleClick={startRename}
                onKeyDown={(event) => {
                  if (event.key === "F2") {
                    event.preventDefault();
                    startRename();
                  }
                }}
              >
                <span className={`terminal-tab-dot ${tab.activity ? "terminal-output-dot" : ""}`} title={tab.activity ? "New terminal output" : undefined} data-connected={tab.status === "Connected"} aria-label={tab.status} />
                <span className="terminal-tab-label">{label}</span>
              </button>
            )}
            <button
              aria-label={`Close terminal ${tab.number}`}
              onClick={() => void close(tab.id)}
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
