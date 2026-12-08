// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { useToolDocument } from "./useToolDocument";
import * as bridge from "../lib/toolsBridge";
import { apiDocument, apiRequest } from "../lib/toolDefaults";
import { previewProject } from "../lib/bridge";
import { waitForPendingToolSaves } from "../lib/toolSaves";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let hook: ReturnType<typeof useToolDocument<ReturnType<typeof apiDocument>>>;
const error = vi.fn();
const dirty = vi.fn();
function Harness() {
  hook = useToolDocument(previewProject, "api", apiDocument, error, dirty);
  return (
    <span>{hook.loading ? "loading" : hook.dirty ? "pending" : "saved"}</span>
  );
}
beforeEach(() => {
  document.body.innerHTML = '<div id="test"></div>';
  root = createRoot(document.getElementById("test")!);
  vi.spyOn(bridge, "loadTool").mockResolvedValue(apiDocument());
  error.mockClear();
  dirty.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it("adopts an MCP save in a clean tool view and preserves concurrent local edits", async () => {
  const original = apiDocument();
  original.requests = [{ ...apiRequest(), name: "Original" }];
  vi.mocked(bridge.loadTool).mockResolvedValue(original);
  await act(async () => root.render(<Harness />));
  // A loaded document can be equal to, but a different object from, the saved baseline.
  await act(async () => hook.setDocument(structuredClone(original)));
  const remote = { ...original, requests: [{ ...original.requests[0], name: "Codex saved" }] };
  await act(async () => window.dispatchEvent(new CustomEvent("octode-mcp-tool-saved", {
    detail: { projectId: previewProject.id, tool: "api", document: remote },
  })));
  expect(hook.document.requests[0].name).toBe("Codex saved");
  expect(hook.dirty).toBe(false);
  await act(async () => hook.setDocument({ ...remote, requests: [{ ...remote.requests[0], name: "Local draft" }] }));
  await act(async () => window.dispatchEvent(new CustomEvent("octode-mcp-tool-saved", {
    detail: { projectId: previewProject.id, tool: "api", document: { ...remote, requests: [{ ...remote.requests[0], name: "Another save" }] } },
  })));
  expect(hook.document.requests[0].name).toBe("Local draft");
  expect(hook.dirty).toBe(true);
});
it("saves only the clicked snapshot and keeps edits made during Save unsaved", async () => {
  const persisted: unknown[] = [];
  let release: (value: any) => void = () => {};
  const writer = vi
    .spyOn(bridge, "saveTool")
    .mockImplementation(async (_project, _tool, doc) => {
      persisted.push(structuredClone(doc));
      if (persisted.length === 1)
        return new Promise((resolve) => {
          release = resolve;
        });
      return structuredClone(doc);
    });
  await act(async () => root.render(<Harness />));
  const request = apiRequest();
  request.name = "first";
  await act(async () =>
    hook.setDocument((previous) => ({ ...previous, requests: [request] })),
  );
  let flushing: Promise<boolean>;
  await act(async () => {
    flushing = hook.save();
  });
  await act(async () =>
    hook.setDocument((previous) => ({
      ...previous,
      requests: previous.requests.map((item) => ({ ...item, name: "latest" })),
    })),
  );
  expect(writer).toHaveBeenCalledTimes(1);
  await act(async () => {
    release(structuredClone(persisted[0]));
    expect(await flushing!).toBe(true);
  });
  expect(writer).toHaveBeenCalledTimes(1);
  expect(hook.dirty).toBe(true);
  await act(async () => expect(await hook.save()).toBe(true));
  expect(writer).toHaveBeenCalledTimes(2);
  expect((persisted[1] as any).requests[0].name).toBe("latest");
  expect(hook.dirty).toBe(false);
});
it("retains failed settings, reports failure and retries without claiming they were saved", async () => {
  const writer = vi
    .spyOn(bridge, "saveTool")
    .mockRejectedValue(new Error("disk full"));
  await act(async () => root.render(<Harness />));
  await act(async () =>
    hook.setDocument((previous) => ({ ...previous, requests: [apiRequest()] })),
  );
  await act(async () => expect(await hook.save()).toBe(false));
  expect(hook.dirty).toBe(true);
  expect(error).toHaveBeenCalled();
  writer.mockImplementation(async (_p, _t, doc) => structuredClone(doc));
  await act(async () => expect(await hook.save()).toBe(true));
  expect(hook.dirty).toBe(false);
});
it("never writes on a typing pause, blur, leaving, or unmount and refuses to overwrite after load failure", async () => {
  vi.useFakeTimers();
  const writer = vi
    .spyOn(bridge, "saveTool")
    .mockImplementation(async (_p, _t, doc) => structuredClone(doc));
  await act(async () => root.render(<Harness />));
  await act(async () =>
    hook.setDocument((previous) => ({ ...previous, requests: [apiRequest()] })),
  );
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await waitForPendingToolSaves()).toBe(true);
  });
  expect(writer).not.toHaveBeenCalled();
  expect(hook.dirty).toBe(true);
  await act(async () => root.unmount());
  expect(writer).not.toHaveBeenCalled();
  root = createRoot(document.getElementById("test")!);
  vi.mocked(bridge.loadTool).mockRejectedValue(new Error("unreadable"));
  await act(async () => root.render(<Harness />));
  await act(async () => expect(await hook.save()).toBe(false));
  expect(writer).not.toHaveBeenCalled();
});

