// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { databaseConnection, serverConnection } from "../lib/toolDefaults";
const harness = vi.hoisted(() => ({ native: vi.fn(), document: {} as any }));
vi.mock("../lib/toolsBridge", () => ({
  nativeTool: (...args: any[]) => harness.native(...args),
  loadTool: async () => ({ connections: [] }),
}));
vi.mock("../hooks/useToolDocument", () => ({
  useToolDocument: () => {
    const [document, setDocument] = useState(harness.document);
    return {
      document,
      savedDocument: document,
      setDocument,
      loading: false,
      saving: false,
      saveError: "",
      dirty: false,
      save: async () => true,
    };
  },
}));
vi.mock("./RemoteTerminal", () => ({
  default: ({ session, onRestart }: { session: string; onRestart: () => void }) => <div>Terminal {session}<button onClick={onRestart}>Restart shell</button></div>,
}));
vi.mock("./EditorPane", () => ({
  default: ({ document }: any) => <pre>{document.text}</pre>,
}));
import ApiWorkspace from "./ApiWorkspace";
import DatabaseWorkspace from "./DatabaseWorkspace";
import ServersWorkspace from "./ServersWorkspace";
import { chooseMore, moreLabels } from "../test/moreMenu";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const props = {
  project: { id: "test", name: "Test", roots: ["/project"], updatedAt: 0 },
  visible: true,
  onError: vi.fn(),
  onDirty: vi.fn(),
};
const buttons = () => [
  ...document.querySelectorAll<HTMLButtonElement>("button"),
];
const click = async (name: string) => {
  const button = buttons().find(
    (button) => button.textContent?.trim() === name,
  );
  if (!button) throw new Error(`No button ${name}`);
  await act(async () => button.click());
};
const result = (rows: any[] = []) => ({
  columns: [{ name: "id", dataType: "INTEGER" }],
  rows,
  rowsAffected: 0,
  elapsedMs: 2,
  truncated: true,
});
beforeEach(() => {
  localStorage.clear();
  harness.native.mockReset();
  props.onError.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
});
it("shows a table page even if metadata fails and fetches pagination automatically", async () => {
  const connection = { ...databaseConnection(), id: "db", name: "Fixture" };
  harness.document = { version: 1, connections: [connection], queries: [] };
  harness.native.mockImplementation(async (command, args) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables")
      return { rows: [[{ value: "main" }, { value: "rooms" }]] };
    if (command === "database_metadata")
      throw new Error("Metadata permission denied");
    if (command === "database_browse")
      return result([
        [
          {
            kind: "text",
            value: args.request.page === 0 ? "first room" : "second page",
          },
        ],
      ]);
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  await click("roomsmain");
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "first room",
  );
  expect(document.querySelector(".database-notice")?.textContent).toContain(
    "Metadata permission denied",
  );
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[aria-label="Next page"]')!
      .click(),
  );
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "second page",
  );
  expect(harness.native).toHaveBeenCalledWith(
    "database_browse",
    expect.objectContaining({
      request: expect.objectContaining({ table: "rooms", page: 1 }),
    }),
  );
  expect(document.querySelectorAll(".database-sidebar-section")).toHaveLength(
    0,
  );
  expect(
    document.querySelector(".database-connections-list summary"),
  ).toBeNull();
  expect(document.querySelector(".database-table-list")?.textContent).toContain(
    "rooms",
  );
  expect(document.querySelector(".database-table-list summary")).toBeNull();
  expect(document.querySelector(".database-query-list summary")).toBeNull();
});
it("displays rows while metadata is still pending and shows browse failures inline", async () => {
  harness.document = {
    version: 1,
    connections: [{ ...databaseConnection(), id: "db", name: "Fixture" }],
    queries: [],
  };
  let rejectRows: ((error: Error) => void) | undefined;
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables")
      return { rows: [[{ value: "main" }, { value: "rooms" }]] };
    if (command === "database_metadata") return new Promise(() => {});
    if (command === "database_browse")
      return result([[{ kind: "text", value: "available now" }]]);
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  await click("roomsmain");
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "available now",
  );
  harness.native.mockImplementation(async (command) => {
    if (command === "database_metadata") return new Promise(() => {});
    if (command === "database_browse")
      return new Promise((_resolve, reject) => {
        rejectRows = reject;
      });
  });
  await click("Load rows");
  expect(document.body.textContent).toContain("Loading rows…");
  await act(async () => {
    rejectRows!(new Error("SELECT denied"));
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "SELECT denied",
  );
});
it("keeps the visible grid while sorting and replaces rows only after success", async () => {
  const connection = { ...databaseConnection(), id: "db", name: "Fixture" };
  harness.document = { version: 1, connections: [connection], queries: [] };
  let resolveRows: ((value: ReturnType<typeof result>) => void) | undefined;
  let rejectRows: ((reason: Error) => void) | undefined;
  harness.native.mockImplementation(async (command, args) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables")
      return {
        rows: [
          [{ value: "main" }, { value: "rooms" }],
          [{ value: "main" }, { value: "users" }],
        ],
      };
    if (command === "database_metadata") return new Promise(() => {});
    if (command === "database_browse") {
      if (!args.request.sort && args.request.table === "rooms")
        return result([[{ kind: "text", value: "original rows" }]]);
      return new Promise((resolve, reject) => {
        resolveRows = resolve;
        rejectRows = reject;
      });
    }
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  await click("roomsmain");
  const grid = document.querySelector(".data-grid");
  const sortButton = () =>
    document.querySelector<HTMLButtonElement>(".data-grid th button")!;
  await act(async () => sortButton().click());
  expect(document.querySelector(".data-grid")).toBe(grid);
  expect(grid?.textContent).toContain("original rows");
  expect(
    document.querySelector(".database-results")?.getAttribute("aria-busy"),
  ).toBe("true");
  expect(harness.native).toHaveBeenLastCalledWith(
    "database_browse",
    expect.objectContaining({
      request: expect.objectContaining({
        sort: "id",
        descending: false,
        page: 0,
      }),
    }),
  );
  await act(async () =>
    resolveRows!(result([[{ kind: "text", value: "sorted rows" }]])),
  );
  expect(document.querySelector(".data-grid")).toBe(grid);
  expect(grid?.textContent).toContain("sorted rows");
  expect(grid?.textContent).not.toContain("original rows");
  expect(sortButton().textContent).toContain("↑");
  await act(async () => sortButton().click());
  expect(grid?.textContent).toContain("sorted rows");
  await act(async () => rejectRows!(new Error("Sort unavailable")));
  expect(grid?.textContent).toContain("sorted rows");
  expect(sortButton().textContent).toContain("↑");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Sort unavailable",
  );
  await click("usersmain");
  expect(document.querySelector(".data-grid")).toBeNull();
});

