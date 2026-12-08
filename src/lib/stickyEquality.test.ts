// @vitest-environment jsdom
import { expect, it } from "vitest";
import { defaultBoard, type StickyBoard } from "./stickies";
import { stickyBoardsEqual } from "./stickyEquality";

it("compares immutable boards including rich text, order, widths, tags and undo baselines", () => {
  const board: StickyBoard = { ...defaultBoard(), notes: [
    { id: "a", title: "A", color: "yellow", items: [{ id: "i", text: "same plain text", depth: 0, tagId: "todo", content: { type: "doc", content: [] } }] },
    { id: "b", title: "B", color: "blue", items: [] },
  ] };
  expect(stickyBoardsEqual(board, structuredClone(board))).toBe(true);
  expect(stickyBoardsEqual(board, { ...board, notes: [...board.notes].reverse() })).toBe(false);
  expect(stickyBoardsEqual(board, { ...board, tags: board.tags.map(tag => ({ ...tag, name: "changed" })) })).toBe(false);
  const edited = { ...board, notes: board.notes.map((note, index) => index ? note : { ...note, width: 400 }) };
  expect(stickyBoardsEqual(board, edited)).toBe(false);
  expect(stickyBoardsEqual(board, { ...edited, notes: board.notes })).toBe(true);
  const rich = structuredClone(board);
  rich.notes[0].items[0].content = { type: "doc", content: [{ type: "paragraph" }] };
  expect(stickyBoardsEqual(board, rich)).toBe(false);
});
