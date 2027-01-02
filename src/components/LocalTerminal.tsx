import { installTerminalPresentation } from "../lib/terminalPresentation";
import { findTerminalMatch, type TerminalMatch } from "../lib/terminalSearch";
import { decodeTerminalOutput } from "../lib/terminalOutput";
import { registerMcpTerminal } from "../lib/mcpState";
import { HOME_TERMINAL_ID } from "../lib/terminalHome";
import { useTerminalActivity } from "../hooks/useTerminalActivity";
import { monoFont } from "../theme/palette";
import {
  installTerminalFileDrop,
  quoteTerminalPaths,
} from "../lib/terminalDrop";
import { validateTerminalCommand } from "../lib/terminalCommand";
import { currentTerminalTheme } from "../theme/terminalAppearance";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { Channel, invoke } from "@tauri-apps/api/core";
import { desktop } from "../lib/bridge";
import type { Project } from "../types";
import { createTerminalInputQueue } from "../lib/terminal";
import "@xterm/xterm/css/xterm.css";
import { Search, ChevronDown } from "./DesignIcons";

export interface TerminalHandle { focus?: () => void; runCommand: (command: string) => void }

export default function LocalTerminal({
  ref,
  project,
  root,
  startupCommand,
  mcpTabId,
  visible,
  focused = visible,
  onError,
  onStatusChange,
  onActivityChange,
}: {
  ref?: Ref<TerminalHandle>;
  project: Project;
  root: string;
  startupCommand?: string;
  mcpTabId?: string;
  visible: boolean;
  focused?: boolean;
  onError: (error: string) => void;
  onStatusChange?: (status: string) => void;
  onActivityChange?: (active: boolean) => void;
}) {
  const runCommand = useRef<(command: string) => void>(() => onError("Wait for a connected terminal before running a command."));
  useImperativeHandle(ref, () => ({ focus: () => termRef.current?.focus(), runCommand: (command) => runCommand.current(command) }), []);
  const activity = useTerminalActivity(visible, onActivityChange);
  const container = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [dragging, setDragging] = useState(false);
  const initialCommand = useRef(startupCommand).current;
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const [search, setSearch] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  const lastMatch = useRef<TerminalMatch | null>(null);
  const [status, setStatus] = useState(
    desktop ? "Starting shell…" : "Desktop app required",
  );
  const statusCallback = useRef(onStatusChange);
  statusCallback.current = onStatusChange;
  useEffect(() => { statusCallback.current?.(status); }, [status]);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    if (!container.current) return;
    let disposed = false;
    let session: string | undefined;
    let pendingAck = 0;
    let exited = false;
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: monoFont,
      scrollback: 3000,
      theme: currentTerminalTheme(true),
    });
    termRef.current = term;
    lastMatch.current = null;
    setSearchStatus("");
    const presentation = installTerminalPresentation(term, container.current, true, reason => errorRef.current(reason));
    const fit = presentation.fit;
    fitRef.current = fit;
    const inputQueue = createTerminalInputQueue(
      async (data) => {
        if (!session || disposed || exited) return;
        await invoke("terminal_write", { id: session, data });
      },
      (reason) => errorRef.current(String(reason)),
    );
    runCommand.current = (command) => {
      if (!session || disposed || exited) {
        errorRef.current("Wait for a connected terminal before running a command.");
        return;
      }
      try {
        // Clear any unfinished shell input before submitting the selected command.
        inputQueue.send("\x15" + validateTerminalCommand(command) + "\r");
        requestAnimationFrame(() => { if (!disposed && visibleRef.current) term.focus(); });
      } catch (reason) { errorRef.current(String(reason)); }
    };
    const input = term.onData((data) => {
      if (session && !exited) inputQueue.send(data);
    });
    const unregisterMcp = mcpTabId ? registerMcpTerminal(mcpTabId, {
      projectId: project.id, root, session: () => session,
      read: (maxLines) => {
        const buffer = term.buffer.active;
        return Array.from({ length: Math.min(buffer.length, maxLines) }, (_, index) => buffer.getLine(Math.max(0, buffer.length - maxLines) + index)?.translateToString(true) ?? "").join("\n");
      },
      input: async (data) => {
        if (!session || disposed || exited) throw new Error("Terminal is not connected.");
        if (data.length > 64 * 1024) throw new Error("Terminal input exceeds 64 KB.");
        inputQueue.send(data); await inputQueue.flush();
      },
    }) : () => {};
    const stopDrops = installTerminalFileDrop(container.current, {
      active: () => visibleRef.current && !disposed,
      onHover: setDragging,
      onError: (reason) => errorRef.current(reason),
      native: desktop,
      windows: navigator.platform.toLowerCase().includes("win"),
      onPaths: (paths) => {
        if (!session || exited || disposed) {
          errorRef.current(
            "Wait for a connected terminal before dropping files.",
          );
          return;
        }
        try {
          const text = quoteTerminalPaths(
            paths,
            navigator.platform.toLowerCase().includes("win"),
          );
          term.focus();
          term.paste(text);
        } catch (reason) {
          errorRef.current(String(reason));
        }
      },
    });
    const resize = term.onResize(({ rows, cols }) => {
      if (session)
        void invoke("terminal_resize", { id: session, rows, cols }).catch(
          (reason) => errorRef.current(String(reason)),
        );
    });
    if (!desktop) {
      term.writeln("\x1b[38;2;168;217;188mWelcome to Octode.\x1b[0m\r\n");
      term.writeln("Local shell sessions are available in the desktop app.");
      term.writeln("This browser preview does not execute commands.");
    } else {
      const output = new Channel<ArrayBuffer>();
      output.onmessage = (frame) => {
        const message = decodeTerminalOutput(frame);
        if (!message) return;
        if (disposed) return;
        if (message.event === "data") {
          if (message.data.length) activity.output();
          term.write(message.data, () => {
            if (disposed) return;
            if (session) {
              void invoke("terminal_ack", {
                id: session,
                bytes: message.data.length,
              }).catch(() => {});
            } else {
              pendingAck += message.data.length;
            }
          });
        } else {
          exited = true;
          setStatus("Shell exited");
          term.writeln(`\r\n[${message.data}]`);
        }
      };
      void invoke<string>("terminal_create", {
        request: {
          projectId: project.id === HOME_TERMINAL_ID ? null : project.id,
          root,
          rows: term.rows,
          cols: term.cols,
        },
        output,
      })
        .then((id) => {
          if (disposed) {
            void invoke("terminal_close", { id }).catch(() => {});
            return;
          }
          session = id;
          if (pendingAck) {
            void invoke("terminal_ack", {
              id: session,
              bytes: pendingAck,
            }).catch(() => {});
            pendingAck = 0;
          }
          if (initialCommand && !exited) {
            try {
              inputQueue.send(validateTerminalCommand(initialCommand) + "\r");
            } catch (reason) {
              errorRef.current(String(reason));
            }
          }
          setStatus(exited ? "Shell exited" : "Connected");
          if (focusedRef.current && !container.current?.closest(".terminal-card")?.contains(document.activeElement)) term.focus();
        })
        .catch((reason) => {
          if (!disposed) {
            setStatus("Could not start shell");
            errorRef.current(String(reason));
          }
        });
    }
    return () => {
      disposed = true;
      inputQueue.close();
      stopDrops();
      presentation.dispose();
      input.dispose();
      resize.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      unregisterMcp();
      if (session)
        void invoke("terminal_close", { id: session }).catch(() => {});
    };
  }, [project.id, root, mcpTabId]);
  useEffect(() => {
    if (!visible) return;
    const frame = requestAnimationFrame(() => {
      fitRef.current?.fit();
      if (focused && !container.current?.closest(".terminal-card")?.contains(document.activeElement)) termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, focused]);
  const find = (backward = false) => {
    if (!termRef.current) return;
    const result = findTerminalMatch(termRef.current, search, lastMatch.current, backward);
    lastMatch.current = result.match;
    setSearchStatus(result.status);
  };
  return (
    <div className="terminal-content">
      <div className="terminal-search">
        <label className="terminal-search-field">
          <Search size={13} />
          <input
            aria-label="Find in terminal"
            placeholder="Find in output…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              lastMatch.current = null;
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") find(event.shiftKey);
            }}
          />
        </label>
        <button className="icon-button compact" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => find(true)}><ChevronDown className="terminal-previous-icon" size={13} /></button>
        <button className="icon-button compact" aria-label="Next match" title="Next match (Enter)" onClick={() => find()}><ChevronDown size={13} /></button>
        <span className="terminal-search-result" role="status">{searchStatus}</span>
        <span className="terminal-status" data-connected={status === "Connected"} role="status"><span className={`terminal-state-dot ${activity.active ? "terminal-output-dot" : ""}`} title={activity.active ? "New terminal output" : undefined} />{status}</span>
        <button className="secondary-button compact"
          onClick={() => {
            termRef.current?.clear();
            setSearchStatus("");
            lastMatch.current = null;
          }}
        >
          Clear output
        </button>
      </div>
      <div
        className={`terminal-mount ${dragging ? "terminal-drop-target" : ""}`}
        ref={container}
      />
    </div>
  );
}