it("opens Logs on the explicitly chosen server and duplicates only connection settings", async () => {
  const servers = ["Web", "Worker"].map(name => ({
    ...serverConnection(), name, host: name.toLowerCase() + ".invalid",
    logRoot: "/" + name, logSources: [{ id: "errors", name: name + " errors", path: "/" + name + ".log" }],
  }));
  harness.document = { version: 1, connections: servers };
  await act(async () => root.render(<ServersWorkspace {...props}/>));
  const choose = async (name: string) => act(async () => {
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".server-picker button")];
    rows.find(row => row.textContent?.startsWith(name))!.click();
    await import("./ServerLogs");
  });
  await click("Logs");
  await choose("Web");
  expect(document.querySelector(".server-log-sources")?.textContent).toContain("/Web.log");
  await click("Server Settings");
  await click("Logs");
  expect(document.querySelector(".server-log-sources")).toBeNull();
  await choose("Worker");
  const sources = document.querySelector(".server-log-sources")?.textContent;
  expect(sources).toContain("/Worker.log");
  expect(sources).not.toContain("/Web.log");
  await click("Server Settings");
  await chooseMore("More actions for Worker", "Duplicate");
  await click("Logs");
  await choose("Worker copy");
  expect(document.querySelectorAll(".server-log-source-row")).toHaveLength(0);
  expect(document.querySelector<HTMLInputElement>('[aria-label="Log discovery project folder"]')?.value).toBe("");
});

