// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import DatabaseDataGrid from "./DatabaseDataGrid";
import * as bridge from "../lib/toolsBridge";
import { editableCell, formatCellJson } from "../lib/databaseCell";
import type { DbResult } from "../toolTypes";
vi.mock("./EditorPane", () => ({
  default: ({ document, onChange, readOnly, modelPath }: any) => (
    <textarea
      aria-label="JSON code editor"
      data-model={modelPath}
      value={document.text}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock("./ToolLayout", () => ({ confirmAction: vi.fn(async () => true) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const result: DbResult = {
  columns: [
    { name: "id", dataType: "INTEGER" },
    { name: "name", dataType: "TEXT" },
    { name: "settings", dataType: "JSON" },
  ],
  rows: [
    [
      { kind: "text", value: "9007199254740993" },
      { kind: "text", value: "before" },
      {
        kind: "text",
        value: '{"id":9007199254740993,"scale":1.2300,"enabled":true}',
      },
    ],
  ],
  rowsAffected: 0,
  elapsedMs: 1,
  truncated: false,
};
const metadata = {
  columns: result.columns.map((column, index) => ({
    ...column,
    nullable: index !== 0,
    primaryKey: index === 0,
    defaultValue: null,
    generated: false,
  })),
  indexes: result,
  foreignKeys: result,
  editable: true,
  reason: "",
};
const plan = {
  statements: [
    {
      sql: "UPDATE things SET name=? WHERE id IS ?",
      parameters: ["after", "9007199254740993"],
      checkSql: "SELECT COUNT(*)",
      checkParameters: ["9007199254740993", "before"],
    },
  ],
};
const props = {
  session: "session",
  schema: "main",
  table: "things",
  result,
  metadata,
  disabled: false,
  sort: "",
  descending: false,
  onSort: vi.fn(),
  onApplied: vi.fn(async () => {}),
  onEditing: vi.fn(),
  onDirty: vi.fn(),
};
let invoke: MockInstance<typeof bridge.nativeTool>;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  vi.clearAllMocks();
  invoke = vi
    .spyOn(bridge, "nativeTool")
    .mockImplementation(async (command) =>
      command === "database_row_plan" ? plan : (1 as any),
    );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});
const open = async (column = 1) =>
  act(async () => {
    document
      .querySelectorAll("td")
      [column].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
const type = async (value: string, selector = '[aria-label^="Edit "]') => {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const click = async (label: string) => {
  const button = [...document.querySelectorAll("button")].find(
    (button) =>
      button.textContent === label ||
      button.getAttribute("aria-label") === label,
  )!;
  expect(button).toBeDefined();
  await act(async () => button.click());
};
it("queues double-click edits without IPC and applies only the reviewed batch", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await open(); await type("after"); await click("Queue cell change");
  expect(invoke).not.toHaveBeenCalled();
  expect(document.querySelector('.database-cell-pending')?.textContent).toBe("after");
  expect(props.onDirty).toHaveBeenLastCalledWith(true);
  await click("Review SQL");
  const change = { kind: "update-cells", original: { id: "9007199254740993", name: "before", settings: result.rows[0][2].value }, values: { name: "after" } };
  expect(invoke).toHaveBeenCalledWith("database_row_plan", { id: "session", request: { schema: "main", table: "things", changes: [change] } });
  expect(invoke.mock.calls.some(([command]) => command === "database_apply_rows")).toBe(false);
  await click("Apply changes");
  expect(invoke).toHaveBeenCalledWith("database_apply_rows", { id: "session", request: { schema: "main", table: "things", changes: [change], reviewed: plan } });
  expect(props.onApplied).toHaveBeenCalledOnce();
});
it("queues on blur, reopens queued values, and discards drafts without writing", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await open(); await type("draft");
  await act(async () => document.querySelector<HTMLTextAreaElement>('[aria-label^="Edit "]')!.blur());
  expect(document.querySelector('[aria-label^="Edit "]')).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
  await open(); expect(document.querySelector<HTMLTextAreaElement>('[aria-label^="Edit "]')!.value).toBe("draft");
  await type("cancel me");
  await act(async () => document.querySelector('[aria-label^="Edit "]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.querySelector('.database-cell-pending')?.textContent).toBe("draft");
  await click("Discard changes"); expect(props.onDirty).toHaveBeenLastCalledWith(false); expect(invoke).not.toHaveBeenCalled();
});
it("opens formatted JSON in its own code editor, preserves number spelling and validates before review", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await open(2);
  const editor = document.querySelector<HTMLTextAreaElement>(
    '[aria-label="JSON code editor"]',
  )!;
  expect(editor.value).toContain('\n  "id": 9007199254740993,');
  expect(editor.value).toContain("1.2300");
  expect(editor.dataset.model).toMatch(/^octode-cell:/);
  expect(
    document.querySelector<HTMLButtonElement>(
      ".database-json-drawer .primary-button",
    )?.disabled,
  ).toBe(true);
  await type("{invalid", '[aria-label="JSON code editor"]');
  await click("Queue change");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "valid JSON",
  );
  expect(invoke).not.toHaveBeenCalled();
  await type(
    '{"id":9007199254740993,"scale":1.2300,"enabled":false}',
    '[aria-label="JSON code editor"]',
  );
  await click("Queue change");
  expect(invoke).not.toHaveBeenCalled();
  await click("Review SQL");
  expect(invoke).toHaveBeenCalledTimes(1);
  await click("Apply changes");
  expect(
    (invoke.mock.calls.find(([command]) => command === "database_apply_rows")![1] as any).request.changes[0].values.settings,
  ).toContain("9007199254740993");
});
it("keeps NULL distinct from empty strings and preserves the draft when applying fails", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await open();
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
  );
  await click("Queue cell change");
  await click("Review SQL");
  expect((invoke.mock.calls[0][1] as any).request.changes[0].values.name).toBeNull();
  invoke.mockImplementation(async (command) => {
    if (command === "database_apply_rows")
      throw new Error("Row changed externally");
    return plan;
  });
  await click("Apply changes");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Row changed externally",
  );
  await open();
  expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  expect(props.onApplied).not.toHaveBeenCalled();
  expect(props.onDirty).toHaveBeenLastCalledWith(true);
});
it("rejects read-only, generated and binary row edits but allows read-only JSON inspection", async () => {
  expect(editableCell(result, { ...metadata, editable: false }, 0, 1)).toBe(
    false,
  );
  expect(
    editableCell(
      result,
      {
        ...metadata,
        columns: metadata.columns.map((column) => ({
          ...column,
          generated: true,
        })),
      },
      0,
      1,
    ),
  ).toBe(false);
  expect(
    editableCell(
      {
        ...result,
        rows: [[{ kind: "binary", value: "AAA=" }, ...result.rows[0].slice(1)]],
      },
      metadata,
      0,
      1,
    ),
  ).toBe(false);
  await act(async () =>
    root.render(
      <DatabaseDataGrid
        {...props}
        metadata={{ ...metadata, editable: false }}
      />,
    ),
  );
  await open();
  expect(document.querySelector('[aria-label^="Edit "]')).toBeNull();
  await open(2);
  expect(
    document.querySelector<HTMLTextAreaElement>("textarea")?.readOnly,
  ).toBe(true);
  expect(
    document.querySelector(".database-json-drawer .primary-button"),
  ).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});
it("formats JSON without rewriting escaped strings, duplicate keys or precise numeric tokens", () => {
  const raw =
    '{"a":9007199254740993,"a":-0,"nested":[{},[],1.2300,1e+40],"text":"a \\\"b\\\" \\n c"}';
  const pretty = formatCellJson(raw);
  expect(pretty).toContain("9007199254740993");
  expect(pretty).toContain("1.2300");
  expect(pretty).toContain("1e+40");
  expect(pretty).toContain('"a": -0');
  expect(JSON.parse(pretty)).toEqual(JSON.parse(raw));
  expect(() => formatCellJson("{bad")).toThrow();
});

it("preserves multiline cell text and leaves unchanged edits local", async () => {
  const multiline = {
    ...result,
    rows: [
      [
        result.rows[0][0],
        { kind: "text" as const, value: "first\nsecond" },
        result.rows[0][2],
      ],
    ],
  };
  await act(async () =>
    root.render(<DatabaseDataGrid {...props} result={multiline} />),
  );
  await open();
  expect(
    document.querySelector<HTMLTextAreaElement>('[aria-label^="Edit "]')?.value,
  ).toBe("first\nsecond");
  await click("Queue cell change");
  expect(invoke).not.toHaveBeenCalled();
  await open();
  await type("first\nupdated");
  await click("Queue cell change");
  await click("Review SQL");
  expect((invoke.mock.calls[0][1] as any).request.changes[0].values.name).toBe(
    "first\nupdated",
  );
});

it("allows normal and JSON cell edits when a different column is too large to display", async () => {
  const largeRow = {
    ...result,
    columns: [...result.columns, { name: "payload", dataType: "TEXT" }],
    rows: [
      [
        ...result.rows[0],
        {
          kind: "unsupported" as const,
          value: "Value exceeds the 64 KB cell display limit",
        },
      ],
    ],
  };
  const info = {
    ...metadata,
    columns: [
      ...metadata.columns,
      {
        name: "payload",
        dataType: "TEXT",
        nullable: true,
        primaryKey: false,
        defaultValue: null,
        generated: false,
      },
    ],
  };
  expect(editableCell(largeRow, info, 0, 1)).toBe(true);
  expect(editableCell(largeRow, info, 0, 2)).toBe(true);
  expect(editableCell(largeRow, info, 0, 3)).toBe(false);
  await act(async () =>
    root.render(
      <DatabaseDataGrid {...props} result={largeRow} metadata={info} />,
    ),
  );
  await open(2);
  expect(
    document.querySelector<HTMLTextAreaElement>(
      '[aria-label="JSON code editor"]',
    )?.readOnly,
  ).toBe(false);
  await type('{"enabled":false}', '[aria-label="JSON code editor"]');
  await click("Queue change");
  await click("Review SQL");
  const request = (invoke.mock.calls[0][1] as any).request;
  expect(request.changes[0].kind).toBe("update-cells");
  expect(request.changes[0].original).not.toHaveProperty("payload");
  expect(request.changes[0].original.id).toBe("9007199254740993");
  await click("Apply changes");
  expect(props.onApplied).toHaveBeenCalledOnce();
});

it("offers a calendar alongside timestamp text and waits for review after picking", async () => {
  const value = "2026-10-28 11:28:29.123456+02:00";
  const dates = {
    ...result,
    columns: [result.columns[0], { name: "created_at", dataType: "TIMESTAMP" }],
    rows: [[result.rows[0][0], { kind: "text" as const, value }]],
  };
  const info = {
    ...metadata,
    columns: [
      metadata.columns[0],
      {
        ...metadata.columns[1],
        name: "created_at",
        dataType: "timestamp with time zone",
      },
    ],
  };
  await act(async () =>
    root.render(<DatabaseDataGrid {...props} result={dates} metadata={info} />),
  );
  await open(1);
  await click("Choose date");
  expect(
    document.querySelector('[aria-label="Choose cell date"]'),
  ).not.toBeNull();
  expect(invoke).not.toHaveBeenCalled();
  await click("Choose 2026-10-29");
  await click("Use date");
  const editor = document.querySelector<HTMLTextAreaElement>(
    '[aria-label^="Edit "]',
  )!;
  expect(editor.value).toBe("2026-10-29 11:28:29.123456+02:00");
  expect(document.querySelector('[aria-label="Choose cell date"]')).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
  await click("Choose date");
  expect(
    document
      .querySelector<HTMLButtonElement>('[aria-label="Choose 2026-10-29"]')
      ?.getAttribute("aria-pressed"),
  ).toBe("true");
  await click("Cancel");
  expect(editor.value).toBe("2026-10-29 11:28:29.123456+02:00");
  await click("Queue cell change");
  await click("Review SQL");
  expect(
    (invoke.mock.calls[0][1] as any).request.changes[0].values.created_at,
  ).toBe(editor.value);
});
it("lets the calendar fill a NULL date and clears NULL without writing", async () => {
  const dates = {
    ...result,
    columns: [result.columns[0], { name: "day", dataType: "DATE" }],
    rows: [[result.rows[0][0], { kind: "null" as const, value: "" }]],
  };
  const info = {
    ...metadata,
    columns: [
      metadata.columns[0],
      { ...metadata.columns[1], name: "day", dataType: "date" },
    ],
  };
  await act(async () =>
    root.render(<DatabaseDataGrid {...props} result={dates} metadata={info} />),
  );
  await open(1);
  await click("Choose date");
  const selected = document
    .querySelector<HTMLButtonElement>(
      '.database-calendar-grid [aria-pressed="true"]',
    )!
    .getAttribute("aria-label")!
    .slice("Choose ".length);
  expect(document.querySelector('[aria-label="Date picker time"]')).toBeNull();
  await click("Use date");
  expect(
    document.querySelector<HTMLTextAreaElement>('[aria-label^="Edit "]')?.value,
  ).toBe(selected);
  expect(
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked,
  ).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});

it.each([false, true])(
  "keeps the calendar edit open through WebKit mouse blur (NULL=%s)",
  async (nullValue) => {
    const dates = {
      ...result,
      columns: [result.columns[0], { name: "day", dataType: "DATE" }],
      rows: [
        [
          result.rows[0][0],
          {
            kind: nullValue ? ("null" as const) : ("text" as const),
            value: nullValue ? "" : "2026-10-28",
          },
        ],
      ],
    };
    const info = {
      ...metadata,
      columns: [
        metadata.columns[0],
        { ...metadata.columns[1], name: "day", dataType: "date" },
      ],
    };
    await act(async () =>
      root.render(
        <DatabaseDataGrid {...props} result={dates} metadata={info} />,
      ),
    );
    const mouseClick = async (label: string) => {
      const button = [
        ...document.querySelectorAll<HTMLButtonElement>("button"),
      ].find(
        (button) =>
          button.getAttribute("aria-label") === label ||
          button.textContent === label,
      )!;
      expect(button).toBeDefined();
      await act(async () => {
        button.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
        const down = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
        });
        button.dispatchEvent(down);
        // WebKit's default mouse action may blur to body without focusing buttons.
        if (
          !down.defaultPrevented &&
          document.activeElement instanceof HTMLElement
        )
          document.activeElement.blur();
        button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        button.click();
      });
    };
    await open(1);
    await mouseClick("Choose date");
    expect(
      document.querySelector('[aria-label="Choose cell date"]'),
    ).not.toBeNull();
    const editor = document.querySelector<HTMLTextAreaElement>(
      '[aria-label^="Edit "]',
    )!;
    await act(async () =>
      editor.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
      ),
    );
    expect(
      document.querySelector('[aria-label="Choose cell date"]'),
    ).not.toBeNull();
    const day = document
      .querySelector<HTMLButtonElement>(
        '.database-calendar-grid button:not([aria-pressed="true"]):not(.other-month)',
      )!
      .getAttribute("aria-label")!;
    await mouseClick(day);
    await mouseClick("Use date");
    expect(
      document.querySelector<HTMLTextAreaElement>('[aria-label^="Edit "]')
        ?.value,
    ).toBe(day.slice("Choose ".length));
    expect(
      document.querySelector<HTMLInputElement>('input[type="checkbox"]')
        ?.checked,
    ).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  },
);

