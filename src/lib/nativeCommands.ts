import type { Channel } from "@tauri-apps/api/core";
import type { Project, FileEntry, GitStatus, WorkspaceSession, SearchResults } from "../types";
import type { ApiRequest, ApiResponse, ValueRow, ServerConnection, DatabaseConnection, DbResult, DbTable, RemoteEntry, LogSource, ToolDocument } from "../toolTypes";
import type { FileAction, FileInspection, GitEntry, GitHistoryPage, GitComparison, GitSnapshot, GitConflict, NavigationTargets } from "../devTypes";
import type { CodeDraft } from "./recovery";
import type { Note, NoteFolder } from "./notes";
import type { VaultDocument, VaultItem, CredentialUse } from "./vaults";
import type { StickyBoard } from "./stickies";
import type { RowPlan, TableMetadata } from "./databaseRows";
import type { TransferProgress, TransferSummary, ImportPreview } from "./databaseTransfer";
import type { SearchIndex } from "./searchEverywhere";
import type { SearchOptions, Replacement } from "./bridge";
import type { FormatOptions } from "../components/FormatPhp";
import type { McpRequest } from "./mcpOperations";
import type { McpStatus } from "./mcp";
import type { parseAppData, ImportMode } from "./appData";
import type { NativeSignatures } from "./nativeSignatures.generated";
import { nativeCommandNames } from "./nativeSignatures.generated";
import { nativeTool } from "./toolsBridge";
import { invoke } from "./bridge";

export interface NativeRowChange {
  kind: "insert" | "update-cells" | "delete"; original: Record<string, string | null>;
  values: Record<string, string | null>;
}
export interface NativeLogCursor { path: string; offset: number; anchor: number[] }
export interface NativeLogChunk { cursor: NativeLogCursor; bytes: number[]; reset: boolean; skipped: boolean }
interface RustTypes {
  String: string; bool: boolean; Value: unknown;
  Project: Project; FileEntry: FileEntry; LocalFileDetails: FileEntry & { size: number | null; modified: number | null; mode: number | null }; GitStatus: GitStatus; WorkspaceSession: WorkspaceSession; SearchResults: SearchResults;
  ApiRequest: ApiRequest; ApiResponse: ApiResponse; ValueRow: ValueRow; ServerConnection: ServerConnection; DatabaseConnection: DatabaseConnection; DbResult: DbResult;
  FileAction: FileAction; InspectionRequest: { path: string; stamp: string }; Inspection: FileInspection;
  Action: { action: string; path?: string; value?: string; remote?: string; expectedHead?: string; expectedBranch?: string | null; expectedStaged?: string; reviewedDiff?: string | null; paths?: string[] };
  HunkRequest: { path: string; staged: boolean; reviewedPatch: string; selected: number[]; expectedHead: string; expectedStaged: string };
  BlameLine: { commit: string; author: string; time: number; summary: string };
  Entry: GitEntry; Comparison: GitComparison; Conflict: GitConflict; HistoryPage: GitHistoryPage; Snapshot: GitSnapshot;
  Hunks: { patch: string; header: string; hunks: string[]; supported: boolean };
  CodeDraft: CodeDraft; FormatOptions: FormatOptions; Targets: NavigationTargets; Index: SearchIndex;
  Note: Note; NoteFolder: NoteFolder; NoteLocation: { id: string; folderId: string }; VaultDocument: VaultDocument; VaultItem: VaultItem; CredentialUse: CredentialUse;
  AppData: ReturnType<typeof parseAppData>; ImportMode: ImportMode; BridgeRequest: McpRequest; Status: McpStatus;
  Options: SearchOptions; ReplacePreview: { query: string; replacement: string; matchCase: boolean; options: SearchOptions };
  Replacement: Replacement; ApplyReplacement: Pick<Replacement, "path" | "before" | "after">; Applied: { path: string; error: string | null };
  Query: { sql: string; operationId: string }; Browse: { schema: string; table: string; filter: string; sort: string; descending: boolean; page: number };
  TableMetadata: TableMetadata; RowPlan: RowPlan; RowRequest: { schema: string; table: string; changes: NativeRowChange[] };
  ApplyRows: { schema: string; table: string; changes: NativeRowChange[]; reviewed: RowPlan };
  ExportRequest: { tables: DbTable[]; path: string; format: string; headers: boolean; operationId: string };
  ImportRequest: { token: string; operationId: string; table?: DbTable | null; mapping?: string[] | null; emptyNull?: boolean | null };
  TransferProgress: TransferProgress; TransferSummary: TransferSummary; ImportPreview: ImportPreview;
  Transfer: { operationId: string; remote: string; local: string; upload: boolean };
  Progress: { bytes: number; total: number | null }; Directory: { path: string; entries: RemoteEntry[] };
  Discovery: { sources: LogSource[]; warnings: string[] }; Cursor: NativeLogCursor; Chunk: NativeLogChunk;
  TerminalStartRequest: { projectId?: string | null; root: string; rows: number; cols: number };
  Response: ArrayBuffer; RestartState: { projectId: string | null };
}
type Leaf<T extends string> = T extends `${string}::${infer Rest}` ? Leaf<Rest> : T;
type Rust<T extends string> = T extends "()" ? void
  : T extends `Result<${infer Value}, String>` ? Rust<Value>
  : T extends `Option<${infer Value}>` ? Rust<Value> | null
  : T extends `Vec<${infer Value}>` ? Rust<Value>[]
  : T extends `Channel<${infer Value}>` ? Channel<Rust<Value>>
  : T extends "BTreeMap<String, String>" ? Record<string, string>
  : T extends "u8" | "u16" | "u32" | "u64" | "usize" | "i64" | "f64" ? number
  : Leaf<T> extends keyof RustTypes ? RustTypes[Leaf<T>] : never;
