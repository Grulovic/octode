import { requireNativeCommand } from "./nativeCommands";
import type { StickyBoard } from "./stickies";
import { mcpReviewMessage } from "./mcpReview";
import { Channel } from "@tauri-apps/api/core";
import { invoke as nativeInvoke, listProjects } from "./bridge";
import { searchDocument } from "./searchDocuments";
import { notesForBackup, type Note } from "./notes";
import { credentialsChanged, vaultsForBackup, type VaultDocument } from "./vaults";
import { requestWithEnvironment } from "./apiAuthorization";
import { mcpLaunchTerminal, mcpTerminal, mcpTerminals, readMcpState, redactMcp } from "./mcpState";
import { confirmAction } from "../components/ToolLayout";
import type { WorkspaceRuntime } from "./workspaceRegistry";
import type { Project } from "../types";
import type { ApiDocument, DatabaseDocument, ServerDocument, SavedTool, ToolDocument } from "../toolTypes";

export interface McpRequest { id: string; action: string; arguments: Record<string, unknown>; allowSecrets: boolean; expiresAt: number }
const streams = new Map<string, { text: string; exited: boolean; sessionId: string }>();
const sessionContexts = new Map<string, { projectId: string; connection: string }>();
const ownedSsh = new Set<string>();
const sshShells = new Set<string>();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const metadataWrites = new Set(["save_stickies", "save_tool_document", "save_note", "delete_note", "save_vault", "delete_vault"]);
const codeWrites = new Set(["save_file", "file_action", "git_action"]);

