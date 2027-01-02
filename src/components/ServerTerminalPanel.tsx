import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { editLayout, splitLayout, type Layout, type Direction } from "../lib/terminalCardLayout";
import { registerTabCloser } from "../lib/closeTab";
import { Plus, TerminalSquare } from "./DesignIcons";
const RemoteTerminal = lazy(() => import("./RemoteTerminal"));
import TerminalCards from "./TerminalCards";
import "./terminal.css";
import { confirmAction, EmptyTool } from "./ToolLayout";
import "./code-tools.css";

import type { ServerConnection } from "../toolTypes";

type ShellTab = {
  pending?: boolean;
  hostId?: string;
  hostName?: string;
  id: string;
  number: number;
  generation: number;
  title?: string;
  status?: string;
  activity?: boolean;
};

export default function ServerTerminalPanel({
  sessions, selected, visible, onError, picker, connect, pendingHost,
}: {
  sessions: Record<string, string>;
  pendingHost: { name: string; address: string; stage: string } | null;
  picker: (choose: (host: ServerConnection) => void) => ReactNode;
  connect: (host: ServerConnection) => Promise<boolean>;
  selected: boolean;
  visible: boolean;
  onError: (error: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const nextNumber = useRef(1);
  const [tabs, setTabs] = useState<ShellTab[]>([]);
  const [selection, select] = useState("");
  const active = tabs.find((tab) => tab.id === selection)?.id ?? tabs.at(-1)?.id ?? "";

  const [layout, setLayout] = useState<Layout>(null);
  const [minimized, setMinimized] = useState(new Set<string>());
  const [zoom, setZoom] = useState<string | null>(null);
  const add = (target = active, direction: Direction = "right") => {
    const tab = { id: crypto.randomUUID(), number: nextNumber.current++, generation: 0 };
    setTabs((previous) => [...previous, tab]);
    setLayout(tree => splitLayout(tree, target, tab.id, direction));
    setZoom(null);
    select(tab.id);
  };
  useEffect(() => {
    if (selected && !tabs.length) add();
  }, [selected, tabs.length]);
  useEffect(() => {
    if (visible && !active) panel.current?.focus({ preventScroll: true });
  }, [visible, active]);

  const close = async (id: string) => {
    const card = tabs.find(tab => tab.id === id);
    if (!card || card.pending) return;
    if (!sessions[card.hostId ?? ""] || await confirmAction("Close this terminal and stop its shell? Commands running in it will be interrupted.")) {
      setLayout(tree => editLayout(tree, id, () => null));
      setZoom(value => value === id ? null : value);
      setMinimized(previous => { const next = new Set(previous); next.delete(id); return next; });
      setTabs((previous) => previous.filter((tab) => tab.id !== id));
    }
  };

  const patch = (id: string, update: Partial<ShellTab>, generation?: number) => {
    setTabs((previous) => previous.map((tab) =>
      tab.id === id && (generation === undefined || tab.generation === generation)
        ? { ...tab, ...update }
        : tab,
    ));
  };

  const restart = async (tab: ShellTab) => {
    if (await confirmAction("Restart this terminal? Commands running in it will be interrupted.")) {
      patch(tab.id, { generation: tab.generation + 1, status: undefined, activity: false }, tab.generation);
    }
  };

  const hasFocus = () => visible && !!panel.current?.contains(document.activeElement);
  useEffect(() => registerTabCloser({
    priority: 10,
    active: () => !!active && hasFocus(),
    close: () => close(active),
  }));
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey ||
        event.isComposing || event.key.toLowerCase() !== "t" ||
        !hasFocus() || document.querySelector('[aria-modal="true"]')
      ) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) add();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });

  return (
    <div className="server-terminal-panel" ref={panel} hidden={!selected} tabIndex={-1}>
      <div className="terminal-toolbar">
        <span className="terminal-heading"><TerminalSquare size={14} />Terminal</span>
        <button type="button" className="icon-button compact terminal-add" aria-label="New server terminal" title="New server terminal (Cmd/Ctrl+T)" onClick={() => add()}>
          <Plus size={14} />
        </button>
      </div>
      {!!tabs.length && <TerminalCards cards={tabs.map(tab => ({ ...tab, label: tab.title ?? tab.hostName ?? `Terminal ${tab.number}`, tooltip: tab.status ?? tab.hostName ?? "Select a server", connected: tab.status === "Connected" }))}
        {...{ active, layout, setLayout, minimized, zoom, select, close }}
        minimize={id => { setZoom(null); setMinimized(old => new Set(old).add(id)); }}
        restore={id => { setMinimized(old => { const next = new Set(old); next.delete(id); return next; }); select(id); }}
        maximize={id => { setMinimized(old => { const next = new Set(old); next.delete(id); return next; }); setZoom(old => old === id ? null : id); select(id); }}
        split={add} rename={(id, title) => patch(id, { title })}
        session={(id, showing) => {
          const tab = tabs.find(item => item.id === id)!;
          const session = tab.hostId ? sessions[tab.hostId] : undefined;
          if (!session && tab.pending && pendingHost) return <div className="service-empty server-connecting" role="status">
            <h2>{pendingHost.name}</h2><p>{pendingHost.address}</p><progress aria-label={pendingHost.stage}/><p>{pendingHost.stage}</p>
          </div>;
          if (!session) return picker(host => {
            patch(id, { pending: true });
            void connect(host).then(connected => patch(id, { pending: false, hostId: connected ? host.id : undefined, hostName: connected ? host.name : undefined }))
              .catch(() => patch(id, { pending: false }));
          });
          return <Suspense fallback={<div className="loading">Opening shell…</div>}><RemoteTerminal
            key={`${session}:${tab.generation}`}
            session={session}
            visible={visible && showing}
            focused={active === id}
            onError={onError}
            onRestart={() => void restart(tab)}
            onStatusChange={(status) => patch(tab.id, { status }, tab.generation)}
            onActivityChange={(activity) => patch(tab.id, { activity }, tab.generation)}
          /></Suspense>;
        }} />}
      {!tabs.length && (
        <EmptyTool icon={<TerminalSquare size={24} />} title="No terminal sessions." actions={
          <button className="primary-button" onClick={() => add()}>Open terminal</button>
        }>
          Open a terminal to run commands on this server.
        </EmptyTool>
      )}
    </div>
  );
}