it.each(["label", "checkbox"])(
  "sets a timestamp to NULL through a WebKit mouse click on the %s",
  async (target) => {
    const original = "2026-10-28 00:00:00";
    const dates = {
      ...result,
      columns: [
        result.columns[0],
        { name: "deleted_at", dataType: "TIMESTAMP" },
      ],
      rows: [[result.rows[0][0], { kind: "text" as const, value: original }]],
    };
    const info = {
      ...metadata,
      columns: [
        metadata.columns[0],
        { ...metadata.columns[1], name: "deleted_at", dataType: "timestamp" },
      ],
    };
    await act(async () =>
      root.render(
        <DatabaseDataGrid {...props} result={dates} metadata={info} />,
      ),
    );
    await open(1);
    const toggle = async () =>
      act(async () => {
        const checkbox = document.querySelector<HTMLInputElement>(
          '[aria-label="Set cell to NULL"]',
        )!;
        const element =
          target === "label" ? checkbox.closest("label")! : checkbox;
        const down = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
        });
        element.dispatchEvent(down);
        if (
          !down.defaultPrevented &&
          document.activeElement instanceof HTMLElement
        )
          document.activeElement.blur();
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        element.click();
      });
    await toggle();
    const editor = () =>
      document.querySelector<HTMLTextAreaElement>(
        '[aria-label="Edit deleted_at row 1"]',
      );
    expect(
      document.querySelector<HTMLInputElement>(
        '[aria-label="Set cell to NULL"]',
      )?.checked,
    ).toBe(true);
    expect(editor()?.readOnly).toBe(true);
    expect(editor()?.value).toBe("");
    expect(editor()?.placeholder).toBe("NULL");
    expect(invoke).not.toHaveBeenCalled();
    await toggle();
    expect(editor()?.value).toBe(original);
    expect(editor()?.readOnly).toBe(false);
    await toggle();
    await click("Queue cell change");
    await click("Review SQL");
    expect(
      (invoke.mock.calls[0][1] as any).request.changes[0].values.deleted_at,
    ).toBeNull();
    await click("Apply changes");
    expect(
      (invoke.mock.calls.find(([command]) => command === "database_apply_rows")![1] as any).request.changes[0].values.deleted_at,
    ).toBeNull();
    expect(props.onApplied).toHaveBeenCalledOnce();
  },
);

