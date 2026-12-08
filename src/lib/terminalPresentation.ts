import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { registerSelectAll } from "./selectAll";
import { installTerminalRenderer } from "./terminalRenderer";
import { installTerminalLinks } from "./terminalLinks";
import { watchTerminalTheme } from "../theme/terminalAppearance";

/** Shared presentation only. Session/input/output ownership stays in each transport. */
export function installTerminalPresentation(terminal: Terminal, host: HTMLElement, local: boolean, onError: (reason: string) => void) {
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(host);
  const stopTheme = watchTerminalTheme(terminal, local);
  const stopRenderer = installTerminalRenderer(terminal);
  const stopLinks = installTerminalLinks(terminal, onError);
  const stopSelectAll = registerSelectAll(() => {
    if (!terminal.textarea || document.activeElement !== terminal.textarea) return false;
    terminal.selectAll();
    return true;
  });
  let frame: number | undefined;
  const observer = new ResizeObserver(() => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (host.isConnected && host.offsetWidth && host.offsetHeight) fit.fit();
    });
  });
  observer.observe(host);
  fit.fit();
  return { fit, dispose: () => {
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    stopLinks(); stopSelectAll(); stopTheme(); stopRenderer();
  } };
}