it("acknowledges a sealed password even when another field changes during Save", async () => {
  let release: (value: any) => void = () => {};
  vi.spyOn(bridge, "saveTool").mockImplementation(async () => new Promise((resolve) => { release = resolve; }));
  await act(async () => root.render(<Harness />));
  const request = apiRequest();
  request.credential.value = "test-only-password";
  await act(async () => hook.setDocument((previous) => ({ ...previous, requests: [request] })));
  const snapshot = structuredClone(hook.document);
  let pending: Promise<boolean>;
  await act(async () => { pending = hook.save(); });
  await act(async () => hook.setDocument((previous) => ({
    ...previous, requests: previous.requests.map((item) => ({...item, name: "New name while saving"})),
  })));
  const saved = structuredClone(snapshot);
  saved.requests[0].credential = { id:"saved-reference", value:"", secret:true, hasSecret:true };
  await act(async () => { release(saved); expect(await pending!).toBe(true); });
  expect(hook.document.requests[0].credential).toEqual(saved.requests[0].credential);
  expect(hook.document.requests[0].name).toBe("New name while saving");
  expect(hook.dirty).toBe(true);
});

it("saves API ordering from the saved baseline without persisting edited request fields", async () => {
  const a = { ...apiRequest(), name: "A" }, b = { ...apiRequest(), name: "B" };
  vi.mocked(bridge.loadTool).mockResolvedValue({ ...apiDocument(), requests: [a, b] });
  const writer = vi.spyOn(bridge, "saveTool").mockImplementation(async (_project, _tool, document) => structuredClone(document));
  await act(async () => root.render(<Harness />));
  await act(async () => hook.setDocument((previous) => ({ ...previous, requests: [{ ...b, body: "unsaved body", url: "https://draft.invalid" }, a] })));
  await act(async () => expect(await hook.savePartial((saved) => ({ ...saved, requests: [saved.requests[1], saved.requests[0]] }))).toBe(true));
  const sent = writer.mock.calls[0][2] as ReturnType<typeof apiDocument>;
  expect(sent.requests.map((request) => request.name)).toEqual(["B", "A"]);
  expect(sent.requests[0].body).toBe(b.body);
  expect(sent.requests[0].url).toBe(b.url);
  expect(hook.document.requests[0].body).toBe("unsaved body");
  expect(hook.document.requests[0].url).toBe("https://draft.invalid");
  expect(hook.savedDocument.requests[0].body).toBe(b.body);
  expect(hook.dirty).toBe(true);
});

it("waits for every queued layout save and keeps request edits made during those saves", async () => {
  const a = { ...apiRequest(), name: "A" }, b = { ...apiRequest(), name: "B" };
  vi.mocked(bridge.loadTool).mockResolvedValue({ ...apiDocument(), requests: [a, b] });
  const releases: (() => void)[] = [];
  const writer = vi.spyOn(bridge, "saveTool").mockImplementation(async (_project, _tool, document) => new Promise((resolve) => releases.push(() => resolve(structuredClone(document)))));
  await act(async () => root.render(<Harness />));
  let first!: Promise<boolean>, second!: Promise<boolean>, flush!: Promise<boolean>;
  await act(async () => {
    hook.setDocument((previous) => ({ ...previous, requests: [b, { ...a, body: "unsaved" }] }));
    first = hook.savePartial((saved) => ({ ...saved, requests: [...saved.requests].reverse() }));
    second = hook.savePartial((saved) => ({ ...saved, requests: [...saved.requests].reverse() }));
    flush = waitForPendingToolSaves();
  });
  expect(writer).toHaveBeenCalledTimes(1);
  await act(async () => { releases[0](); expect(await first).toBe(true); });
  expect(writer).toHaveBeenCalledTimes(2);
  await act(async () => { releases[1](); expect(await second).toBe(true); expect(await flush).toBe(true); });
  expect(hook.savedDocument.requests.map((request) => request.name)).toEqual(["A", "B"]);
  expect(hook.document.requests.find((request) => request.id === a.id)?.body).toBe("unsaved");
});

it("keeps live drafts when project metadata and fallback callback identities change", async () => {
  function Scope({ name }: { name: string }) {
    hook = useToolDocument({ ...previewProject, name }, "api", () => apiDocument(), error, dirty);
    return null;
  }
  await act(async () => root.render(<Scope name="Before" />));
  await act(async () => hook.setDocument(previous => ({ ...previous, requests: [{ ...apiRequest(), name: "Keep draft" }] })));
  await act(async () => root.render(<Scope name="Renamed" />));
  expect(bridge.loadTool).toHaveBeenCalledTimes(1);
  expect(hook.document.requests[0].name).toBe("Keep draft");
  expect(hook.dirty).toBe(true);
});

it("does not publish a clean transition between dirty edits and ignores an old scope's save result", async () => {
  function Scope({ id }: { id: string }) { hook = useToolDocument({ ...previewProject, id }, "api", apiDocument, error, dirty); return null; }
  let finish!: (value: any) => void;
  vi.spyOn(bridge, "saveTool").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<Scope id="first" />));
  await act(async () => hook.setDocument(previous => ({ ...previous, requests: [apiRequest()] })));
  dirty.mockClear();
  await act(async () => hook.setDocument(previous => ({ ...previous, requests: previous.requests.map(request => ({ ...request, name: "Still dirty" })) })));
  expect(dirty.mock.calls.some(([value]) => value === false)).toBe(false);
  const snapshot = hook.document;
  let pending!: Promise<boolean>;
  await act(async () => { pending = hook.save(); });
  await act(async () => root.render(<Scope id="second" />));
  expect(hook.document.requests).toEqual([]);
  await act(async () => { finish(snapshot); expect(await pending).toBe(true); });
  expect(hook.document.requests).toEqual([]);
  expect(hook.dirty).toBe(false);
  expect(hook.saving).toBe(false);
});