it("merges edits to multiple cells into one row update and can revert or undo deletion", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await open(); await type("after"); await click("Queue cell change");
  await open(0); await type("77"); await click("Queue cell change");
  expect(document.querySelectorAll('.database-cell-pending')).toHaveLength(2);
  await click("Delete row 1"); expect(document.querySelector('.database-row-delete')).not.toBeNull();
  await click("Undo delete row 1"); expect(document.querySelectorAll('.database-cell-pending')).toHaveLength(2);
  await click("Review SQL");
  expect((invoke.mock.calls[0][1] as any).request.changes).toEqual([expect.objectContaining({ kind: "update-cells", values: { id: "77", name: "after" }, original: expect.objectContaining({ id: "9007199254740993", name: "before" }) })]);
  await click("Revert row 1"); expect(props.onDirty).toHaveBeenLastCalledWith(false);
});
it("inserts draft rows with omitted defaults, NULL and empty strings, without writing until Apply", async () => {
  await act(async () => root.render(<DatabaseDataGrid {...props} />));
  await click("Insert row");
  expect(document.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(document.querySelectorAll('.database-default')).toHaveLength(3);
  const cell = async (column: number) => act(async () => document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[column].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await cell(1); await type("new row"); await click("Queue cell change");
  await cell(0); await type("5"); await click("Use default");
  await cell(1); await type(""); await click("Queue cell change");
  expect(invoke).not.toHaveBeenCalled();
  await click("Review SQL");
  expect((invoke.mock.calls[0][1] as any).request.changes).toEqual([{ kind: "insert", original: {}, values: { name: "" } }]);
  await click("Apply changes"); expect(props.onApplied).toHaveBeenCalledOnce();
});
it("applies inserts, merged updates and deletions in one batch and retains all drafts after a failure", async () => {
  const rows = { ...result, rows: [result.rows[0], [{ kind: "text" as const, value: "2" }, { kind: "text" as const, value: "remove" }, { kind: "null" as const, value: "" }]] };
  await act(async () => root.render(<DatabaseDataGrid {...props} result={rows} />));
  await open(); await type("after"); await click("Queue cell change");
  await click("Delete row 2"); await click("Insert row");
  await act(async () => document.querySelectorAll('tbody tr')[2].querySelectorAll('td')[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await type("inserted"); await click("Queue cell change");
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockImplementation(async (command) => { if (command === "database_apply_rows") throw new Error("Row changed externally; batch rolled back"); return plan; });
  await click("Apply changes");
  const payload = (invoke.mock.calls.find(([command]) => command === "database_apply_rows")![1] as any).request;
  expect(payload.changes.map((change: any) => change.kind)).toEqual(["update-cells", "delete", "insert"]);
  expect(payload.changes[1].values).toEqual({});
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("rolled back");
  expect(document.querySelectorAll('tbody tr')).toHaveLength(3);
  expect(document.querySelector('.database-row-delete')).not.toBeNull();
  expect(props.onDirty).toHaveBeenLastCalledWith(true); expect(props.onApplied).not.toHaveBeenCalled();
  await click("Discard changes"); expect(document.querySelectorAll('tbody tr')).toHaveLength(2); expect(props.onDirty).toHaveBeenLastCalledWith(false);
});
it("does not queue a deletion for a row containing unavailable original values", async () => {
  const rows = { ...result, rows: [[...result.rows[0].slice(0, 2), { kind: "unsupported" as const, value: "Too large" }]] };
  await act(async () => root.render(<DatabaseDataGrid {...props} result={rows} />));
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Delete row 1"]')!.disabled).toBe(true);
  await click("Insert row"); await click("Delete row 2");
  expect(document.querySelectorAll('tbody tr')).toHaveLength(1); expect(invoke).not.toHaveBeenCalled();
});

it("virtualizes large results while retaining offscreen selections, edits, and draft inserts", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(450);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { x: 0, y: 0, top: 0, left: 0, right: 160, bottom: this.tagName === "TR" ? 36 : 40, width: 160, height: this.tagName === "TR" ? 36 : 40, toJSON() {} };
  });
  const scrollTo = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrollTo });
  try {
    const large = { ...result, rows: Array.from({ length: 1000 }, (_, index) => [
      { kind: "text" as const, value: String(index + 1) },
      { kind: "text" as const, value: `row ${index + 1}` },
      { kind: "text" as const, value: "{}" },
    ]) };
    await act(async () => root.render(<DatabaseDataGrid {...props} result={large} />));
    const table = document.querySelector<HTMLTableElement>(".data-grid table")!;
    expect(table.classList.contains("database-sized-columns")).toBe(true);
    const widths = [...table.querySelectorAll("col")].map(column => column.style.width);
    expect(widths).toHaveLength(5);
    expect(document.querySelectorAll('tbody tr[data-index]').length).toBeLessThan(50);
    const host = document.querySelector<HTMLElement>(".data-grid")!;
    await act(async () => { host.scrollTop = 18000; host.dispatchEvent(new Event("scroll")); });
    expect([...table.querySelectorAll("col")].map(column => column.style.width)).toEqual(widths);
    await act(async () => { host.scrollTop = 0; host.dispatchEvent(new Event("scroll")); });
    const first = document.querySelector<HTMLButtonElement>('[aria-label="Select row 1"]')!;
    expect(first).not.toBeNull();
    await act(async () => first.click());
    await open();
    await type("pending offscreen edit");
    const editingWidths = [...table.querySelectorAll("col")].map(column => column.style.width);
    await act(async () => { host.scrollTop = 18000; host.dispatchEvent(new Event("scroll")); });
    expect([...table.querySelectorAll("col")].map(column => column.style.width)).toEqual(editingWidths);
    expect(document.querySelector('[aria-label="Edit name row 1"]')).not.toBeNull();
    expect(document.querySelectorAll('tbody tr[data-index]').length).toBeLessThan(55);
    await act(async () => document.querySelector<HTMLTextAreaElement>('[aria-label="Edit name row 1"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(props.onDirty).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[aria-label="Selected rows"]')?.textContent).toContain("1 row selected");
    expect(invoke).not.toHaveBeenCalled();
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Insert row"))!.click());
    expect(scrollTo).toHaveBeenCalled();
    expect(props.onDirty).toHaveBeenLastCalledWith(true);
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  }
});
