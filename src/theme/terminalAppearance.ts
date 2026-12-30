import { ideTheme } from "./ideThemes";
import { terminalTheme, lightTerminalTheme } from "../editor/deepOcean";
import { loadSettings } from "../lib/settings";
import type { Terminal } from "@xterm/xterm";

export function currentTerminalTheme(local = false) {
  const theme = loadSettings().theme;
  const preset = ideTheme(theme);
  if (preset) {
    const { ui, syntax } = preset;
    return {
      ...terminalTheme, background: ui.well, foreground: ui.text, cursor: syntax.function,
      selectionBackground: ui.borderStrong, black: ui.bg, white: ui.text, brightWhite: ui.textStrong,
      brightBlack: ui.faint, green: syntax.string, brightGreen: syntax.string,
      yellow: syntax.type, brightYellow: syntax.type, blue: syntax.function, brightBlue: syntax.function,
      magenta: syntax.keyword, brightMagenta: syntax.keyword, cyan: syntax.operator, brightCyan: syntax.operator,
    };
  }
  return theme === "light" ? lightTerminalTheme : { ...terminalTheme, ...(local ? { foreground: "#d4dae0" } : {}) };
}

export function watchTerminalTheme(terminal: Terminal, local = false) {
  const update = () => { terminal.options.theme = currentTerminalTheme(local); };
  window.addEventListener("octode-editor-settings", update);
  return () => window.removeEventListener("octode-editor-settings", update);
}
