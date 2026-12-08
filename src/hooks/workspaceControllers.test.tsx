// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useApiExecution } from "./useApiExecution";
import { useDatabaseBrowser } from "./useDatabaseBrowser";
import { useGitHistory } from "./useGitHistory";
import { callTool, callNative } from "../lib/nativeCommands";
import type { ApiRequest, ApiResponse, DbResult } from "../toolTypes";
import type { GitSnapshot } from "../devTypes";
vi.mock("../lib/nativeCommands", () => ({ callTool: vi.fn(), callNative: vi.fn() }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => vi.resetAllMocks());
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const response: ApiResponse = { status: 200, statusText: "OK", headers: [], body: "ok", bytes: 2, elapsedMs: 1, truncated: false, contentType: "text/plain", binary: false };
it("API sends once, preserves the clicked request and ignores errors from a departed project", async () => {
  const request: ApiRequest = { id: "request", name: "First", folderId: "", method: "GET", url: "https://example.invalid", headers: [], params: [], bodyMode: "none", body: "", form: [], auth: "none", username: "", credential: { id: "secret", value: "", secret: true }, timeoutSeconds: 30 };
  let state!: ReturnType<typeof useApiExecution>;
  function Harness({ project, name = "First" }: { project: string; name?: string }) { state = useApiExecution(project, { ...request, name }, undefined); return null; }
  const root = createRoot(document.createElement("div"));
  const pending = deferred<ApiResponse>();
  vi.mocked(callTool).mockImplementation(((command: string) => command === "api_send" ? pending.promise : Promise.resolve()) as typeof callTool);
  try {
    await act(async () => root.render(<Harness project="a" />));
    let sending!: Promise<void>;
    await act(async () => { sending = state.send(); void state.send(); });
    expect(vi.mocked(callTool).mock.calls.filter(([name]) => name === "api_send")).toHaveLength(1);
    await act(async () => root.render(<Harness project="a" name="Edited" />));
    await act(async () => { pending.resolve(response); await sending; });
    expect(state.history[0].name).toBe("First"); expect(state.responses.request).toEqual(response);
    const obsolete = deferred<ApiResponse>();
    vi.mocked(callTool).mockImplementation(((command: string) => command === "api_send" ? obsolete.promise : Promise.resolve()) as typeof callTool);
    await act(async () => { sending = state.send(); });
    await act(async () => root.render(<Harness project="b" />));
    expect(callTool).toHaveBeenCalledWith("cancel_operation", expect.objectContaining({ operationId: expect.any(String) }));
    await act(async () => { obsolete.reject(new Error("old project failed")); await sending; });
    expect(state.history).toEqual([]); expect(state.requestError).toBe(""); expect(state.running).toBe(false);
  } finally { await act(async () => root.unmount()); }
});
it("database rows survive metadata denial and obsolete table results never replace the current browse", async () => {
  let state!: ReturnType<typeof useDatabaseBrowser>;
  function Harness() { state = useDatabaseBrowser(); return null; }
  const root = createRoot(document.createElement("div"));
  const older = deferred<DbResult>();
  const rows: DbResult = { columns: [], rows: [], rowsAffected: 0, elapsedMs: 1, truncated: false };
  vi.mocked(callTool).mockImplementation(((command: string, args: { request?: { table: string } }) => command === "database_metadata" ? Promise.reject(new Error("denied")) : args.request?.table === "old" ? older.promise : Promise.resolve(rows)) as typeof callTool);
  const options = { filter: "", sort: "", descending: false, page: 0 };
  try {
    await act(async () => root.render(<Harness />));
    let obsolete!: Promise<DbResult | undefined>, result: DbResult | undefined;
    await act(async () => { obsolete = state.load("session", { schema: "main", name: "old" }, options, false); });
    await act(async () => { result = await state.load("session", { schema: "main", name: "new" }, options, false); });
    expect(result).toEqual(rows); expect(state.metadataError).toContain("denied"); expect(state.browseError).toBe("");
    await act(async () => { older.resolve({ ...rows, rowsAffected: 99 }); expect(await obsolete).toBeUndefined(); });
    expect(state.loadingRows).toBe(false);
  } finally { await act(async () => root.unmount()); }
});
it("Git history rejects results for a replaced HEAD", async () => {
  let state!: ReturnType<typeof useGitHistory>;
  function Harness({ head }: { head: string }) { state = useGitHistory("project", "/repo", { head, history: [] } as unknown as GitSnapshot, async (_, job) => job()); return null; }
  const root = createRoot(document.createElement("div")), pending = deferred<{ commits: []; hasMore: boolean }>();
  vi.mocked(callNative).mockReturnValue(pending.promise);
  try {
    await act(async () => root.render(<Harness head="first" />));
    let loading!: Promise<void>;
    await act(async () => { loading = state.loadHistory("search"); });
    await act(async () => root.render(<Harness head="next" />));
    await act(async () => { pending.resolve({ commits: [], hasMore: true }); await loading; });
    expect(state.historyView).toBeNull();
  } finally { await act(async () => root.unmount()); }
});
