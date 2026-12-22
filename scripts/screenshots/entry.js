import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { apiRequest, databaseConnection, serverConnection, row } from "../../src/lib/toolDefaults";

mockWindows("main");
const { defaultBoard } = await import("../../src/lib/stickies");

const root = "/fixtures/harbor";
const projectId = "harbor";
const project = { id: projectId, name: "Harbor", color: "#80cbc4", roots: [root, "/fixtures/harbor-web"], updatedAt: 0 };
const projects = [project, { ...project, id: "studio", name: "Studio", color: "#bd9df2", roots: ["/fixtures/studio"] }];
const readme = "# Harbor\n\nA sample workspace for Octode.\n\n## Getting started\n\nExplore the rooms and bookings APIs.\n";
const files = {
  [root + "/README.md"]: readme,
  [root + "/rooms.ts"]: 'export function listRooms() {\n  return [{ id: 1, name: "Garden Suite" }];\n}\n',
  [root + "/tests/rooms.test.ts"]: 'import { listRooms } from "../rooms";\n\nconsole.log(listRooms());\n',
};
const rooms = [
  { id: 1, name: "Garden Suite", settings: '{"beds":2,"amenities":["wifi","breakfast"]}', created_at: "2026-10-20 09:30:00", deleted_at: null },
  { id: 2, name: "Ocean View", settings: '{"beds":1,"amenities":["wifi"]}', created_at: "2026-10-22 13:00:00", deleted_at: null },
];
const columns = Object.entries({ id: "INTEGER", name: "TEXT", settings: "JSON", created_at: "TIMESTAMP", deleted_at: "TIMESTAMP" })
  .map(([name, dataType]) => ({ name, dataType }));
const cell = value => value === null ? { kind: "null", value: "" } : { kind: "text", value: String(value) };
const result = (columns, rows) => ({ columns, rows: rows.map(values => values.map(cell)), rowsAffected: 0, elapsedMs: 12, truncated: false });
const grid = result(columns, rooms.map(room => Object.values(room)));
const metadata = {
  columns: columns.map((column, index) => ({ ...column, nullable: index > 1, primaryKey: index === 0, defaultValue: null, generated: false })),
  editable: true, reason: "",
  indexes: result([{ name: "name", dataType: "TEXT" }], [["rooms_name_idx"]]),
  foreignKeys: result([{ name: "column", dataType: "TEXT" }], []),
};
const docs = {
  api: {
    version: 1, folders: [{ id: "rooms", name: "Rooms" }],
    requests: [
      { ...apiRequest(), id: "list-rooms", name: "List rooms", folderId: "rooms", url: "{{baseUrl}}/rooms", params: [row("limit", "20")], headers: [row("Accept", "application/json")] },
      { ...apiRequest(), id: "create-room", name: "Create room", folderId: "rooms", method: "POST", url: "{{baseUrl}}/rooms", bodyMode: "json", body: '{\n  "name": "Garden Suite"\n}' },
    ],
    environments: [{ id: "development", name: "Development", variables: [row("baseUrl", "https://api.example.test")], headers: [], auth: "none" }],
    activeEnvironmentId: "development",
  },
  database: {
    version: 1,
    connections: [{ ...databaseConnection(), id: "db", name: "Harbor database", file: "/fixtures/harbor.sqlite", readOnly: false }],
    queries: [{ id: "rooms-query", name: "Available rooms", connectionId: "db", sql: "SELECT * FROM rooms ORDER BY name;" }],
  },
  servers: {
    version: 1,
    connections: [{
      ...serverConnection(), id: "server", name: "Harbor staging", host: "staging.example.test", username: "demo",
      logSources: [{ id: "application-log", name: "Application log", path: "/var/log/harbor/app.log" }],
    }],
  },
};
const board = defaultBoard();
board.notes = [{
  id: "release", title: "Harbor release", color: "yellow",
  items: [
    { id: "overview", text: "Review the onboarding screens before the next release\nCheck narrow layouts and keyboard navigation.", tagId: "review", depth: 0 },
    { id: "api", text: "Verify the API examples", tagId: "testing", depth: 1 },
    { id: "notes", text: "Draft the release notes", tagId: "todo", depth: 0 },
    { id: "shipped", text: "Approve the release checklist", tagId: "closed", depth: 0 },
  ],
}, {
  id: "ideas", title: "Ideas", color: "blue",
  items: [{ id: "search", text: "Try the new search filters", tagId: "todo", depth: 0 }],
}];
const note = { id: "notes", folderId: "", title: "Release notes.md", text: readme };
const vault = { id: projectId, projectId, name: "Harbor", revision: "demo-revision", items: [
  { id: "docs", kind: "url", label: "Documentation", value: "https://docs.example.test" },
  { id: "demo", kind: "login", label: "Demo login", username: "demo", value: "sample-password" },
] };
const hash = "afc90b0f8244cb0ce1af9a63156bfb07febef450";
const history = [{ hash, parents: [], subject: "Document the Harbor API", author: "Demo Developer", date: "2026-10-28", references: "HEAD -> main" }];
const entries = [{ path: "README.md", index: "M", worktree: "M", originalPath: null, conflict: false }];
const snapshot = { branch: "main", head: hash, entries, branches: ["main", "feature/rooms"], remotes: ["origin"], stagedRevision: "demo", merging: false, history };
const hunk = "@@ -1,3 +1,3 @@\n # Harbor\n \n-A sample project.\n+A sample workspace for Octode.\n";
const patchHeader = "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n";

