// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { StickiesProvider, useStickies } from "./StickiesWorkspace";
import * as stickies from "../lib/stickies";
import { createWorkspaceRuntime } from "../lib/workspaceRegistry";
import { waitForPendingToolSaves } from "../lib/toolSaves";
vi.mock("./NotesProvider", () => ({ useNotesVisibility: () => ({ visible: false, setVisible: vi.fn() }) }));
vi.mock("./VaultProvider", () => ({ useVaultVisibility: () => ({ visible: false, setVisible: vi.fn() }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("starts clean, retains failed saves and flushes edits made during a pending save", async () => {
  localStorage.clear();
  const runtime = createWorkspaceRuntime();
  let model!: ReturnType<typeof useStickies>;
  function Harness() { model = useStickies(); return null; }
  const host = document.createElement('div'), root = createRoot(host);
  const save = vi.spyOn(stickies, 'saveStickies');
  try {
    await act(async () => root.render(<StickiesProvider runtime={runtime}><Harness/></StickiesProvider>));
    expect(runtime.hasUnsavedSettings()).toBe(false);
    const board = { ...stickies.defaultBoard(), notes: [{ id: 'note', title: 'Keep', color: '#e7d175', items: [] }] };
    await act(async () => model.update(board));
    save.mockRejectedValueOnce(new Error('Disk full'));
    await act(async () => { expect(await model.retry()).toBe(false); });
    expect(model.error).toContain('Disk full');
    expect(model.board.notes[0].title).toBe('Keep');
    expect(runtime.hasUnsavedSettings()).toBe(true);
    let finish!: () => void;
    save.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    let flushing!: Promise<boolean>;
    await act(async () => { flushing = waitForPendingToolSaves(); });
    const next = { ...board, notes: [{ ...board.notes[0], title: 'Newer' }] };
    await act(async () => model.update(next));
    save.mockResolvedValue(undefined);
    await act(async () => { finish(); expect(await flushing).toBe(true); });
    // The next flush observes the version typed during the previous write.
    await act(async () => { expect(await waitForPendingToolSaves()).toBe(true); });
    expect(save).toHaveBeenLastCalledWith(next, board);
    expect(runtime.hasUnsavedSettings()).toBe(false);
  } finally { await act(async () => root.unmount()); save.mockRestore(); }
});

it("undoes and redoes saved status edits, discards the forward branch and resets on external writes", async () => {
  localStorage.clear();
  const runtime = createWorkspaceRuntime();
  let model!: ReturnType<typeof useStickies>;
  function Harness() { model = useStickies(); return null; }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<StickiesProvider runtime={runtime}><Harness/></StickiesProvider>));
    const board = { ...stickies.defaultBoard(), notes: [{ id: "note", title: "Work", color: "yellow", items: [stickies.newItem()] }] };
    await act(async () => model.update(board));
    const closed = { ...board, notes: [{ ...board.notes[0], items: [{ ...board.notes[0].items[0], tagId: "closed" }] }] };
    await act(async () => { model.update(closed); });
    await act(async () => { expect(await model.retry()).toBe(true); });
    await act(async () => model.undo());
    expect(model.board).toEqual(board);
    expect(model.canRedo).toBe(true);
    await act(async () => { expect(await model.retry()).toBe(true); });
    expect(JSON.parse(localStorage.getItem("octode-preview-stickies")!)).toEqual(board);
    await act(async () => model.redo());
    expect(model.board).toEqual(closed);
    await act(async () => model.undo());
    await act(async () => model.update({ ...board, notes: [{ ...board.notes[0], title: "New branch" }] }));
    expect(model.canRedo).toBe(false);
    await act(async () => window.dispatchEvent(new CustomEvent("octode-mcp-stickies-saved", { detail: { previous: board, board } })));
    expect(model.canUndo).toBe(false);
    expect(model.canRedo).toBe(false);
  } finally { await act(async () => root.unmount()); localStorage.clear(); }
});