export type NativeCommand = keyof NativeSignatures;
type Fields<C extends NativeCommand> = NativeSignatures[C]["arguments"];
export type NativeArguments<C extends NativeCommand> = {
  [K in keyof Fields<C> as Fields<C>[K] extends `Option<${string}>` ? never : K]: Rust<Fields<C>[K] & string>
} & { [K in keyof Fields<C> as Fields<C>[K] extends `Option<${string}>` ? K : never]?: Rust<Fields<C>[K] & string> };
export type NativeResult<C extends NativeCommand> = C extends "load_stickies" ? StickyBoard | null : C extends "save_stickies" ? StickyBoard
  : C extends "load_tool_document" ? ToolDocument | null : C extends "save_tool_document" | "mcp_save_tool_document" ? ToolDocument : Rust<NativeSignatures[C]["result"]>;
const names = new Set<string>(nativeCommandNames);
export function isNativeCommand(value: string): value is NativeCommand { return names.has(value); }
/** Statically checked service call. Uses the existing browser/native bridge and mocks. */
export function callTool<C extends NativeCommand>(command: C, args: NativeArguments<C>): Promise<NativeResult<C>> {
  return nativeTool<NativeResult<C>>(command, args as Record<string, unknown>);
}
export function callNative<C extends NativeCommand>(command: C, args: NativeArguments<C>): Promise<NativeResult<C>> {
  return invoke<NativeResult<C>>(command, args as Record<string, unknown>);
}
/** For validated dynamic dispatch only; never accepts unregistered commands. */
export function requireNativeCommand(value: string): NativeCommand {
  if (!isNativeCommand(value)) throw new Error(`Unknown native command: ${value}`);
  return value;
}
// Ensure all registered result and argument leaf types are accounted for.
type Unmapped = { [C in NativeCommand]: NativeResult<C> extends never ? C : {
  [K in keyof Fields<C>]: Rust<Fields<C>[K] & string> extends never ? `${C}.${K & string}` : never
}[keyof Fields<C>] }[NativeCommand];
const contractsComplete: Unmapped extends never ? true : Unmapped = true;
void contractsComplete;
