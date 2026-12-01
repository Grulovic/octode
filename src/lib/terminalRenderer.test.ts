// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
const state = vi.hoisted(() => ({ fail: false, dispose: vi.fn(), unlisten: vi.fn(), lost: undefined as (() => void) | undefined }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class {
  dispose = state.dispose;
  onContextLoss(callback: () => void) { state.lost = callback; return { dispose: state.unlisten }; }
} }));
import { installTerminalRenderer } from "./terminalRenderer";
const terminal = () => ({ loadAddon: vi.fn(() => { if (state.fail) throw new Error("GPU unavailable"); }) }) as unknown as Terminal;
beforeEach(() => { vi.clearAllMocks(); state.fail = false; state.lost = undefined; vi.stubGlobal("WebGL2RenderingContext", class {}); });
afterEach(() => vi.unstubAllGlobals());
it("loads GPU rendering without changing terminal input or data and falls back on context loss", async () => {
  const term = terminal(), stop = installTerminalRenderer(term);
  await vi.dynamicImportSettled();
  expect(term.loadAddon).toHaveBeenCalledOnce();
  state.lost!();
  expect(state.dispose).toHaveBeenCalledOnce();
  expect(state.unlisten).toHaveBeenCalledOnce();
  stop();
  expect(state.dispose).toHaveBeenCalledOnce();
});
it("retains the default renderer when GPU activation fails", async () => {
  state.fail = true;
  const stop = installTerminalRenderer(terminal());
  await vi.dynamicImportSettled();
  expect(state.dispose).toHaveBeenCalledOnce();
  stop();
});
it("does not load an addon into a terminal closed during the asynchronous import", async () => {
  const term = terminal(), stop = installTerminalRenderer(term);
  stop();
  await vi.dynamicImportSettled();
  expect(term.loadAddon).not.toHaveBeenCalled();
});
it("keeps the default renderer when WebGL is unavailable", async () => {
  vi.stubGlobal("WebGL2RenderingContext", undefined);
  const term = terminal(), stop = installTerminalRenderer(term);
  await vi.dynamicImportSettled();
  expect(term.loadAddon).not.toHaveBeenCalled();
  stop();
});