function directory(path) {
  const children = new Map();
  for (const file of Object.keys(files)) {
    if (!file.startsWith(path + "/")) continue;
    const [name, nested] = file.slice(path.length + 1).split("/");
    children.set(name, { name, path: path + "/" + name, directory: nested !== undefined });
  }
  return [...children.values()];
}

const empty = new URLSearchParams(location.search).has("empty");
const ignoredCommands = new Set([
  "activate_project", "save_workspace_state", "save_code_drafts",
  "watch_project_files", "unwatch_project_files", "close_project_services",
  "terminal_ack", "terminal_resize",
  "ssh_ack", "ssh_resize", "ssh_close", "ssh_shell_close", "ssh_write",
  "database_close", "cancel_operation", "cancel_search",
]);

function showTerminalOutput(channel, prompt) {
  const bytes = new TextEncoder().encode("\0" + prompt);
  setTimeout(() => channel.onmessage(bytes.buffer), 0);
}

const terminals = new Map();
let nextTerminalId = 1;

mockIPC(async (command, args) => {
  if (window.octodeScreenshotFailure?.command === command) throw new Error(window.octodeScreenshotFailure.message);
  if (ignoredCommands.has(command)) return null;
  switch (command) {
    case "list_projects": return empty ? [] : projects;
    case "take_restart_state":
    case "load_workspace_state":
    case "load_format_options": return null;
    case "load_code_drafts": return window.octodeScreenshotRecovery ? [{
      path: root + "/README.md", saved: readme, text: readme + "\n## Release checklist\n\nReview the changes before publishing.\n",
    }] : [];
    case "load_note_folders": return empty ? [] : [{ id: "planning", name: "Planning" }];
    case "project_credentials":
    case "vault_usage": return [];
    case "load_notes": return empty ? [] : [note];
    case "load_stickies": return empty ? null : board;
    case "save_stickies": return null;
    case "list_vaults": return empty ? [] : [vault];
    case "load_vault": return { ...vault, id: args.id };
    case "load_tool_document": return empty || args.projectId === "studio" ? null : docs[args.tool];
    case "save_tool_document": docs[args.tool] = structuredClone(args.document); return args.document;
    case "list_directory": return directory(args.path);
    case "read_file": return files[args.path] ?? "";
    case "save_file": files[args.path] = args.content; return null;
    case "save_note": return args.note;
    case "save_notes_workspace": return args.note;
    case "inspect_files": return args.files.map(({ path, stamp }) => ({ path, stamp, content: null, error: null }));
    case "search_everywhere_index": return {
      entries: Object.keys(files).map(path => ({ path, root, relative: path.slice(root.length + 1), label: path.split("/").at(-1), kind: "file", line: 1 })),
      truncated: false,
    };
    case "search_workspace": return {
      files: args.kind === "files" ? Object.keys(files)
        .map(path => ({ path, root, relative: path.slice(root.length + 1) }))
        .filter(file => file.relative.toLowerCase().includes(args.query.toLowerCase())) : [],
      matches: args.kind !== "files" && args.query ? [{ path: root + "/rooms.ts", relative: "rooms.ts", line: 1, preview: "export function listRooms() {" }] : [],
      truncated: false, cancelled: false, skipped: 0, warnings: [],
    };
    case "preview_replacements": {
      const { query, replacement } = args.request;
      return Object.entries(files).flatMap(([path, before]) => {
        const parts = before.split(query);
        return parts.length > 1 ? [{ path, before, after: parts.join(replacement), count: parts.length - 1 }] : [];
      });
    }
    case "git_branch_name": return "main";
    case "git_file_status": return entries;
    case "git_status": return { branch: "main", files: [] };
    case "git_snapshot": return snapshot;
    case "git_history": return { commits: history, hasMore: false };
    case "git_hunks": return { patch: patchHeader + hunk, header: patchHeader, hunks: [hunk], supported: true };
    case "git_show_commit":
    case "git_diff": return patchHeader + hunk;
    case "terminal_home": return "/fixtures";
    case "terminal_create": {
      const id = "terminal-" + nextTerminalId++;
      const root = args.request.root;
      const prompt = "demo@" + root.split("/").at(-1) + " % ";
      terminals.set(id, { root, prompt, output: args.output });
      showTerminalOutput(args.output, prompt + "npm test\r\n\r\n PASS  tests/rooms.test.ts\r\n\r\n" + prompt);
      return id;
    }
    case "terminal_write": {
      const terminal = terminals.get(args.id);
      if (terminal && args.data === "pwd\r") {
        showTerminalOutput(terminal.output, "pwd\r\n" + terminal.root + "\r\n" + terminal.prompt);
      }
      return null;
    }
    case "terminal_close": terminals.delete(args.id); return null;
    case "ssh_connect": return "ssh";
    case "ssh_connected":
    case "database_connected": return true;
    case "ssh_shell": showTerminalOutput(args.output, "demo@harbor-staging:~$ "); return null;
    case "ssh_fingerprint": return "SHA256:example-fingerprint";
    case "ssh_log_discover": return { sources: [
      { id: "access", name: "Nginx access", path: "/var/log/nginx/access.log" },
      { id: "worker", name: "Queue worker", path: "/var/log/harbor/worker.log" },
    ], warnings: [] };
    case "ssh_log_read": {
      const text = "[2026-10-28 14:31:02] INFO: Harbor worker started\n[2026-10-28 14:31:05] ERROR: Room availability refresh timed out\n";
      const bytes = args.cursor ? [] : Array.from(new TextEncoder().encode(text));
      return { cursor: { path: args.path, offset: text.length, anchor: [] }, bytes, reset: false, skipped: false };
    }
    case "sftp_list": return { path: "/home/demo", entries: [{ name: "app", path: "/home/demo/app", directory: true, size: 0, modified: 1793170800 }, { name: "README.md", path: "/home/demo/README.md", directory: false, size: 2840, modified: 1793170800 }] };
    case "sftp_transfer": args.progress.onmessage({ bytes: 2840, total: 2840 }); return 2840;
    case "api_send": {
      const body = JSON.stringify({ data: rooms, meta: { count: rooms.length } }, null, 2);
      return { status: 200, statusText: "OK", body, headers: [["content-type", "application/json"]], bytes: body.length, elapsedMs: 126, truncated: false, contentType: "application/json", binary: false };
    }
    case "database_connect": return "database";
    case "database_tables": return result([{ name: "schema" }, { name: "name" }], [["main", "rooms"], ["main", "bookings"]]);
    case "database_browse":
    case "database_query": return grid;
    case "database_metadata": return metadata;
    case "database_row_plan": return { statements: [{ sql: 'UPDATE "rooms" SET "name" = ? WHERE "id" = ?', parameters: ["Garden Studio", "1"], checkSql: "SELECT COUNT(*) FROM rooms WHERE id = ?", checkParameters: ["1"] }] };
    case "database_apply_rows": return 1;
    case "plugin:dialog|open": return args.options.title === "Choose CSV import file" ? "/fixtures/rooms.csv" : null;
    case "plugin:dialog|save": {
      if (args.options.title === "Download file") return "/fixtures/downloads/README.md";
      if (args.options.title === "Export database table data") return "/fixtures/downloads/rooms-data.json";
      return null;
    }
    case "database_prepare_import": return {
      token: "csv-fixture", name: "rooms.csv", bytes: 45, preview: "", truncated: false,
      rows: 2, statements: 0, headers: ["name", "created_at"],
      sample: [["Garden Loft", "2026-10-28"], ["Harbor Studio", "2026-10-29"]],
    };
    case "database_release_import": return null;
    case "database_import_file": return { rows: 2, bytes: 45, tables: 1 };
    case "database_export": return { rows: 2, bytes: 160, tables: 1 };
    case "plugin:dialog|message": return args.buttons?.OkCancelCustom?.[0] ?? "Ok";
    case "mcp_status": return { connected: false, allowActions: false, allowSecrets: false };
    default: throw new Error(`Screenshot fixture missing for ${command}`);
  }
}, { shouldMockEvents: true });

await import("../../src/main.tsx");