it.each(["Logs", "SFTP"])("keeps %s selected after disconnecting", async section => {
  harness.document = { version: 1, connections: [{ ...serverConnection(), name: "Fixture", host: "fixture.invalid" }] };
  harness.native.mockImplementation(async command => {
    if (command === "ssh_connect") return "fixture-session";
    if (command === "sftp_list") return { path: "/", entries: [] };
  });
  await act(async () => root.render(<ServersWorkspace {...props}/>));
  await click(section);
  await act(async () => document.querySelector<HTMLButtonElement>(".server-picker button")!.click());
  if (section === "Logs") await click("Connect");
  await click("Disconnect");
  expect(harness.native).toHaveBeenCalledWith("ssh_close", { id: "fixture-session" });
  expect(document.querySelector('.server-tabs [aria-pressed="true"]')?.textContent).toBe(section);
  if (section === "SFTP") expect(document.querySelector(".server-picker button")).toBeTruthy();
});

it.each(["Terminals", "SFTP"])("shows the chosen host while %s connects", async (section) => {
  harness.document = { version: 1, connections: [{ ...serverConnection(), id: "qa", name: "QA host", host: "qa.invalid", port: 2222 }] };
  let fail!: (reason: Error) => void;
  harness.native.mockImplementation(async command => {
    if (command === "ssh_connect") return new Promise((_, reject) => { fail = reject; });
  });
  await act(async () => root.render(<ServersWorkspace {...props}/>));
  await click(section);
  await act(async () => document.querySelector<HTMLButtonElement>(".server-picker button")!.click());
  const status = document.querySelector(".server-connecting");
  expect(status?.textContent).toContain("QA host");
  expect(status?.textContent).toContain("qa.invalid:2222");
  await act(async () => fail(new Error("Connection refused")));
  expect(document.querySelector(".server-connecting")).toBeNull();
  expect(document.querySelector(".server-picker button")).toBeTruthy();
});

