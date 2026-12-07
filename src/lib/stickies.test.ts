// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { indentItem, moveItem, stickyDisplayItems, type StickyItem } from "./stickies";
const items = (...depths: number[]): StickyItem[] => depths.map((depth, i) => ({ id: String(i), text: String(i), depth, tagId: "todo" }));
describe("Stickies nested ordering", () => {
  it("moves an entire subtree and preserves its relative depths", () => {
    const result = moveItem(items(0, 1, 2, 0, 0), "0", "4", 0, true);
    expect(result.map(i => i.id)).toEqual(["3", "4", "0", "1", "2"]);
    expect(result.map(i => i.depth)).toEqual([0, 0, 0, 1, 2]);
  });
  it("indents a subtree in place when dragged right over itself", () => {
    const result = moveItem(items(0, 0, 1, 0), "1", "1", 1);
    expect(result.map(i => i.depth)).toEqual([0, 1, 2, 0]);
  });
  it("refuses cycles and keeps the first item at root", () => {
    const source = items(0, 1, 2, 0);
    expect(moveItem(source, "0", "2", 3)).toBe(source);
    expect(indentItem(source, "0", 1).map(i => i.depth)).toEqual([0, 1, 2, 0]);
  });
  it("outdents children together and never leaves skipped nesting levels", () => {
    expect(indentItem(items(0, 1, 2, 2, 0), "1", -1).map(i => i.depth)).toEqual([0, 0, 1, 1, 0]);
    const result = moveItem(items(0, 1, 2, 0), "3", "2", 0);
    expect(result.every((i, at) => i.depth <= (at ? result[at - 1].depth + 1 : 0))).toBe(true);
  });
});

it("retains concurrent local title edits while accepting an MCP width and color update", async () => {
  const { defaultBoard, reconcileStickies } = await import('./stickies');
  const base = { ...defaultBoard(), notes: [{ id: 'note', title: 'Before', color: 'yellow', width: 370, items: items(0) }] };
  const local = { ...base, notes: [{ ...base.notes[0], title: 'Typed while saving' }] };
  const remote = { ...base, notes: [{ ...base.notes[0], color: 'blue', width: 520 }] };
  expect(reconcileStickies(base, local, remote).notes[0]).toMatchObject({ title: 'Typed while saving', color: 'blue', width: 520 });
});

it("places closed siblings last while keeping open descendants under their closed parent", () => {
  const source = items(0, 1, 2, 1, 0, 0);
  source[0].tagId = "closed";
  source[1].tagId = "closed";
  source[4].tagId = "closed";
  expect(stickyDisplayItems(source).map(item => item.id)).toEqual(["5", "0", "3", "1", "2", "4"]);
  expect(source.map(item => item.id)).toEqual(["0", "1", "2", "3", "4", "5"]);
});
