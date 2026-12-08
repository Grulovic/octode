// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import NotesListRow from "./NotesListRow";
import type { Note } from "../lib/notes";

const counts = vi.hoisted(() => new Map<string, number>());
vi.mock("./FileIcon", () => ({ default: ({ path }: { path: string }) => { counts.set(path, (counts.get(path) ?? 0) + 1); return <span />; } }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("updates the edited note row while leaving an unchanged sibling alone", async () => {
  const host = document.createElement("div"), root = createRoot(host);
  const a: Note = { id: "a", title: "a.md", text: "Before" }, b: Note = { id: "b", title: "b.md", text: "Keep" };
  const props = { selected: false, dirty: false, busy: false, deleteDisabled: false, folders: [], onStart: vi.fn(), onSelect: vi.fn(), onMove: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn() };
  const rows = (note: Note) => <><NotesListRow {...props} note={note} /><NotesListRow {...props} note={b} /></>;
  try {
    await act(async () => root.render(rows(a)));
    await act(async () => root.render(rows({ ...a, text: "After" })));
    expect(counts.get("a.md")).toBe(2);
    expect(counts.get("b.md")).toBe(1);
    expect(host.textContent).toContain("After");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Duplicate note b.md"]')!.click());
    expect(props.onDuplicate).toHaveBeenCalledWith(b);
  } finally { await act(async () => root.unmount()); counts.clear(); }
});
