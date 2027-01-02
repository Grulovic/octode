// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../lib/toolsBridge", () => ({ nativeTool: native.call }));
import ServerLogs, { appendLog, logGroups, logLevel, mappedLogPath } from "./ServerLogs";
import { serverConnection } from "../lib/toolDefaults";
import type { ServerConnection } from "../toolTypes";
import { chooseMore } from "../test/moreMenu";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const patch = vi.fn();
const connection = (): ServerConnection => ({ ...serverConnection(), id: "server", logSources: [{ id: "log", name: "Laravel", path: "/app/storage/logs/laravel.log" }] });
function Harness({ initial = connection() }) {
  const [current, setCurrent] = useState(initial);
  return <ServerLogs connection={current} session="ssh" projectId="project" roots={["/local"]} patch={value => { patch(value); setCurrent(previous => ({ ...previous, ...value })); }} onError={vi.fn()}/>;
}
const click = async (label: string) => {
  const button = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => button.click());
};
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); });
it("does not read logs on mount, discovers candidates, and adds only checked sources without saving", async () => {
  native.call.mockResolvedValue({ sources: [{ id: "a", name: "Nginx", path: "/var/log/nginx/error.log" }, { id: "b", name: "Apache", path: "/var/log/apache2/error.log" }], warnings: [] });
  await act(async () => root.render(<Harness/>));
  expect(native.call).not.toHaveBeenCalled();
  await click("Discover logs");
  expect(native.call).toHaveBeenCalledWith("ssh_log_discover", { id: "ssh", root: "" });
  const boxes = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  await click("Deselect all");
  expect([...boxes].every(box => !box.checked)).toBe(true);
  await click("Select all");
  expect([...boxes].every(box => box.checked)).toBe(true);
  await act(async () => boxes[1].click());
  await click("Add selected (1)");
  expect(patch).toHaveBeenCalledWith({ logSources: expect.arrayContaining([expect.objectContaining({ path: "/var/log/nginx/error.log" })]) });
  expect(patch.mock.calls[0][0].logSources).toHaveLength(2);
  expect(native.call).toHaveBeenCalledTimes(1);
});
it("replaces the server list with checked paths and retains existing names and IDs", async () => {
  const current = connection();
  const [existing] = current.logSources!;
  current.logSources!.push({ id: "old", name: "Old", path: "/old.log" });
  const added = { id: "new", name: "Worker", path: "/worker.log" };
  native.call.mockResolvedValue({ sources: [{ ...existing, id: "scan", name: "Scan result" }, added], warnings: [] });
  await act(async () => root.render(<Harness initial={current}/>));
  await click("Discover logs");
  await click("Replace all with selected");
  expect(patch).toHaveBeenCalledWith({ logSources: [existing, added] });
});
it("starts only on Watch, polls with a cursor, and stops reading on Stop", async () => {
  const cursor = { path: "/app/storage/logs/laravel.log", offset: 12, anchor: [] };
  native.call.mockResolvedValue({ cursor, bytes: [...new TextEncoder().encode("[date] ERROR failed\n#0 /app/a.php(42)\n")], reset: false, skipped: false });
  await act(async () => root.render(<Harness/>));
  await click("Watch");
  expect(document.querySelector(".server-log-output")?.textContent).toContain("ERROR failed");
  await act(async () => vi.advanceTimersByTimeAsync(1200));
  expect(native.call.mock.calls[1][1].cursor).toEqual(cursor);
  await click("Stop");
  const calls = native.call.mock.calls.length;
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(native.call).toHaveBeenCalledTimes(calls);
});
it("ignores an in-flight response after switching sources", async () => {
  let resolve!: (value: unknown) => void;
  native.call.mockImplementation(() => new Promise(done => { resolve = done; }));
  const c = connection(); c.logSources!.push({ id: "other", name: "Other", path: "/other.log" });
  await act(async () => root.render(<Harness initial={c}/>));
  await click("Watch");
  const other = [...document.querySelectorAll("button")].find(b => b.textContent?.startsWith("Other"))!;
  await act(async () => other.click());
  await act(async () => resolve({ cursor: {}, bytes: [...new TextEncoder().encode("OLD SOURCE")], reset: false, skipped: false }));
  expect(document.querySelector(".server-log-output")?.textContent).not.toContain("OLD SOURCE");
});
it("bounds output and groups stack traces while restricting local mappings", () => {
  expect(appendLog("x".repeat(600000), "end").length).toBeLessThanOrEqual(512 * 1024);
  expect(appendLog("", "line\n".repeat(4000)).split("\n").length).toBeLessThanOrEqual(3000);
  expect(logGroups("ERROR failed\n#0 trace\n  continued\nINFO next")).toHaveLength(2);
  expect(logLevel("[2026] production.ERROR: failed")).toBe("error");
  expect(mappedLogPath("/app/src/a.php", "/app/", "/local")).toBe("/local/src/a.php");
  expect(mappedLogPath("/app/../secrets", "/app", "/local")).toBeNull();
  expect(mappedLogPath("/app-other/a.php", "/app", "/local")).toBeNull();
});
it("removes a source from its row without interrupting another source's watcher or deleting remote files", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    const c = connection(); c.logSources!.push({ id: "other", name: "Other", path: "/other.log" });
    native.call.mockResolvedValue({ cursor: { path: c.logSources![0].path, offset: 4, anchor: [] }, bytes: [...new TextEncoder().encode("live")], reset: false, skipped: false });
    await act(async () => root.render(<Harness initial={c}/>));
    await click("Watch");
    await click("Remove log source Other");
    expect(patch).toHaveBeenCalledWith({ logSources: [c.logSources![0]] });
    expect(document.querySelector(".server-log-output")?.textContent).toBe("live");
    await act(async () => vi.advanceTimersByTimeAsync(1200));
    expect(native.call.mock.calls.every(([command]) => command === "ssh_log_read")).toBe(true);
    expect(native.call).toHaveBeenCalledTimes(2);
    await chooseMore("More log actions", "Remove source");
    expect(patch).toHaveBeenLastCalledWith({ logSources: [] });
    await act(async () => vi.advanceTimersByTimeAsync(2400));
    expect(native.call).toHaveBeenCalledTimes(2);
  } finally { confirm.mockRestore(); }
});

it("edits the source and copies the displayed entries from the log menu", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  native.call.mockResolvedValue({ cursor: { path: "/app/storage/logs/laravel.log", offset: 4, anchor: [] }, bytes: [...new TextEncoder().encode("live")], reset: false, skipped: false });
  await act(async () => root.render(<Harness/>));
  await click("Watch");
  await chooseMore("More log actions", "Copy displayed entries");
  expect(writeText).toHaveBeenCalledWith("live");
  await chooseMore("More log actions", "Edit source");
  expect(document.querySelector<HTMLInputElement>(".server-log-editor input")!.value).toBe("Laravel");
});
