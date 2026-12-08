// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useStickyItemActions } from "./useStickyItemActions";
import { defaultBoard, type StickyBoard } from "../lib/stickies";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("keeps stable editor callbacks current and preserves consecutive edits before React renders", async () => {
  let actions!: ReturnType<typeof useStickyItemActions>, board!: StickyBoard;
  const initial: StickyBoard = { ...defaultBoard(), notes: [
    { id: "note", title: "Keep", color: "yellow", items: [
      { id: "a", text: "A", depth: 0, tagId: "todo" },
      { id: "b", text: "B", depth: 0, tagId: "todo" },
    ] },
  ] };
  function Harness() {
    const [value, setValue] = useState(initial);
    board = value; actions = useStickyItemActions(value, setValue); return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Harness />));
    const change = actions.change;
    await act(async () => { change("note", "a", { text: "First" }); change("note", "b", { text: "Second" }); });
    expect(board.notes[0].items.map(item => item.text)).toEqual(["First", "Second"]);
    expect(actions.change).toBe(change);
    await act(async () => change("note", "a", { text: "Third" }));
    expect(board.notes[0].items.map(item => item.text)).toEqual(["Third", "Second"]);
    expect(board.notes[0].title).toBe("Keep");
  } finally { await act(async () => root.unmount()); }
});
