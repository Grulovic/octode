// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installTerminalPresentation } from "./terminalPresentation";

const calls = vi.hoisted(() => ({ fit: vi.fn(), stops: [vi.fn(), vi.fn(), vi.fn(), vi.fn()] }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit = calls.fit; } }));
vi.mock("./selectAll", () => ({ registerSelectAll: () => calls.stops[0] }));
vi.mock("./terminalRenderer", () => ({ installTerminalRenderer: () => calls.stops[1] }));
vi.mock("./terminalLinks", () => ({ installTerminalLinks: () => calls.stops[2] }));
vi.mock("../theme/terminalAppearance", () => ({ watchTerminalTheme: () => calls.stops[3] }));

it("coalesces resize notifications and cancels scheduled work on cleanup", () => {
  let resize!: () => void, frame!: FrameRequestCallback;
  const disconnect = vi.fn(), cancel = vi.fn();
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect = disconnect; });
  vi.stubGlobal("requestAnimationFrame", vi.fn(callback => { frame = callback; return 9; }));
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const host = document.createElement("div"); document.body.append(host);
  Object.defineProperties(host, { offsetWidth: { value: 300 }, offsetHeight: { value: 200 } });
  const terminal = { loadAddon: vi.fn(), open: vi.fn() } as unknown as Parameters<typeof installTerminalPresentation>[0];
  try {
    const presentation = installTerminalPresentation(terminal, host, true, vi.fn());
    expect(calls.fit).toHaveBeenCalledTimes(1);
    resize(); resize(); resize();
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    frame(0);
    expect(calls.fit).toHaveBeenCalledTimes(2);
    resize(); presentation.dispose();
    expect(cancel).toHaveBeenCalledWith(9);
    expect(disconnect).toHaveBeenCalledOnce();
    for (const stop of calls.stops) expect(stop).toHaveBeenCalledOnce();
  } finally { host.remove(); vi.unstubAllGlobals(); }
});