it("connects directly into SFTP with the newly returned session, then reuses it for Terminal", async () => {
  harness.document = {
    version: 1,
    connections: [{ ...serverConnection(), id: "ssh", name: "Test server" }],
  };
  harness.native.mockImplementation(async (command) => {
    if (command === "ssh_connect") return "new-ssh-session";
    if (command === "ssh_connected") return true;
    if (command === "sftp_list") return { path: "/home/test", entries: [] };
  });
  await act(async () => root.render(<ServersWorkspace {...props} />));
  expect(document.querySelector(".server-picker")).toBeTruthy();
  await click("SFTP");
  expect(harness.native).not.toHaveBeenCalledWith("ssh_connect", expect.anything());
  const server =
    document.querySelector<HTMLButtonElement>(".service-list-item")!;
  expect(server.textContent).toContain("Test server");
  await act(async () => server.click());
  expect(harness.native).toHaveBeenCalledWith("sftp_list", {
    id: "new-ssh-session",
    path: ".",
  });
  expect(
    (document.querySelector('[aria-label="Remote folder"]') as HTMLInputElement)
      .value,
  ).toBe("/home/test");
  await click("Terminals");
  await act(async () => document.querySelector<HTMLButtonElement>(".server-picker button")!.click());
  expect(
    harness.native.mock.calls.filter(([command]) => command === "ssh_connect"),
  ).toHaveLength(1);
});
it("keeps independent server terminals alive across navigation and only restarts or closes the requested one", async () => {
  harness.document = {
    version: 1,
    connections: [
      { ...serverConnection(), id: "ssh", name: "Test server" },
      { ...serverConnection(), id: "other", name: "Other server" },
    ],
  };
  harness.native.mockImplementation(async (command, args) => {
    if (command === "ssh_connect") return `session-${args.connection.id}`;
    if (command === "ssh_connected") return true;
    if (command === "sftp_list") return { path: "/home/test", entries: [] };
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const selectServer = (name: string) => act(async () =>
    buttons().find((button) => button.classList.contains("service-list-item") && button.textContent?.startsWith(name))!.click(),
  );
  const labeled = (label: string) => act(async () =>
    document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click(),
  );
  const shells = () => [...document.querySelectorAll(".terminal-card .local-terminal-session")];
  const activeShell = () => document.querySelector(".server-terminal-panel:not([hidden]) .terminal-card.selected .local-terminal-session");
  try {
    await act(async () => root.render(<ServersWorkspace {...props} />));
    await selectServer("Test server");
    await act(async () => { await import("./ServerTerminalPanel"); });
    expect(activeShell()?.textContent).toContain("Terminal session-ssh");
    await labeled("New server terminal");
    const [first, second] = shells();
    expect(activeShell()).toBe(second);
    expect(first.closest<HTMLElement>(".terminal-card")?.style.display).not.toBe("none");
    expect(second.textContent).toContain("Choose a server");
    expect(harness.native.mock.calls.filter(([cmd]) => cmd === "ssh_connect")).toHaveLength(1);
    await selectServer("Other server");
    expect(second.textContent).toContain("Terminal session-other");
    expect(first.textContent).toContain("Terminal session-ssh");
    await click("SFTP");
    expect(activeShell()).toBeNull();
    await selectServer("Test server");
    expect(harness.native).toHaveBeenCalledWith("sftp_list", { id: "session-ssh", path: "." });
    await click("Terminals");
    expect(activeShell()).toBe(second);
    const firstShell = first.firstElementChild;
    const secondShell = second.firstElementChild;
    await act(async () => second.querySelector("button")!.click());
    expect(first.firstElementChild).toBe(firstShell);
    expect(second.firstElementChild).not.toBe(secondShell);
    expect(harness.native.mock.calls.some(([command]) => command === "ssh_close" || command === "ssh_write")).toBe(false);
    await labeled("Close terminal 2");
    expect(second.isConnected).toBe(false);
    expect(activeShell()).toBe(first);
    await labeled("Close terminal 1");
    expect(first.isConnected).toBe(false);
    expect(activeShell()?.textContent).toContain("Choose a server");
    expect(buttons().some(button => ["Choose server", "Disconnect"].includes(button.textContent ?? ""))).toBe(false);
  } finally {
    confirm.mockRestore();
  }
});

it("separates connection selection, tables, and saved queries under the connected database", async () => {
  harness.document = {
    version: 1,
    connections: [{ ...databaseConnection(), id: "db", name: "Fixture" }],
    queries: [
      {
        id: "q",
        name: "Rooms query",
        sql: "SELECT * FROM rooms",
        connectionId: "db",
      },
    ],
  };
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables")
      return { rows: [[{ value: "main" }, { value: "rooms" }]] };
    if (command === "database_metadata") return new Promise(() => {});
    if (command === "database_browse")
      return result([[{ kind: "text", value: "Room one" }]]);
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  const connectionList = document.querySelector<HTMLDivElement>(
    ".database-connections",
  )!;
  expect(connectionList.hidden).toBe(false);
  expect(document.querySelector(".database-connection-nav")).toBeNull();
  await click("Connect");
  expect(connectionList.hidden).toBe(true);
  expect(
    document.querySelector(".database-connection-nav")?.textContent,
  ).toContain("Fixture");
  await click("roomsmain");
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "Room one",
  );
  const breadcrumb = document.querySelector(
    '[aria-label="Database breadcrumb"]',
  )!;
  expect(breadcrumb.textContent).toBe("Fixture/Tables/rooms");
  expect(breadcrumb.querySelector('[aria-current="page"]')?.textContent).toBe(
    "rooms",
  );
  expect(document.querySelector(".schema-toolbar")).toBeNull();
  expect(document.body.textContent).not.toContain("Create / alter table");
  await click("Console");
  await click("Rooms query");
  expect(
    document.querySelector(".database-connection-nav")?.textContent,
  ).toContain("Console");
  expect(
    document.querySelector(".database-query-list .sidebar-header strong")
      ?.textContent,
  ).toBe("Saved queries 1");
  expect(document.querySelectorAll(".service-main .service-tabs")).toHaveLength(
    0,
  );
  expect(document.querySelector('[title="New query"]')).not.toBeNull();
  const tables = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .filter((button) => button.textContent?.startsWith("Tables"))
    .at(-1)!;
  await act(async () => tables.click());
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "Room one",
  );
  await act(async () => document.querySelector<HTMLButtonElement>(".database-connection-back")!.click());
  expect(connectionList.hidden).toBe(false);
  expect(document.querySelector(".database-results")).toBeNull();
});
it("opens table information from the header without disclosures and returns to the same data page", async () => {
  harness.document = {
    version: 1,
    connections: [{ ...databaseConnection(), id: "db", name: "Fixture" }],
    queries: [],
  };
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables")
      return { rows: [[{ value: "main" }, { value: "rooms" }]] };
    if (command === "database_browse")
      return result([[{ kind: "text", value: "Room data" }]]);
    if (command === "database_metadata")
      return {
        columns: [
          {
            name: "id",
            dataType: "INTEGER",
            nullable: false,
            primaryKey: true,
            defaultValue: null,
            generated: false,
          },
        ],
        indexes: {
          ...result(),
          columns: [{ name: "name", dataType: "TEXT" }],
          rows: [[{ kind: "text", value: "rooms_primary" }]],
          truncated: false,
        },
        foreignKeys: { ...result(), rows: [], truncated: false },
        editable: false,
        reason: "Read-only connection",
      };
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  await click("roomsmain");
  expect(
    [...document.querySelectorAll(".database-header-buttons button")].map(
      (button) => button.textContent,
    ),
  ).toEqual(["Table info", "Disconnect"]);
  expect(document.querySelector('[aria-label="Table info"]')).toBeNull();
  await click("Table info");
  const info = document.querySelector('[aria-label="Table info"]')!;
  expect(
    [...info.querySelectorAll("h3")].map((heading) => heading.textContent),
  ).toEqual(["Columns", "Indexes", "Relationships"]);
  expect(info.textContent).toContain("rooms_primary");
  expect(info.textContent).toContain("No relationships.");
  expect(info.querySelector("details")).toBeNull();
  expect(document.querySelector(".database-results")).toBeNull();
  await click("Table data");
  expect(document.querySelector('[aria-label="Table info"]')).toBeNull();
  expect(document.querySelector(".database-results")?.textContent).toContain(
    "Room data",
  );
  expect(
    harness.native.mock.calls.filter(
      ([command]) => command === "database_browse",
    ),
  ).toHaveLength(1);
});