export async function runMcpOperation(request: McpRequest, runtime: WorkspaceRuntime, openProject: (project: Project) => void): Promise<unknown> {
  const { action, allowSecrets } = request;
  const args = structuredClone(request.arguments);
  const string = (key: string) => { const value = args[key]; if (typeof value !== "string" || !value) throw new Error(`Missing ${key}`); return value; };
  const check = () => {
    if (Date.now() > request.expiresAt) throw new Error("MCP request expired before execution. Nothing was started.");
    if (metadataWrites.has(action) && runtime.hasUnsavedSettings()) throw new Error("Save or discard open Stickies, tool, Note, Vault and row drafts before changing saved metadata through MCP.");
    if (codeWrites.has(action) && runtime.hasUnsavedCode()) throw new Error("Wait for Code autosave or resolve failed saves/conflicts before changing files through MCP.");
    if (action.startsWith("database_") && !["database_connected", "database_metadata", "database_row_plan"].includes(action)) {
      const states = readMcpState();
      if (Object.entries(states).some(([key, value]) => key.startsWith("database:") && !!(value as { pendingRows?: boolean }).pendingRows)) throw new Error("Apply or discard pending database grid edits before using MCP database operations.");
    }
  };
  check();
  const authorize = async () => {
    check();
    const currentSecrets = await nativeInvoke<boolean>("mcp_validate_request", { id: request.id });
    if (allowSecrets && !currentSecrets) throw new Error("Secret disclosure was disabled during this request. Read it again with the current access settings.");
    check();
  };
  const invoke = async <T = unknown>(command: string, arguments_: Record<string, unknown>): Promise<T> => {
    await authorize();
    return nativeInvoke<T>(requireNativeCommand(command), arguments_);
  };
  await authorize();
  const source = async <T extends ToolDocument>(tool: SavedTool) => {
    const projectId = string("projectId");
    return structuredClone((searchDocument(projectId, tool) ?? await invoke<T>("load_tool_document", { projectId, tool }))) as T | null;
  };
  const review = async (message: string) => {
    if (!(await confirmAction(message, "Allow action"))) throw new Error("Action declined in Octode. Nothing was started.");
    check();
  };
  const emit = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }));
  let result: unknown;
  if (action === "live_state") {
    const projectId = typeof args.projectId === "string" ? args.projectId : undefined;
    result = { stickies: readMcpState().stickies ?? null, workspaces: readMcpState(projectId), notes: notesForBackup(), vaultDrafts: vaultsForBackup([], true), tools: projectId ? Object.fromEntries((["api", "servers", "database"] as const).map((tool) => [tool, searchDocument(projectId, tool) ?? null])) : null, terminals: mcpTerminals().filter((item) => !projectId || item.projectId === projectId) };
  } else if (action === "open_project") {
    const project = (await listProjects()).find((item) => item.id === string("projectId"));
    if (!project) throw new Error("Project not found");
    check(); openProject(project); result = { opened: project.id };
  } else if (action === "terminal_list") result = mcpTerminals();
  else if (action === "terminal_read") result = { output: mcpTerminal(string("tabId")).read(Math.min(1000, Math.max(1, Number(args.maxLines) || 200))) };
  else if (action === "terminal_input") { await mcpTerminal(string("tabId")).input(string("data")); result = { sent: true }; }
  else if (action === "terminal_launch") {
    mcpLaunchTerminal(string("projectId"), string("root"), typeof args.command === "string" ? args.command : "");
    result = { launched: true, next: "Use terminal_list to find the new tab after its shell starts." };
  } else if (action === "stream_read") {
    const stream = streams.get(string("streamId")); if (!stream) throw new Error("MCP stream not found");
    result = { ...stream };
  } else if (action === "api_send") {
    const doc = await source<ApiDocument>("api");
    const apiRequest = doc?.requests.find((item) => item.id === string("requestId"));
    if (!apiRequest) throw new Error("API request not found in the live or saved collection");
    const environment = doc?.environments.find((item) => item.id === args.environmentId);
    if (args.environmentId && !environment) throw new Error("API environment not found");
    check();
    result = await invoke("api_send", { projectId: string("projectId"), operationId: request.id, request: requestWithEnvironment(apiRequest, environment), environment: environment?.variables ?? [] });
  } else if (["database_connect", "ssh_connect", "ssh_fingerprint"].includes(action)) {
    const doc = action === "database_connect" ? await source<DatabaseDocument>("database") : await source<ServerDocument>("servers");
    const connection = doc?.connections.find((item) => item.id === string("connectionId"));
    if (!connection) throw new Error("Connection not found in live or saved settings");
    if (action === "ssh_connect" && "fingerprint" in connection && !connection.fingerprint) {
      const fingerprint = await invoke<string>("ssh_fingerprint", { projectId: string("projectId"), connection });
      await review(`Connect Codex to SSH host ${connection.host}:${connection.port}?\n\nVerify fingerprint:\n${fingerprint}`);
      connection.fingerprint = fingerprint;
    }
    check();
    result = await invoke(action, { projectId: string("projectId"), connection, sshSession: args.sshSession ?? null });
    if (["ssh_connect", "database_connect"].includes(action) && typeof result === "string") {
      const address = "engine" in connection && connection.engine === "sqlite" ? connection.file : `${connection.host}:${connection.port}`;
      sessionContexts.set(result, { projectId: string("projectId"), connection: `${connection.name} (${address})` });
    }
    if (action === "ssh_connect" && typeof result === "string") ownedSsh.add(result);
  } else if (action === "ssh_log_sources") {
    const doc = await source<ServerDocument>("servers");
    const connection = doc?.connections.find(item => item.id === string("connectionId"));
    if (!connection) throw new Error("Server connection not found");
    result = { connectionId: connection.id, root: connection.logRoot ?? "", sources: connection.logSources ?? [] };
  } else if (action === "ssh_log_read") {
    const chunk = await invoke<{ bytes: number[]; cursor: unknown; reset: boolean; skipped: boolean }>(action, { id: string("id"), path: string("path"), cursor: args.cursor ?? null });
    result = { text: new TextDecoder().decode(new Uint8Array(chunk.bytes)), cursor: chunk.cursor, reset: chunk.reset, skipped: chunk.skipped };
  } else if (action === "ssh_log_discover") {
    result = await invoke(action, { id: string("id"), root: typeof args.root === "string" ? args.root : "" });
  } else if (action === "ssh_shell") {
    const id = string("id");
    if (!ownedSsh.has(id)) throw new Error("Open a separate SSH connection through MCP before starting an MCP shell. Existing interactive shells are preserved.");
    if (streams.size >= 32) throw new Error("Close unused MCP SSH connections before opening more streams.");
    if (sshShells.has(id)) throw new Error("This MCP SSH session already has a shell");
    const streamId = crypto.randomUUID();
    const stream = { text: "", exited: false, sessionId: id }; streams.set(streamId, stream);
    const output = new Channel<{ event: string; data: number[] | string }>();
    const decoder = new TextDecoder();
    output.onmessage = (message) => {
      if (message.event === "data" && Array.isArray(message.data)) {
        stream.text = (stream.text + decoder.decode(new Uint8Array(message.data), { stream: true })).slice(-256 * 1024);
        void nativeInvoke("ssh_ack", { id, bytes: message.data.length }).catch(() => {});
      }
      else stream.exited = true;
    };
    try {
      await invoke("ssh_shell", { id, shellKey: streamId, cols: Number(args.cols) || 100, rows: Number(args.rows) || 30, output });
      sshShells.add(id); result = { streamId };
    } catch (error) { streams.delete(streamId); throw error; }
  } else if (action === "ssh_write") {
    if (!sshShells.has(string("id"))) throw new Error("Only MCP-opened SSH shells accept MCP input");
    result = await invoke(action, args);
  } else if (action === "save_stickies") {
    if (!Object.hasOwn(args, "expected")) throw new Error("Read load_stickies and supply the exact expected board, or null when none is saved");
    const previous = args.expected as StickyBoard | null, next = args.board as StickyBoard;
    if (!next || !Array.isArray(next.notes) || !Array.isArray(next.tags)) throw new Error("Supply a complete Stickies board");
    const deleted = previous?.notes.some(note => !next.notes.some(n => n.id === note.id) || note.items.some(item => !next.notes.some(n => n.items.some(i => i.id === item.id)))) || previous?.tags.some(tag => !next.tags.some(t => t.id === tag.id));
    if (deleted) await review("Codex is asking to delete Stickies notes, list items or custom tags from the board. This cannot be undone. Allow this board update?");
    result = await invoke("save_stickies", args);
    emit("octode-mcp-stickies-saved", { board: next, previous });
  } else if (action === "save_note" || action === "delete_note") {
    if (!Object.hasOwn(args, "expectedNote")) throw new Error("Read the saved Note and supply expectedNote, or null for a new Note");
    if (action === "delete_note") await review(`Codex is asking to permanently delete Note “${(args.expectedNote as Note | undefined)?.title || string("id")}”.\n\nThis cannot be undone. Choose Allow action to delete it, or Cancel to keep it.`);
    const previous = args.expectedNote as Note | undefined;
    result = await invoke(action === "save_note" ? "mcp_save_note" : "mcp_delete_note", args);
    emit("octode-mcp-note-saved", action === "save_note" ? { note: result, previous } : { deleted: args.id, previous });
  } else if (action === "save_vault" || action === "delete_vault") {
    if (!allowSecrets) throw new Error("Enable secret disclosure before editing Vault through MCP so hidden password values cannot be overwritten");
    const id = action === "delete_vault" ? string("id") : (args.document as VaultDocument)?.id;
    if (!id) throw new Error("Missing vault ID");
    const previous = typeof args.expected === "string" && args.expected ? await invoke<VaultDocument>("load_vault", { id }) : undefined;
    if (action === "delete_vault") await review(`Permanently delete vault ${previous?.name ?? id} and all its items?`);
    check(); result = await invoke(action, args);
    emit("octode-mcp-vault-saved", action === "save_vault" ? { document: result, previous } : { deleted: id, previous });
  } else if (action === "save_tool_document") {
    if (!Object.hasOwn(args, "expectedDocument")) throw new Error("Supply the exact expected saved document before saving settings");
    const saved = await invoke("load_tool_document", { projectId: args.projectId, tool: args.tool });
    if (!allowSecrets && !same(saved, redactMcp(saved, false))) throw new Error("Enable secret disclosure before saving settings containing hidden plaintext credentials");
    if (!same(redactMcp(saved, allowSecrets), args.expectedDocument)) throw new Error("Tool settings changed since they were read. Read the saved document again.");
    check(); result = await invoke("mcp_save_tool_document", args);
    emit("octode-mcp-tool-saved", { projectId: args.projectId, tool: args.tool, document: result });
    if (typeof args.projectId === "string" && ["servers", "database"].includes(String(args.tool))) credentialsChanged(args.projectId);
  } else {
    if (["sftp_mutate", "sftp_transfer", "database_apply_rows", "git_action"].includes(action)) {
      const projects = await listProjects();
      let projectId = typeof args.projectId === "string" ? args.projectId : "";
      let connectionLabel = "";
      if (typeof args.id === "string") {
        const known = sessionContexts.get(args.id);
        if (known) { projectId = known.projectId; connectionLabel = known.connection; }
        else {
          for (const [key, value] of Object.entries(readMcpState())) {
            const state = value as { sessionId?: string; connectionId?: string; sessions?: Record<string, string> };
            const database = action === "database_apply_rows";
            if (!key.startsWith(database ? "database:" : "servers:")) continue;
            const connectionId = database && state.sessionId === args.id ? state.connectionId
              : !database ? Object.entries(state.sessions ?? {}).find(([, id]) => id === args.id)?.[0] : undefined;
            if (!connectionId) continue;
            projectId = key.slice(key.indexOf(":") + 1);
            const tool = database ? "database" : "servers";
            const doc = (searchDocument(projectId, tool) ?? await invoke<DatabaseDocument | ServerDocument>("load_tool_document", { projectId, tool })) as DatabaseDocument | ServerDocument | null;
            const connection = doc?.connections.find(item => item.id === connectionId);
            if (connection) connectionLabel = `${connection.name} (${"engine" in connection && connection.engine === "sqlite" ? connection.file : `${connection.host}:${connection.port}`})`;
            break;
          }
        }
      }
      const project = projects.find(item => item.id === projectId);
      const context = [projectId ? `Project: ${project?.name ?? projectId}` : "", connectionLabel ? `Connection: ${connectionLabel}` : typeof args.id === "string" ? `Connection session: ${args.id}` : ""].filter(Boolean).join("\n");
      await review(mcpReviewMessage(action, args, context));
    }
    if (action === "file_action" && (args.request as { action?: string })?.action === "delete") await review(`Move ${(args.request as { path?: string }).path} to the system Trash?`);
    if (action === "database_query") args.request = { ...(args.request as object), operationId: request.id };
    if (action === "sftp_transfer") {
      const progress = new Channel(); progress.onmessage = () => {};
      args.progress = progress; args.request = { ...(args.request as object), operationId: request.id };
    }
    check(); result = await invoke(action, args);
    if (action === "ssh_close" || action === "database_close") sessionContexts.delete(string("id"));
    if (action === "ssh_close") {
      ownedSsh.delete(string("id")); sshShells.delete(string("id"));
      for (const [key, stream] of streams) if (stream.sessionId === args.id) streams.delete(key);
    }
  }
  await authorize();
  return redactMcp(result ?? null, allowSecrets);
}
