import { useTabReorder, moveTab } from "../hooks/useTabReorder";
import CustomSelect from "./CustomSelect";
import "./code-tools.css";
import "./terminal.css";
import { registerTabCloser } from "../lib/closeTab";
import { lazy, Suspense, useState, useRef, useEffect, useLayoutEffect } from "react";
import { Plus, RotateCcw, X, TerminalSquare, Folder, ChevronDown, Sparkle, Play } from "./DesignIcons";
import PanelResize, { usePanelSize } from "./PanelResize";
import { middleClose } from "../lib/middleClose";
import { desktop } from "../lib/bridge";
import { filename } from "../lib/workspace";
import { loadSettings } from "../lib/settings";
import { confirmAction, EmptyTool } from "./ToolLayout";
import type { TerminalHandle } from "./LocalTerminal";
import type { Project } from "../types";
const LocalTerminal = lazy(() =>
  desktop ? import("./LocalTerminal") : import("./PreviewTerminal"),
);
export interface TerminalLaunch {
  id: number;
  root: string;
  command: string;
}
export default function TerminalPanel({
  project,
  initialRoot,
  launchRequest,
  onLaunchHandled,
  visible,
  onError,
  onHide,
  onActivityChange,
}: {
  project: Project;
  initialRoot: string;
  launchRequest?: TerminalLaunch;
  onLaunchHandled?: (id: number) => void;
  visible: boolean;
  onError: (error: string) => void;
  onHide: () => void;
  onActivityChange?: (active: boolean) => void;
}) {
  const terminals = useRef(new Map<string, TerminalHandle>());
  const [settings, setSettings] = useState(loadSettings);
  const [commandRoot, setCommandRoot] = useState(initialRoot);
  useEffect(() => {
    const update = () => setSettings(loadSettings());
    window.addEventListener("octode-editor-settings", update);
    return () => window.removeEventListener("octode-editor-settings", update);
  }, []);
  const panelRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = usePanelSize(
    "octode-layout:terminal-height",
    368,
  );
  const nextTabNumber = useRef(2);
  const [tabs, setTabs] = useState<
    { id: string; root: string; number: number; generation: number; title?: string; startupCommand?: string }[]
  >(() => [{ id: crypto.randomUUID(), root: initialRoot, number: 1, generation: 0 }]);
  const tabReorder = useTabReorder((source, target, after) => {
    setTabs((items) => moveTab(items, source, target, after, (item) => item.id));
  });
  const [active, setActive] = useState<string>(() => tabs[0].id);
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
    setTabs((items) => items.map((tab) => tab.id === rename.id ? { ...tab, title } : tab));
    setRename(null);
  };
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [activity, setActivity] = useState<Record<string, boolean>>({});
  const hasOutput = tabs.some((tab) => activity[tab.id]);
  useEffect(() => { onActivityChange?.(hasOutput); }, [hasOutput, onActivityChange]);
  const current = tabs.find((item) => item.id === active);
  const add = (root = initialRoot) => {
    const tab = { id: crypto.randomUUID(), root, number: nextTabNumber.current++, generation: 0 };
    setTabs((previous) => [...previous, tab]);
    setActive(tab.id);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.key.toLowerCase() !== "t" ||
        !visible ||
        (tabs.length > 0 &&
          !panelRef.current?.contains(document.activeElement)) ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      window.dispatchEvent(new Event("octode-dismiss-popovers"));
      add();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  useEffect(() => {
    if (visible && !tabs.length)
      panelRef.current?.focus({ preventScroll: true });
  }, [visible, tabs.length]);
  const handledLaunch = useRef<number | null>(null);
  const launchCommand = (root: string, command: string, title?: string) => {
    if (!project.roots.includes(root))
      onError(
        "Choose an available project folder before launching the terminal command.",
      );
    else {
      const tab = {
        id: crypto.randomUUID(),
        root,
        number: nextTabNumber.current++,
        generation: 0,
        startupCommand: command,
        title: title ? `${title} / ${filename(root)}` : undefined,
      };
      setTabs((previous) => [...previous, tab]);
      setActive(tab.id);
    }
  };
  useEffect(() => {
    if (!launchRequest || handledLaunch.current === launchRequest.id) return;
    handledLaunch.current = launchRequest.id;
    launchCommand(launchRequest.root, launchRequest.command);
    onLaunchHandled?.(launchRequest.id);
  }, [launchRequest, onLaunchHandled, project, onError]);
  const close = async (id: string) => {
    if (
      !(await confirmAction(
        "Close this terminal and stop its shell? Commands running in it will be interrupted.",
      ))
    )
      return;
    const remaining = tabs.filter((tab) => tab.id !== id);
    setTabs(remaining);
    if (active === id) setActive(remaining.at(-1)?.id ?? "");
  };
  useEffect(() =>
    registerTabCloser({
      priority: 10,
      active: () =>
        visible &&
        !!current &&
        !!panelRef.current?.contains(document.activeElement),
      close: () => close(active),
    }),
  );
  return (
    <div
      className="terminal-panel"
      tabIndex={-1}
      ref={panelRef}
      style={{ display: visible ? "flex" : "none", height }}
    >
      <PanelResize
        target={panelRef}
        size={height}
        axis="y"
        onResize={setHeight}
        label="Resize local terminal"
        className="terminal-resize"
      />
      <div className="terminal-toolbar">
        <span className="terminal-heading"><TerminalSquare size={14} />Terminal</span>
        <div className="local-terminal-tabs" ref={tabStrip}>
          {tabs.map((tab) => {
            const label = tab.title ?? (tab.startupCommand?.trim()
              ? `${tab.startupCommand.trim()} / ${filename(tab.root)}`
              : `${filename(tab.root)} ${tab.number}`);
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
                    title={tab.title ? `${tab.title}\n${tab.root}` : tab.root}
                    onClick={() => setActive(tab.id)}
                    onDoubleClick={startRename}
                    onKeyDown={(event) => {
                      if (event.key === "F2") {
                        event.preventDefault();
                        startRename();
                      }
                    }}
                  >
                    <span className={`terminal-tab-dot ${activity[tab.id] ? "terminal-output-dot" : ""}`} title={activity[tab.id] ? "New terminal output" : undefined} data-connected={statuses[tab.id] === "Connected"} aria-label={statuses[tab.id] ?? "Starting shell"} />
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
        {[false, true].map((ai) => <CustomSelect
          key={String(ai)}
          className={`terminal-add terminal-folder-menu ${ai ? "terminal-ai-launch" : ""}`}
          aria-label={ai ? "New AI terminal" : "New terminal"}
          title={ai ? "Choose a folder and run the terminal launch command" : "Choose a folder for a new terminal (Cmd/Ctrl+T uses the Code folder)"}
          value={initialRoot}
          triggerContent={ai ? <Sparkle size={16} /> : <Plus size={14} />}
          onChange={(event) => ai ? launchCommand(event.target.value, loadSettings().terminalCommand) : add(event.target.value)}
          renderLabel={(_path, label) => <span className="terminal-folder-label"><Folder size={14} /><span>{label}</span></span>}
        >
          {project.roots.map((root) => <option key={root} value={root}>{filename(root)}</option>)}
        </CustomSelect>)}
        {[false, true].map((newTerminal) => <CustomSelect
          key={String(newTerminal)}
          className="terminal-add terminal-folder-menu terminal-command-menu"
          aria-label={newTerminal ? "Run saved command in new terminal" : "Run saved command"}
          title={!settings.terminalCommands.length ? "Add commands in Settings → Terminal" : newTerminal ? "Run a saved command in a new terminal" : "Run a saved command in the current terminal"}
          disabled={!newTerminal && (!current || (desktop && statuses[active] !== "Connected"))}
          value={newTerminal ? `folder:${commandRoot}` : ""}
          onOpen={newTerminal ? () => setCommandRoot(initialRoot) : undefined}
          keepOpenOnSelect={newTerminal ? (value) => value.startsWith("folder:") : undefined}
          separatorBeforeOption={newTerminal ? (value) => value === (settings.terminalCommands[0]?.id ?? "") : undefined}
          triggerContent={<Play size={14} fill={newTerminal ? "#fff" : "none"} stroke={newTerminal ? "#fff" : "currentColor"} />}
          onChange={(event) => {
            if (newTerminal && event.target.value.startsWith("folder:")) {
              setCommandRoot(event.target.value.slice("folder:".length));
              return;
            }
            const command = settings.terminalCommands.find((item) => item.id === event.target.value);
            if (!command) return;
            if (newTerminal) launchCommand(commandRoot, command.command, command.name || command.command);
            else if (current) terminals.current.get(current.id)?.runCommand(command.command);
          }}
          renderLabel={(id, label) => {
            if (newTerminal && id.startsWith("folder:")) {
              const root = id.slice("folder:".length);
              return <span className="terminal-folder-label terminal-command-folder" title={root}><input type="checkbox" checked={commandRoot === root} readOnly tabIndex={-1} aria-hidden="true" /><Folder size={14} /><span>{label}</span></span>;
            }
            const command = settings.terminalCommands.find((item) => item.id === id);
            return <span className="terminal-command-label"><span>{label}</span>{command?.name && <small>{command.command}</small>}</span>;
          }}
        >
          {newTerminal && project.roots.map((root) => <option key={root} value={`folder:${root}`}>{filename(root)}</option>)}
          {settings.terminalCommands.length ? settings.terminalCommands.map((command) => <option key={command.id} value={command.id}>{command.name || command.command}</option>) : <option disabled value="">Add commands in Settings → Terminal</option>}
        </CustomSelect>)}
        <div className="terminal-toolbar-actions">
          <button
            title="Restart current terminal"
            aria-label="Restart terminal"
            disabled={!current}
            onClick={async () => {
              if (
                current &&
                (await confirmAction(
                  "Restart this terminal? Commands running in it will be interrupted.",
                ))
              )
                setTabs((previous) =>
                  previous.map((tab) =>
                    tab.id === active
                      ? { ...tab, generation: tab.generation + 1 }
                      : tab,
                  ),
                );
            }}
          >
            <RotateCcw size={13} />
          </button>
          <button aria-label="Hide terminal" title="Hide terminal (Cmd/Ctrl+2)" onClick={onHide}>
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
      {tabs.map((tab) => (
        <div
          key={`${tab.id}:${tab.generation}`}
          className="local-terminal-session"
          style={{ display: active === tab.id ? "flex" : "none" }}
        >
          <Suspense
            fallback={<div className="loading">Preparing terminal…</div>}
          >
            <LocalTerminal
              mcpTabId={tab.id}
              ref={(handle) => { if (handle) terminals.current.set(tab.id, handle); else terminals.current.delete(tab.id); }}
              project={project}
              root={tab.root}
              startupCommand={tab.startupCommand}
              visible={visible && active === tab.id}
              onError={onError}
              onActivityChange={(active) => setActivity((previous) => previous[tab.id] === active ? previous : { ...previous, [tab.id]: active })}
              onStatusChange={(status) => setStatuses((previous) => previous[tab.id] === status ? previous : { ...previous, [tab.id]: status })}
            />
          </Suspense>
        </div>
      ))}
      {!tabs.length && (
        <EmptyTool icon={<TerminalSquare size={24} />} title="No terminal sessions." actions={<button className="secondary-button" onClick={() => add()}>Open terminal</button>}>Open a local terminal to run commands in your project folder.</EmptyTool>
      )}
    </div>
  );
}