it("retains WHERE drafts and applied filters separately across tables and pagination", async () => {
  harness.document = { version: 1, connections: [{ ...databaseConnection(), id: "db", name: "Fixture" }], queries: [] };
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "session";
    if (command === "database_tables") return { rows: [[{ value: "main" }, { value: "rooms" }], [{ value: "main" }, { value: "users" }]] };
    if (command === "database_metadata") return new Promise(() => {});
    if (command === "database_browse") return result([[{ kind: "text", value: "row" }]]);
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite"); await click("Connect"); await click("roomsmain");
  const input = () => document.querySelector<HTMLInputElement>('[aria-label="Quick WHERE expression"]')!;
  const typeFilter = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await typeFilter("id > 10"); await click("Load rows");
  await typeFilter("id > 20");
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click());
  expect(harness.native).toHaveBeenLastCalledWith("database_browse", expect.objectContaining({ request: expect.objectContaining({ filter: "id > 10", page: 1 }) }));
  expect(input().value).toBe("id > 20");
  await click("usersmain"); expect(input().value).toBe("");
  await click("roomsmain"); expect(input().value).toBe("id > 20");
  expect(harness.native).toHaveBeenLastCalledWith("database_browse", expect.objectContaining({ request: expect.objectContaining({ filter: "id > 10" }) }));
  await click("roomsmain"); expect(input().value).toBe("id > 20");
});

