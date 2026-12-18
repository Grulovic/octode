import { useEffect, useRef, useState } from "react";
import { moveTab } from "../hooks/useTabReorder";
import { registerTabCloser } from "../lib/closeTab";
import { Plus, TerminalSquare } from "./DesignIcons";
import RemoteTerminal from "./RemoteTerminal";
import TerminalTabs from "./TerminalTabs";
import { confirmAction, EmptyTool } from "./ToolLayout";
import "./code-tools.css";

type ShellTab = {
  id: string;
  number: number;
  generation: number;
  title?: string;
  status?: string;
  activity?: boolean;
};

export default function ServerTerminalPanel({
  session, selected, visible, onError,
}: {
  session: string;
  selected: boolean;
  visible: boolean;
  onError: (error: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const nextNumber = useRef(1);
  const [tabs, setTabs] = useState<ShellTab[]>([]);
  const [selection, select] = useState("");
  const active = tabs.find((tab) => tab.id === selection)?.id ?? tabs.at(-1)?.id ?? "";

  const add = () => {
    const tab = { id: crypto.randomUUID(), number: nextNumber.current++, generation: 0 };
    setTabs((previous) => [...previous, tab]);
    select(tab.id);
  };
  useEffect(() => {
    if (selected && nextNumber.current === 1) add();
  }, [selected]);
  useEffect(() => {
    if (visible && !active) panel.current?.focus({ preventScroll: true });
  }, [visible, active]);

  const close = async (id: string) => {
    if (await confirmAction("Close this terminal and stop its shell? Commands running in it will be interrupted.")) {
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
        <TerminalTabs
          tabs={tabs.map((tab) => ({
            ...tab,
            label: tab.title ?? `SSH ${tab.number}`,
            status: tab.status ?? "Opening SSH shell…",
          }))}
          active={active}
          visible={visible}
          close={close}
          onSelect={select}
          onRename={(id, title) => patch(id, { title })}
          onMove={(source, target, after) => setTabs((items) => moveTab(items, source, target, after, (tab) => tab.id))}
        />
        <button type="button" className="terminal-add" aria-label="New server terminal" title="New server terminal (Cmd/Ctrl+T)" onClick={add}>
          <Plus size={14} />
        </button>
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} className="remote-terminal-container" hidden={tab.id !== active}>
          <RemoteTerminal
            key={`${session}:${tab.generation}`}
            session={session}
            visible={visible && tab.id === active}
            onError={onError}
            onRestart={() => void restart(tab)}
            onStatusChange={(status) => patch(tab.id, { status }, tab.generation)}
            onActivityChange={(activity) => patch(tab.id, { activity }, tab.generation)}
          />
        </div>
      ))}
      {!tabs.length && (
        <EmptyTool icon={<TerminalSquare size={24} />} title="No terminal sessions." actions={
          <button className="secondary-button" onClick={add}>Open terminal</button>
        }>
          Open a terminal to run commands on this server.
        </EmptyTool>
      )}
    </div>
  );
}
