import Modal from "./Modal";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Code2, TerminalSquare, Server, Database, ArrowDownUp, Grid2X2 } from "./DesignIcons";
import { FileText, StickyNote, LockKeyhole } from "lucide-react";
import { projectColor } from "../lib/projectColors";
import "./tool-switcher.css";

const destinations = [
  { id: "code", name: "Code", number: "1", icon: Code2, project: true },
  { id: "terminal", name: "Terminal", number: "2", icon: TerminalSquare },
  { id: "servers", name: "Servers", number: "3", icon: Server, project: true },
  { id: "database", name: "Database", number: "4", icon: Database, project: true },
  { id: "api", name: "API", number: "5", icon: ArrowDownUp, project: true },
  { id: "stickies", name: "Stickies", number: "6", icon: StickyNote, global: true },
  { id: "notes", name: "Notes", number: "7", icon: FileText, global: true },
  { id: "vault", name: "Vault", number: "8", icon: LockKeyhole, global: true },
  { id: "projects", name: "Projects", number: "0", icon: Grid2X2 },
] as const;
export type SwitcherDestination = typeof destinations[number]["id"];

export default function ToolSwitcher({ active, current, project, onSelect }: {
  active: boolean;
  current: SwitcherDestination | null;
  project: { name: string; color?: string } | null;
  onSelect: (destination: SwitcherDestination) => void;
}) {
  const [selection, setSelection] = useState<SwitcherDestination | null>(null);
  const selectionRef = useRef<SwitcherDestination | null>(null);
  const latest = useRef({ current, project, onSelect });
  useLayoutEffect(() => { latest.current = { current, project, onSelect }; });

  // Install before the ordinary shortcut handlers, including terminal Ctrl+2.
  // Keep focus in the original editor: previewing must not navigate or save drafts.
  useLayoutEffect(() => {
    if (!active) return;
    const select = (id: SwitcherDestination | null) => {
      selectionRef.current = id;
      setSelection(id);
    };
    const cancel = () => select(null);
    const consume = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const keydown = (event: KeyboardEvent) => {
      const opening = event.key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing;
      if (!selectionRef.current) {
        if (!opening || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
        window.dispatchEvent(new Event("octode-dismiss-popovers"));
      } else if (event.key === "Escape") {
        consume(event);
        cancel();
        return;
      }
      if (opening) {
        consume(event);
        const available = destinations.filter((item) => !("project" in item) || latest.current.project);
        const index = available.findIndex((item) => item.id === (selectionRef.current ?? latest.current.current));
        const next = index < 0 ? (event.shiftKey ? available.length - 1 : 0)
          : (index + (event.shiftKey ? -1 : 1) + available.length) % available.length;
        select(available[next].id);
      } else if (selectionRef.current) {
        consume(event);
        if (event.isComposing || event.metaKey || event.altKey) return;
        const item = destinations.find((item) => item.number === event.key);
        if (item && (!("project" in item) || latest.current.project)) select(item.id);
        if (event.key === "Enter") {
          const destination = selectionRef.current!;
          cancel();
          latest.current.onSelect(destination);
        }
      }
    };
    const keyup = (event: KeyboardEvent) => {
      if (!selectionRef.current) return;
      consume(event);
      if (event.key === "Control") {
        const destination = selectionRef.current;
        cancel();
        latest.current.onSelect(destination);
      }
    };
    const visibility = () => { if (document.hidden) cancel(); };
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", visibility);
      selectionRef.current = null;
      setSelection(null);
    };
  }, [active]);

  if (!active || !selection) return null;
  return createPortal(<Modal className="tool-switcher-backdrop" onMouseDown={(event) => {
    event.preventDefault();
    if (event.target === event.currentTarget) { selectionRef.current = null; setSelection(null); }
  }}>
    <section className="tool-switcher" role="dialog" aria-label="Switch section" aria-modal="true">
      <div className="tool-switcher-heading">
        <span className="tool-switcher-project" style={{ "--switcher-project-color": projectColor(project?.color) } as CSSProperties}>
          <span className="tool-switcher-project-dot" aria-hidden="true" /><span className="tool-switcher-project-name">{project?.name ?? "Octode"}</span>
        </span>
      </div>
      <div className="tool-switcher-items">
        {destinations.map((item) => {
          const disabled = "project" in item && !project;
          return <button key={item.id} type="button" className={`tool-switcher-item ${selection === item.id ? "selected" : ""}`}
            disabled={disabled} aria-current={selection === item.id ? "true" : undefined}
            title={disabled ? "Open a project first" : item.name}
            onClick={() => { selectionRef.current = null; setSelection(null); onSelect(item.id); }}>
            <item.icon size={24} aria-hidden="true" />
            <span className="tool-switcher-name">{item.number}. {item.name}</span>
            <small>{"global" in item ? "Global" : "\u00a0"}</small>
          </button>;
        })}
      </div>
      <p className="tool-switcher-hint"><span>Hold Ctrl · Tab / Shift+Tab to cycle · Number to jump · Release Ctrl to open · Esc to cancel</span></p>
    </section>
  </Modal>, document.body);
}