it("opens Database transfers as the third tab without running database actions", async () => {
  harness.document = { version: 1, connections: [{ ...databaseConnection(), id: "db", name: "Fixture" }], queries: [] };
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables") return { rows: [[{ value: "main" }, { value: "rooms" }], [{ value: "main" }, { value: "guests" }]] };
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  expect([...document.querySelectorAll(".database-connection-nav .service-tabs button")].map((item) => item.textContent)).toEqual(["Tables 2", "Console", "Database"]);
  await click("Database");
  await act(async () => { await import("./DatabaseTransfer"); });
  expect(document.querySelector('[aria-label="Database breadcrumb"]')?.textContent).toBe("Fixture/Database");
  expect(document.querySelectorAll('.database-transfer-tables input[type="checkbox"]:checked')).toHaveLength(2);
  expect(document.querySelector('.database-table-list')).toBeNull();
  await click("Clear");
  expect(document.querySelectorAll('.database-transfer-tables input:checked')).toHaveLength(0);
  expect(buttons().find((button) => button.textContent === "Export selected tables…")?.disabled).toBe(true);
  await click("Import");
  expect(document.querySelector('.database-transfer')?.textContent).toContain("Reconnect with writes enabled");
  expect(buttons().find((button) => button.textContent === "Choose SQL file…")?.disabled).toBe(true);
  await click("Console");
  await click("Database");
  expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Import");
  expect(harness.native.mock.calls.some(([command]) => ["database_export", "database_import_file", "database_query", "database_apply_rows"].includes(command))).toBe(false);
});

const emptyAction = () => document.querySelector<HTMLButtonElement>(".service-empty .empty-state-actions button")!;
it("starts a connection draft from the empty Database screen without connecting", async () => {
  harness.document = { version: 1, connections: [], queries: [] };
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  expect(emptyAction().textContent?.trim()).toBe("New connection");
  await act(async () => emptyAction().click());
  expect(document.querySelectorAll(".database-connections-list > .service-list-item")).toHaveLength(1);
  expect(harness.native).not.toHaveBeenCalled();
});
it("starts a request draft from the empty API screen without sending", async () => {
  harness.document = { version: 1, folders: [], requests: [], environments: [], activeEnvironmentId: null };
  await act(async () => root.render(<ApiWorkspace {...props} />));
  expect(emptyAction().textContent?.trim()).toBe("New request");
  await act(async () => emptyAction().click());
  expect(document.querySelector(".request-bar .primary-button")?.textContent).toContain("Send");
  expect(harness.native).not.toHaveBeenCalled();
});

