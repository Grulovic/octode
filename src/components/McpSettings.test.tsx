// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ desktop: true, status: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), test: vi.fn(), access: vi.fn() }));
vi.mock("../lib/mcp", () => ({ get mcpDesktop() { return api.desktop; }, mcpStatus: api.status, connectCodex: api.connect, disconnectCodex: api.disconnect, testCodex: api.test, setMcpAccess: api.access }));
import McpSettings from "./McpSettings";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const disconnected = { enabled: false, codexAvailable: true, registered: false, otherRegistration: false, activeClients: 0, serverName: "octode", error: null, allowActions: false, allowSecrets: false };
const configured = { ...disconnected, enabled: true, registered: true };
let root: Root;
let busy: ReturnType<typeof vi.fn<(busy: boolean) => void>>;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());
const render = async () => act(async () => root.render(<McpSettings onBusyChange={busy} />));
beforeEach(() => {
  vi.clearAllMocks(); api.desktop = true;
  api.status.mockResolvedValue(disconnected); api.connect.mockResolvedValue(configured); api.test.mockResolvedValue(configured); api.disconnect.mockResolvedValue(disconnected);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!); busy = vi.fn();
});
afterEach(async () => act(async () => root.unmount()));

it("only inspects setup on mount, then connects, tests, and disconnects explicitly", async () => {
  await render();
  expect(api.connect).not.toHaveBeenCalled(); expect(api.test).not.toHaveBeenCalled();
  expect(button("Test connection").disabled).toBe(true);
  await click("Connect to Codex");
  expect(api.connect).toHaveBeenCalledOnce();
  expect(button("Connected to Codex").disabled).toBe(true);
  expect(document.querySelector('[role="status"]')?.textContent).toContain("new Codex session");
  await click("Test connection");
  expect(api.test).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="status"]')?.textContent).toContain("test passed");
  await click("Disconnect");
  expect(api.disconnect).toHaveBeenCalledOnce();
  expect(button("Test connection").disabled).toBe(true);
  expect(busy.mock.calls).toEqual([[true], [false], [true], [false], [true], [false]]);
});

it("blocks conflicting registrations and missing CLI without attempting to connect", async () => {
  api.status.mockResolvedValueOnce({ ...disconnected, otherRegistration: true });
  await render();
  expect(button("Connect to Codex").disabled).toBe(true);
  expect(document.body.textContent).toContain("preserve that configuration");
  api.status.mockResolvedValueOnce({ ...disconnected, codexAvailable: false });
  await click("Refresh");
  expect(button("Connect to Codex").disabled).toBe(true);
  expect(document.body.textContent).toContain("Install Codex CLI");
  expect(api.connect).not.toHaveBeenCalled();
});

it("reports test failures and refreshes state after failed disconnect revokes access", async () => {
  api.status.mockResolvedValue(configured);
  api.test.mockRejectedValueOnce(new Error("Helper timed out"));
  await render(); await click("Test connection");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Helper timed out");
  api.disconnect.mockRejectedValueOnce(new Error("Codex configuration is read-only"));
  api.status.mockResolvedValue(disconnected);
  await click("Disconnect");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("configuration is read-only");
  expect(button("Test connection").disabled).toBe(true);
});

it("prevents duplicate actions until setup completes", async () => {
  let finish!: (value: typeof configured) => void;
  api.connect.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await render(); await click("Connect to Codex");
  expect(button("Connecting…").disabled).toBe(true);
  expect(button("Refresh").disabled).toBe(true);
  await act(async () => finish(configured));
  expect(api.connect).toHaveBeenCalledOnce(); expect(busy).toHaveBeenLastCalledWith(false);
});

it("keeps the browser preview inert", async () => {
  api.desktop = false; await render();
  expect(api.status).not.toHaveBeenCalled();
  expect(button("Connect to Codex").disabled).toBe(true);
  expect(button("Refresh").disabled).toBe(true);
});

it("changes action and secret permissions explicitly without running any tool", async () => {
  api.access.mockResolvedValue({ ...disconnected, allowActions: true });
  await render();
  expect(api.access).not.toHaveBeenCalled();
  await act(async () => document.querySelectorAll<HTMLInputElement>('.settings-mcp-access input')[0].click());
  expect(api.access).toHaveBeenLastCalledWith(true, false);
  expect(api.test).not.toHaveBeenCalled(); expect(api.connect).not.toHaveBeenCalled();
});
