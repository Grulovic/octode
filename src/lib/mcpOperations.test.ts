// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn() }));
vi.mock("./bridge", () => ({ invoke: native.invoke, listProjects: vi.fn().mockResolvedValue([]) }));
vi.mock("../components/ToolLayout", () => ({ confirmAction: native.confirm }));
import { runMcpOperation, type McpRequest } from "./mcpOperations";
import { createWorkspaceRuntime } from "./workspaceRegistry";
import { registerSearchDocument } from "./searchDocuments";
import { registerMcpState, redactMcp } from "./mcpState";
import type { ServerDocument } from "../toolTypes";
import { apiDocument, apiRequest, secret } from "./toolDefaults";
let cleanup: (() => void)[];
beforeEach(() => {
  vi.clearAllMocks(); cleanup = [];
  native.confirm.mockResolvedValue(true);
  native.invoke.mockImplementation(async (command: string) => command === "mcp_validate_request" ? false : null);
});
afterEach(() => cleanup.forEach((dispose) => dispose()));
const request = (action: string, args: Record<string, unknown> = {}, allowSecrets = false): McpRequest => ({ id: "operation", action, arguments: args, allowSecrets, expiresAt: Date.now() + 55_000 });
const commands = () => native.invoke.mock.calls.filter(([command]) => command !== "mcp_validate_request");

it("uses live API inheritance and credential references without saving drafts", async () => {
  const doc = apiDocument();
  const item = { ...apiRequest(), id: "request", auth: "inherit" as const };
  doc.requests.push(item);
  doc.environments.push({ id: "environment", name: "fixture", variables: [], headers: [], auth: "bearer", username: "", credential: { ...secret(), id: "sealed-reference", value: "", hasSecret: true } });
  cleanup.push(registerSearchDocument("project", "api", () => doc));
  await runMcpOperation(request("api_send", { projectId: "project", requestId: "request", environmentId: "environment" }), createWorkspaceRuntime(), vi.fn());
  expect(commands()).toEqual([["api_send", expect.objectContaining({ projectId: "project", request: expect.objectContaining({ auth: "bearer", credential: expect.objectContaining({ id: "sealed-reference" }) }) })]]);
  expect(item.auth).toBe("inherit");
});

it("blocks metadata writes, Code writes and SQL when live drafts would be affected", async () => {
  const runtime = createWorkspaceRuntime();
  runtime.register("project", { saveCode: vi.fn(), flushLayout: vi.fn(), hasUnsavedSettings: () => true, hasUnsavedCode: () => true });
  await expect(runMcpOperation(request("save_note", { note: {}, expectedNote: null }), runtime, vi.fn())).rejects.toThrow("drafts");
  await expect(runMcpOperation(request("save_file", {}), runtime, vi.fn())).rejects.toThrow("Code autosave");
  cleanup.push(registerMcpState("database:project", () => ({ sessionId: "session", pendingRows: true })));
  await expect(runMcpOperation(request("database_query", { id: "session", request: { sql: "SELECT 1" } }), runtime, vi.fn())).rejects.toThrow("grid edits");
  expect(commands()).toEqual([]);
});