it("keeps Upload and Download in the SFTP toolbar and names folders and renames inline", async () => {
  harness.document = { version: 1, connections: [{ ...serverConnection(), id: "ssh", name: "Files host" }] };
  harness.native.mockImplementation(async (command) => {
    if (command === "ssh_connect") return "sftp-session";
    if (command === "sftp_list") return { path: "/home/test", entries: [{ name: "old.txt", path: "/home/test/old.txt", directory: false, size: 1 }] };
  });
  const mutations = () => harness.native.mock.calls.filter(([command]) => command === "sftp_mutate").map(([, args]) => args);
  const typeName = (value: string) => act(async () => {
    const input = document.querySelector<HTMLInputElement>('[aria-label="New remote name"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => root.render(<ServersWorkspace {...props} />));
  await click("SFTP");
  await act(async () => document.querySelector<HTMLButtonElement>(".server-picker button")!.click());
  const toolbar = document.querySelector(".sftp-remote .sftp-toolbar")!;
  expect(toolbar.querySelector('[aria-label="Upload"]')).not.toBeNull();
  expect(toolbar.querySelector<HTMLButtonElement>('[aria-label="Download"]')!.disabled).toBe(true);
  expect(await moreLabels("More file actions")).toEqual(["New folder…", "Add to Logs", "Rename…", "Delete"]);
  await chooseMore("More file actions", "New folder…");
  await typeName("bad/name");
  expect(buttons().find((button) => button.textContent === "Create folder")!.disabled).toBe(true);
  await typeName("releases");
  await click("Create folder");
  expect(mutations()).toEqual([{ id: "sftp-session", action: "mkdir", path: "/home/test/releases", destination: "" }]);
  expect(document.querySelector('[aria-label="New remote name"]')).toBeNull();

  await act(async () => [...document.querySelectorAll<HTMLElement>(".sftp-table tbody tr")].find((row) => row.textContent?.includes("old.txt"))!.click());
  expect(toolbar.querySelector<HTMLButtonElement>('[aria-label="Download"]')!.disabled).toBe(false);
  await chooseMore("More file actions", "Rename…");
  expect(document.querySelector<HTMLInputElement>('[aria-label="New remote name"]')!.value).toBe("old.txt");
  await typeName("new.txt");
  await click("Rename");
  expect(mutations()[1]).toEqual({ id: "sftp-session", action: "rename", path: "/home/test/old.txt", destination: "/home/test/new.txt" });
});

it("moves result files, clipboard and query removal into menus without running SQL", async () => {
  harness.document = {
    version: 1,
    connections: [{ ...databaseConnection(), id: "db", name: "Fixture", readOnly: true }],
    queries: [{ id: "q", connectionId: "db", name: "All rooms", sql: "select 1" }],
  };
  harness.native.mockImplementation(async (command) => {
    if (command === "database_connect") return "db-session";
    if (command === "database_tables") return { rows: [[{ value: "main" }, { value: "rooms" }]] };
    if (command === "database_metadata") return { columns: [{ name: "id", generated: false }], indexes: [], relationships: [] };
    if (command === "database_browse") return result([[{ kind: "text", value: "room" }]]);
  });
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  await click("Fixturesqlite");
  await click("Connect");
  await click("roomsmain");
  expect(await moreLabels("More result actions")).toEqual(["Import CSV…", "Export CSV", "Copy all as CSV"]);
  expect(document.querySelector<HTMLButtonElement>('[role="option"]')!.disabled).toBe(true);
  await click("Console");
  await click("All rooms");
  expect(buttons().some((button) => button.textContent?.trim() === "New")).toBe(false);
  await chooseMore("More query actions", "Remove query");
  expect(buttons().some((button) => button.textContent?.trim() === "All rooms")).toBe(false);
  expect(harness.native.mock.calls.some(([command]) => command === "database_query")).toBe(false);
});

const sidebar = () => document.querySelector<HTMLElement>(".service-sidebar")!;
const search = async (label: string, value: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const rows = () => [...sidebar().querySelectorAll(".service-list-item")].map((item) => item.textContent);
const headings = () => [...document.querySelectorAll(".service-form-grid h3")].map((item) => item.textContent);
const connectionTools = [
  { tool: "Database", Workspace: DatabaseWorkspace, document: () => ({ version: 1, queries: [], connections: [
    { ...databaseConnection(), id: "a", name: "Orders", engine: "postgres", host: "orders.test" },
    { ...databaseConnection(), id: "b", name: "Local cache" }] }), all: ["Orderspostgres", "Local cachesqlite"], match: "ORDERS.test" },
  { tool: "Servers", Workspace: ServersWorkspace, document: () => ({ version: 1, connections: [
    { ...serverConnection(), id: "a", name: "Orders", username: "deploy", host: "orders.test" },
    { ...serverConnection(), id: "b", name: "Backup", username: "root", host: "backup.test" }] }), all: ["Ordersdeploy@orders.test", "Backuproot@backup.test"], match: "orders.TEST" },
];
const openConnections = async ({ tool, Workspace, document }: typeof connectionTools[number]) => {
  harness.document = document();
  await act(async () => root.render(<Workspace {...props} />));
  if (tool === "Servers") await click("Server Settings");
};
it.each(connectionTools)("starts the $tool sidebar with a count, New connection and search", async (item) => {
  await openConnections(item);
  const header = sidebar().querySelector(".sidebar-header")!;
  expect(header.querySelector("strong")?.textContent).toBe("Connections 2");
  expect(header.nextElementSibling?.querySelector("input") ?? null).toBe(document.querySelector('[aria-label="Search connections"]'));
  expect(document.querySelector(".service-toolbar")?.textContent).not.toContain("New connection");
  await search("Search connections", item.match);
  expect(rows()).toEqual([item.all[0]]);
  await search("Search connections", "nothing like this");
  expect(rows()).toEqual([]);
  await click("Clear search");
  expect(rows()).toEqual(item.all);
});
it.each(connectionTools)("shows a new $tool connection even when a search was hiding it", async (item) => {
  await openConnections(item);
  await search("Search connections", "orders");
  await act(async () => sidebar().querySelector<HTMLButtonElement>('.sidebar-header [aria-label="New connection"]')!.click());
  expect(rows()).toHaveLength(3);
  expect(sidebar().querySelector("strong")?.textContent).toBe("Connections 3");
  expect(harness.native).not.toHaveBeenCalled();
});
it.each(connectionTools)("keeps the $tool name, status and actions in one content header", async (item) => {
  await openConnections(item);
  await act(async () => sidebar().querySelector<HTMLButtonElement>(".service-list-item")!.click());
  const header = document.querySelector(".content-header")!;
  expect(header.querySelector("h2")?.textContent).toBe("Orders");
  expect(header.querySelector(".content-header-status")?.textContent).toContain("Not connected");
  expect(header.querySelector(".content-header-actions .primary-button")?.textContent).toBe("Connect");
  expect(header.querySelector('[aria-label="More actions for Orders"]')).not.toBeNull();
  expect(headings().slice(0, 2)).toEqual(["Connection", "Authentication"]);
});
it("groups the API sidebar tabs and request actions in one header row", async () => {
  harness.document = { version: 1, folders: [], requests: [], environments: [], activeEnvironmentId: null };
  await act(async () => root.render(<ApiWorkspace {...props} />));
  const header = sidebar().querySelector(".sidebar-header")!;
  const add = () => header.querySelector('[aria-label="Add request or folder"]');
  expect(header.querySelector('[role="tablist"]')?.textContent).toBe("Requests 0History");
  expect(add()).not.toBeNull();
  expect(header.querySelector('[aria-label="Collapse all folders"]')).not.toBeNull();
  expect(header.getAttribute("data-request-folder")).toBe("");
  expect(sidebar().querySelector(".api-request-heading")).toBeNull();
  await click("History");
  expect(add()).toBeNull();
});
it("starts every tool sidebar at the same width and keeps a width the user set", async () => {
  harness.document = { version: 1, connections: [], queries: [] };
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  expect(sidebar().style.width).toBe("300px");
  await act(async () => root.unmount());
  localStorage.setItem("octode-layout:sidebar:Database", "268");
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<DatabaseWorkspace {...props} />));
  expect(sidebar().style.width).toBe("268px");
});
it("keeps the API sidebar wide enough for its tabs and actions", async () => {
  localStorage.setItem("octode-layout:sidebar:API", "160");
  harness.document = { version: 1, folders: [], requests: [], environments: [], activeEnvironmentId: null };
  await act(async () => root.render(<ApiWorkspace {...props} />));
  expect(sidebar().style.width).toBe("220px");
  expect(document.querySelector('[aria-label="Resize API sidebar"]')?.getAttribute("aria-valuemin")).toBe("220");
});
it.each(["Add request", "Add folder"])("shows the new item after %s while an API search is active", async (action) => {
  harness.document = { version: 1, folders: [], requests: [], environments: [], activeEnvironmentId: null };
  await act(async () => root.render(<ApiWorkspace {...props} />));
  await search("Search requests", "missing");
  await act(async () => sidebar().querySelector<HTMLButtonElement>('[aria-label="Add request or folder"][role="combobox"]')!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent === action)!.click());
  expect(document.querySelector<HTMLInputElement>('[aria-label="Search requests"]')!.value).toBe("");
});
