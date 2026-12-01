import { terminalTheme, lightTerminalTheme } from "../editor/deepOcean";
import { loadSettings } from "../lib/settings";
import type { Terminal } from "@xterm/xterm";

export function currentTerminalTheme(local = false) {
  return loadSettings().theme === "light" ? lightTerminalTheme : { ...terminalTheme, ...(local ? { foreground: "#d4dae0" } : {}) };
}

export function watchTerminalTheme(terminal: Terminal, local = false) {
  const update = () => { terminal.options.theme = currentTerminalTheme(local); };
  window.addEventListener("octode-editor-settings", update);
  return () => window.removeEventListener("octode-editor-settings", update);
}
