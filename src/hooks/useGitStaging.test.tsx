// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const harness = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../lib/bridge", () => ({ invoke: harness.invoke }));
import { useGitStaging } from "./useGitStaging";
import type { GitSnapshot } from "../devTypes";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let queue: ReturnType<typeof useGitStaging>;
let snapshot: GitSnapshot;
const busy = vi.fn(), error = vi.fn(), changed = vi.fn(async () => {}), before = vi.fn(async () => true);
function Harness() {
  queue = useGitStaging({ projectId: "p", root: "/qa", snapshot, beforeAction: before, onSnapshot: (value) => { snapshot = value; }, onBusy: busy, onError: error, onChanged: changed });
  return null;
}
beforeEach(async () => {
  vi.clearAllMocks();
  before.mockResolvedValue(true);
  snapshot = { branch: "main", head: "head", stagedRevision: "initial", entries: ["a.ts", "b.ts"].map((path) => ({ path, originalPath: null, index: " ", worktree: "M", conflict: false })), branches: ["main"], remotes: [], merging: false, history: [] };
  harness.invoke.mockImplementation(async (command) => { if (command === "git_snapshot") return snapshot; });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => { await act(async () => root.unmount()); });

it("responds immediately, accepts more clicks while Git waits, and serializes stage/unstage against verified revisions", async () => {
  let finish: () => void = () => {};
  let first = true;
  harness.invoke.mockImplementation(async (command, args) => {
    if (command === "git_snapshot") return snapshot;
    if (first) { first = false; await new Promise<void>((resolve) => { finish = resolve; }); }
    const staged = args.request.action === "stage-many";
    snapshot = { ...snapshot, stagedRevision: staged ? "staged" : "unstaged", entries: snapshot.entries.map((entry) => args.request.paths.includes(entry.path) ? { ...entry, index: staged ? "M" : " ", worktree: staged ? " " : "M" } : entry) };
  });
  await act(async () => queue.enqueue(["a.ts"], true));
  expect(queue.pending.get("a.ts")?.staged).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(true);
  await act(async () => { queue.enqueue(["a.ts"], false); queue.enqueue(["b.ts"], true); });
  expect(queue.pending.get("a.ts")?.staged).toBe(false);
  expect(queue.pending.get("b.ts")?.staged).toBe(true);
  expect(harness.invoke.mock.calls.filter(([command]) => command === "git_action")).toHaveLength(1);
  await act(async () => finish());
  const writes = harness.invoke.mock.calls.filter(([command]) => command === "git_action").map(([, args]) => args.request);
  expect(writes.map((write) => [write.action, write.paths])).toEqual([["stage-many", ["a.ts"]], ["unstage-many", ["a.ts"]], ["stage-many", ["b.ts"]]]);
  expect(writes[1].expectedStaged).toBe("staged");
  expect(writes[2].expectedStaged).toBe("unstaged");
  expect(queue.pending.size).toBe(0);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(changed).toHaveBeenCalledOnce();
});

it("rolls back pending feedback and refreshes actual Git state after a failure", async () => {
  harness.invoke.mockImplementation(async (command) => {
    if (command === "git_action") throw new Error("The index changed");
    return snapshot;
  });
  await act(async () => queue.enqueue(["a.ts", "b.ts"], true));
  expect(error).toHaveBeenCalledWith("The index changed");
  expect(queue.pending.size).toBe(0);
  expect(snapshot.entries.every((entry) => entry.index === " ")).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(false);
});

it("preserves failed Code saves and stops queued writes if the branch changes", async () => {
  before.mockResolvedValueOnce(false);
  await act(async () => queue.enqueue(["a.ts"], true));
  expect(harness.invoke.mock.calls.filter(([command]) => command === "git_action")).toHaveLength(0);
  expect(error).toHaveBeenCalledWith(expect.stringContaining("Save or resolve"));
  harness.invoke.mockImplementation(async (command) => {
    if (command === "git_snapshot") return { ...snapshot, branch: "other" };
  });
  await act(async () => queue.enqueue(["a.ts"], true));
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining("branch changed"));
  expect(queue.pending.size).toBe(0);
});
