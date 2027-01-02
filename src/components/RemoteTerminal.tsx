import { callTool } from "../lib/nativeCommands";
import { installTerminalPresentation } from "../lib/terminalPresentation";
import { findTerminalMatch, type TerminalMatch } from "../lib/terminalSearch";
import { decodeTerminalOutput } from "../lib/terminalOutput";
import { useTerminalActivity } from "../hooks/useTerminalActivity";
import { monoFont } from "../theme/palette";
import { currentTerminalTheme } from "../theme/terminalAppearance";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { Channel } from "@tauri-apps/api/core";
import { createTerminalInputQueue } from "../lib/terminal";
import {
  installTerminalHighlighting,
  terminalHighlightEnabled,
  setTerminalHighlightEnabled,
  terminalHighlightEvent,
} from "../lib/terminalHighlight";

import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { Search, ChevronDown, RefreshCw } from "./DesignIcons";
export default function RemoteTerminal({
  session,
  visible,
  focused,
  onError,
  onRestart,
  onStatusChange,
  onActivityChange,
}: {
  session: string;
  visible: boolean;
  focused: boolean;
  onError: (error: string) => void;
  onRestart: () => void;
  onStatusChange: (status: string) => void;
  onActivityChange: (active: boolean) => void;
}) {
  const activity = useTerminalActivity(visible, onActivityChange);
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  const lastMatch = useRef<TerminalMatch | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const [status, setStatus] = useState("Opening SSH shell…");
  const statusCallback = useRef(onStatusChange);
  statusCallback.current = onStatusChange;
  useEffect(() => { statusCallback.current(status); }, [status]);
  const [highlighting, setHighlighting] = useState(terminalHighlightEnabled);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const highlighter = useRef<ReturnType<
    typeof installTerminalHighlighting
  > | null>(null);
  useEffect(() => {
    const update = () => setHighlighting(terminalHighlightEnabled());
    window.addEventListener(terminalHighlightEvent, update);
    return () => window.removeEventListener(terminalHighlightEvent, update);
  }, []);
  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let ready = false;
    let ended = false;
    const shellKey = crypto.randomUUID();
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontSize: 12,
      fontFamily: monoFont,
      scrollback: 3000,
      theme: currentTerminalTheme(),
    });
    termRef.current = terminal;
    lastMatch.current = null;
    setSearchStatus("");
    terminal.attachCustomKeyEventHandler((event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        if (event.type === "keydown") {
          event.preventDefault();
          searchInput.current?.focus();
          searchInput.current?.select();
        }
        return false;
      }
      return true;
    });
    const presentation = installTerminalPresentation(terminal, host.current, false, reason => errorRef.current(reason));
    const fit = presentation.fit;
    fitRef.current = fit;
    const highlight = installTerminalHighlighting(
      terminal,
      () => visibleRef.current && !!host.current?.isConnected,
    );
    highlighter.current = highlight;
    const output = new Channel<ArrayBuffer>();
    output.onmessage = (frame) => {
      const message = decodeTerminalOutput(frame);
      if (!message) return;
      if (message.event === "data") {
        if (disposed) {
          void callTool("ssh_ack", {
            id: session,
            shellKey,
            bytes: message.data.length,
          }).catch(() => {});
          return;
        }
        if (message.data.length) activity.output();
        terminal.write(
          message.data,
          () =>
            void callTool("ssh_ack", {
              id: session,
              shellKey,
              bytes: message.data.length,
            }).catch(() => {}),
        );
      } else if (!disposed) {
        ready = false;
        ended = true;
        setStatus(message.data);
        terminal.writeln(`\r\n[${message.data}]`);
      }
    };
    const queue = createTerminalInputQueue(
      async (data) => {
        if (ready && !disposed)
          await callTool("ssh_write", { id: session, shellKey, data });
      },
      (error) => errorRef.current(String(error)),
    );
    const input = terminal.onData((data) => queue.send(data));
    const resize = terminal.onResize(({ cols, rows }) => {
      if (ready)
        void callTool("ssh_resize", { id: session, shellKey, cols, rows }).catch(
          (error) => errorRef.current(String(error)),
        );
    });
    const initialSize = { cols: terminal.cols, rows: terminal.rows };
    void callTool("ssh_shell", {
      id: session,
      shellKey,
      ...initialSize,
      output,
    })
      .then(() => {
        if (disposed) {
          void callTool("ssh_shell_close", { id: session, shellKey }).catch(
            () => {},
          );
          return;
        }
        if (ended) return;
        ready = true;
        setStatus("Connected");
        if (initialSize.cols !== terminal.cols || initialSize.rows !== terminal.rows) {
          void callTool("ssh_resize", { id: session, shellKey, cols: terminal.cols, rows: terminal.rows })
            .catch((error) => errorRef.current(String(error)));
        }
        if (visibleRef.current && focusedRef.current) terminal.focus();
      })
      .catch((error) => {
        if (!disposed) {
          setStatus("Shell unavailable");
          errorRef.current(String(error));
        }
      });
    return () => {
      disposed = true;
      ready = false;
      queue.close();
      input.dispose();
      resize.dispose();
      presentation.dispose();
      highlight.dispose();
      highlighter.current = null;
      terminal.dispose();
      termRef.current = null;
      fitRef.current = null;
      void callTool("ssh_shell_close", { id: session, shellKey }).catch(
        () => {},
      );
    };
  }, [session]);
  useEffect(() => {
    highlighter.current?.refresh();
    if (!visible) return;
    const frame = requestAnimationFrame(() => {
      fitRef.current?.fit();
      if (focusedRef.current) termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [visible]);
  const find = (backward = false) => {
    if (!termRef.current) return;
    const result = findTerminalMatch(termRef.current, search, lastMatch.current, backward);
    lastMatch.current = result.match;
    setSearchStatus(result.status);
  };
  return (
    <div className="remote-terminal" onKeyDown={(event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        searchInput.current?.focus();
        searchInput.current?.select();
      }
    }}>
      <div className="remote-terminal-toolbar">
        <div className="terminal-search remote-terminal-search">
          <label className="terminal-search-field">
            <Search size={13} />
            <input
              ref={searchInput}
              aria-label="Find in server terminal"
              placeholder="Find in output…"
              value={search}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              onChange={(event) => {
                setSearch(event.target.value);
                setSearchStatus("");
                lastMatch.current = null;
                termRef.current?.clearSelection();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  find(event.shiftKey);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  termRef.current?.focus();
                }
              }}
            />
          </label>
          <button className="icon-button compact" type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => find(true)}><ChevronDown className="terminal-previous-icon" size={13} /></button>
          <button className="icon-button compact" type="button" aria-label="Next match" title="Next match (Enter)" onClick={() => find()}><ChevronDown size={13} /></button>
          <span className="terminal-search-result" role="status">{searchStatus}</span>
        </div>
        <button className="secondary-button compact" type="button" onClick={onRestart} title="Restart this SSH shell"><RefreshCw size={13}/>Restart shell</button>
        <span className="remote-terminal-status">{activity.active && <span className="terminal-output-dot" role="img" aria-label="New terminal output" />}{status}</span>
        <button className="secondary-button compact"
          type="button"
          aria-pressed={highlighting}
          title="Highlight plain output in all server terminals. Existing program colors are preserved."
          onClick={() => setTerminalHighlightEnabled(!highlighting)}
        >
          Highlighting {highlighting ? "on" : "off"}
        </button>
      </div>
      <div className="terminal-mount" ref={host} />
    </div>
  );
}