it("rechecks access after review so revoked actions never execute", async () => {
  native.confirm.mockImplementation(async () => { native.invoke.mockRejectedValueOnce(new Error("MCP access was revoked")); return true; });
  await expect(runMcpOperation(request("git_action", { projectId: "project", root: "/fixture", request: { action: "push" } }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("revoked");
  expect(commands()).toEqual([]);
});

it("does not send expired or declined operations", async () => {
  await expect(runMcpOperation({ ...request("database_query"), expiresAt: 0 }, createWorkspaceRuntime(), vi.fn())).rejects.toThrow("expired");
  native.confirm.mockResolvedValue(false);
  await expect(runMcpOperation(request("sftp_mutate", { id: "session", action: "delete", path: "/fixture" }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("declined");
  expect(commands()).toEqual([]);
});

it("uses exact Note expectations and reconciles successful saves with live Notes", async () => {
  const note = { id: "fixture", title: "Fixture", text: "new", folderId: "" };
  const saved = vi.fn(); window.addEventListener("octode-mcp-note-saved", saved);
  try {
    native.invoke.mockImplementation(async (command) => command === "mcp_validate_request" ? false : note);
    await runMcpOperation(request("save_note", { note, expectedNote: null }), createWorkspaceRuntime(), vi.fn());
    expect(commands()).toEqual([["mcp_save_note", { note, expectedNote: null }]]);
    expect(saved).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("octode-mcp-note-saved", saved); }
});

it("keeps structured secrets hidden while preserving references and input objects", () => {
  const doc = { password: { id: "immutable-reference", secret: true, hasSecret: true, value: "private" }, items: [{ id: "vault-item", kind: "password", value: "password" }], headers: [{ name: "Authorization", value: "Bearer private" }], text: "user content" };
  expect(redactMcp(doc, false)).toEqual({ password: { id: "immutable-reference", secret: true, hasSecret: true, value: "" }, items: [{ id: "vault-item", kind: "password", value: "" }], headers: [{ name: "Authorization", value: "" }], text: "user content" });
  expect(doc.password.value).toBe("private"); expect(redactMcp(doc, true)).toBe(doc);
});

it("requires secret disclosure for Vault edits and checks saved tool baselines", async () => {
  await expect(runMcpOperation(request("save_vault", { document: {} }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("secret disclosure");
  native.invoke.mockImplementation(async (command) => command === "mcp_validate_request" ? false : { version: 1, requests: [], environments: [] });
  await expect(runMcpOperation(request("save_tool_document", { projectId: "project", tool: "api", expectedDocument: {}, document: {} }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("changed since");
  expect(commands().some(([command]) => command === "mcp_save_tool_document")).toBe(false);
});

it("exposes live log-source drafts without saving or connecting", async () => {
  const doc = { version: 1 as const, connections: [{ id: "server", logRoot: "/app", logSources: [{ id: "log", name: "Laravel", path: "/app/storage/logs/laravel-*.log" }] }] } as ServerDocument;
  cleanup.push(registerSearchDocument("project", "servers", () => doc));
  const result = await runMcpOperation(request("ssh_log_sources", { projectId: "project", connectionId: "server" }), createWorkspaceRuntime(), vi.fn());
  expect(result).toEqual({ connectionId: "server", root: "/app", sources: doc.connections[0].logSources });
  expect(commands()).toEqual([]);
});
it("returns readable bounded log output and passes cursors through MCP", async () => {
  const cursor = { path: "/app/log", offset: 12, anchor: [1] };
  native.invoke.mockImplementation(async command => command === "mcp_validate_request" ? false : { bytes: [...new TextEncoder().encode("ERROR fixture")], cursor, reset: true, skipped: false });
  const result = await runMcpOperation(request("ssh_log_read", { id: "session", path: "/app/log", cursor }), createWorkspaceRuntime(), vi.fn());
  expect(result).toEqual({ text: "ERROR fixture", cursor, reset: true, skipped: false });
  expect(commands()).toEqual([["ssh_log_read", { id: "session", path: "/app/log", cursor }]]);
});

it("names the active database connection when reviewing row changes without executing on Cancel", async () => {
  cleanup.push(registerMcpState("database:project", () => ({ sessionId: "session", connectionId: "fixture-db", pendingRows: false })));
  cleanup.push(registerSearchDocument("project", "database", () => ({ version: 1, connections: [{ id: "fixture-db", name: "Fixture SQLite", engine: "sqlite", file: "/tmp/fixture.sqlite" }], queries: [] }) as unknown as import("../toolTypes").DatabaseDocument));
  native.confirm.mockResolvedValue(false);
  await expect(runMcpOperation(request("database_apply_rows", { id: "session", request: { schema: "main", table: "users", changes: [{ kind: "delete", original: { id: "3" } }] } }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("declined");
  expect(native.confirm).toHaveBeenCalledWith(expect.stringContaining("Connection: Fixture SQLite (/tmp/fixture.sqlite)"), "Allow action");
  expect(native.confirm.mock.calls[0][0]).toContain("Table: main.users");
  expect(commands()).toEqual([]);
});

it("exposes global live Stickies even when filtering a project", async () => {
  const board = { notes: [], tags: [] };
  cleanup.push(registerMcpState("stickies", () => ({ board, dirty: true })));
  const result = await runMcpOperation(request("live_state", { projectId: "project" }), createWorkspaceRuntime(), vi.fn());
  expect(result).toMatchObject({ stickies: { board, dirty: true } });
  expect(commands()).toEqual([]);
});
it("saves Stickies through the baseline-checked command and notifies the live board", async () => {
  const board = { notes: [], tags: [] };
  const changed = vi.fn(); window.addEventListener("octode-mcp-stickies-saved", changed);
  try {
    await expect(runMcpOperation(request("save_stickies", { board }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("expected board");
    await runMcpOperation(request("save_stickies", { board, expected: null }), createWorkspaceRuntime(), vi.fn());
    expect(commands()).toEqual([["save_stickies", { board, expected: null }]]);
    expect((changed.mock.calls[0][0] as CustomEvent).detail).toEqual({ board, previous: null });
  } finally { window.removeEventListener("octode-mcp-stickies-saved", changed); }
});
it("blocks Stickies deletion on Cancel and all writes while drafts are open", async () => {
  const previous = { notes: [{ id: "note", title: "Keep", color: "yellow", items: [] }], tags: [] };
  const board = { notes: [], tags: [] };
  native.confirm.mockResolvedValue(false);
  await expect(runMcpOperation(request("save_stickies", { board, expected: previous }), createWorkspaceRuntime(), vi.fn())).rejects.toThrow("declined");
  expect(commands()).toEqual([]);
  const runtime = createWorkspaceRuntime();
  runtime.register("drafts", { saveCode: async () => true, flushLayout: async () => {}, hasUnsavedSettings: () => true });
  await expect(runMcpOperation(request("save_stickies", { board, expected: previous }), runtime, vi.fn())).rejects.toThrow("drafts");
  expect(commands()).toEqual([]);
});

it("redacts login item passwords from MCP reads", () => {
  expect(redactMcp({ kind: "login", username: "user", value: "private" }, false)).toEqual({ kind: "login", username: "user", value: "" });
});
