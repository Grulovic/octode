// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>) => {}),
  listen: vi.fn(),
  handlers: new Set<(event: { payload: unknown }) => void>(),
}));
vi.mock("./bridge", () => ({ desktop: true, invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
import { directoryChanged, openFilesChanged, watchProjectFiles, type FileChanges } from "./fileNotifications";
const project = { id: "notifications", name: "Notifications", roots: ["/repo"], updatedAt: 0 };
const stops: (() => void)[] = [];
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const event = (paths: string[], extra: Partial<FileChanges> = {}): FileChanges => ({ paths, rescan: false, gitChanged: true, branchChanged: false, ...extra });
const setup = () => {
  vi.useFakeTimers();
  mocks.invoke.mockReset().mockResolvedValue(undefined);
  mocks.listen.mockImplementation(async (_name, handler) => {
    mocks.handlers.add(handler);
    return () => mocks.handlers.delete(handler);
  });
};
afterEach(async () => {
  stops.splice(0).forEach((stop) => stop());
  await settle();
  mocks.handlers.clear();
  vi.useRealTimers();
});

it("shares one native watcher, stays idle without changes, and stops only after the last subscriber leaves", async () => {
  setup();
  const first = vi.fn(), second = vi.fn();
  const stopFirst = watchProjectFiles(project, first);
  stops.push(stopFirst, watchProjectFiles(project, second));
  await settle();
  const starts = mocks.invoke.mock.calls.filter(([command]) => command === "watch_project_files");
  expect(starts).toHaveLength(1);
  first.mockClear(); second.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(first).not.toHaveBeenCalled();
  const args = starts[0][1] as unknown as { subscriptionId: string };
  for (const callback of mocks.handlers) callback({ payload: { ...event(["/repo/a.ts"]), subscriptionId: args.subscriptionId } });
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  stopFirst();
  await settle();
  expect(mocks.invoke.mock.calls.filter(([command]) => command === "unwatch_project_files")).toHaveLength(0);
  stops.splice(0).forEach((stop) => stop());
  await settle();
  expect(mocks.invoke.mock.calls.filter(([command]) => command === "unwatch_project_files")).toHaveLength(1);
});

it("cleans up a subscription released during asynchronous registration", async () => {
  setup();
  let resolve!: () => void;
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "watch_project_files") await new Promise<void>((done) => { resolve = done; });
  });
  const callback = vi.fn();
  const stop = watchProjectFiles(project, callback);
  await settle();
  stop(); resolve();
  await settle();
  expect(callback).not.toHaveBeenCalled();
  expect(mocks.handlers.size).toBe(0);
  expect(mocks.invoke.mock.calls.filter(([command]) => command === "unwatch_project_files")).toHaveLength(1);
});

it("uses one slower fallback only after native watching fails", async () => {
  setup();
  mocks.invoke.mockRejectedValue(new Error("watch unavailable"));
  const callback = vi.fn();
  stops.push(watchProjectFiles(project, callback));
  await settle(); callback.mockClear();
  await vi.advanceTimersByTimeAsync(9_999);
  expect(callback).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(callback).toHaveBeenCalledWith(expect.objectContaining({ rescan: true }));
});

it("refreshes affected directories and open files without confusing neighboring path prefixes", () => {
  expect(directoryChanged(event(["/repo/src/a.ts"]), "/repo/src")).toBe(true);
  expect(directoryChanged(event(["/repo/src/a.ts"]), "/repo")).toBe(false);
  expect(directoryChanged(event(["/repo/src"]), "/repo/src/nested")).toBe(true);
  expect(directoryChanged(event(["/repo/src-other/a.ts"]), "/repo/src")).toBe(false);
  expect(openFilesChanged(event(["/repo/src"]), ["/repo/src/a.ts"])).toBe(true);
  expect(openFilesChanged(event(["/repo/src-other"]), ["/repo/src/a.ts"])).toBe(false);
  expect(openFilesChanged(event([], { rescan: true }), ["/repo/src/a.ts"])).toBe(true);
});
