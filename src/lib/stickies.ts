import { callNative } from "./nativeCommands";
import type { JSONContent } from "@tiptap/core";
import { projectColor } from "./projectColors";
import { desktop } from "./bridge";
export interface StickyTag { id: string; name: string; color: string }
export interface StickyItem { id: string; text: string; content?: JSONContent; tagId: string; depth: number }
export interface StickyNote { id: string; title: string; color: string; width?: number; items: StickyItem[] }
export interface StickyBoard { notes: StickyNote[]; tags: StickyTag[] }
export const noteColors = { yellow: "#d9cd91", pink: "#d6a9b8", blue: "#a3bfd3", green: "#b2c89c", purple: "#bcb0d1", peach: "#dbb596" };
export const stickyColor = (color: string) => noteColors[color as keyof typeof noteColors] ?? projectColor(color);
export const defaultBoard = (): StickyBoard => ({ notes: [], tags: [
  { id: "todo", name: "Todo", color: "#9296a0" }, { id: "testing", name: "Testing", color: "#82aaff" },
  { id: "review", name: "Review", color: "#e5a063" }, { id: "closed", name: "Closed", color: "#91bc87" },
] });
export const newItem = (): StickyItem => ({ id: crypto.randomUUID(), text: "", tagId: "todo", depth: 0 });
export function moveItem(items: StickyItem[], source: string, target: string, depth: number, after = false) {
  const start = items.findIndex(i => i.id === source), destination = items.findIndex(i => i.id === target);
  if (start < 0 || destination < 0) return items;
  let end = start + 1;
  while (end < items.length && items[end].depth > items[start].depth) end++;
  if (destination === start) return indentItem(items, source, depth - items[start].depth);
  if (destination > start && destination < end) return items;
  const rest = items.filter((_, i) => i < start || i >= end);
  const at = rest.findIndex(i => i.id === target) + (after ? 1 : 0);
  const nextDepth = Math.max(0, Math.min(depth, at ? rest[at - 1].depth + 1 : 0, 6));
  const delta = nextDepth - items[start].depth;
  return normalizeDepths([...rest.slice(0, at), ...items.slice(start, end).map(i => ({ ...i, depth: Math.min(6, i.depth + delta) })), ...rest.slice(at)]);
}
export function indentItem(items: StickyItem[], id: string, change: number) {
  const at = items.findIndex(i => i.id === id);
  if (at < 0) return items;
  const depth = Math.max(0, Math.min(items[at].depth + change, at ? items[at - 1].depth + 1 : 0, 6));
  let end = at + 1;
  while (end < items.length && items[end].depth > items[at].depth) end++;
  return normalizeDepths(items.map((item, index) => index >= at && index < end ? { ...item, depth: Math.min(6, item.depth + depth - items[at].depth) } : item));
}
export const loadStickies = () => desktop ? callNative("load_stickies", {}) : Promise.resolve(JSON.parse(localStorage.getItem("octode-preview-stickies") ?? "null") as StickyBoard | null);
export async function saveStickies(board: StickyBoard, expected: StickyBoard | null) {
  if (desktop) await callNative("save_stickies", { board, expected });
  else localStorage.setItem("octode-preview-stickies", JSON.stringify(board));
}

function normalizeDepths(items: StickyItem[]) {
  let previous = -1;
  return items.map(item => { const depth = Math.min(item.depth, previous + 1); previous = depth; return depth === item.depth ? item : { ...item, depth }; });
}

/** Apply remote writes while retaining only fields changed locally since their baseline. */
export function reconcileStickies(base: StickyBoard | null, local: StickyBoard, remote: StickyBoard): StickyBoard {
  function merge<T extends { id: string }>(before: T[], current: T[], incoming: T[]): T[] {
    const removed = new Set(before.filter(item => !current.some(i => i.id === item.id)).map(i => i.id));
    const merged = incoming.filter(item => !removed.has(item.id)).map(item => {
      const old = before.find(i => i.id === item.id), draft = current.find(i => i.id === item.id);
      if (!draft || !old) return item;
      const edits = Object.fromEntries(Object.entries(draft).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify((old as Record<string, unknown>)[key])));
      return { ...item, ...edits };
    });
    for (const draft of current) if (!merged.some(i => i.id === draft.id) && JSON.stringify(draft) !== JSON.stringify(before.find(i => i.id === draft.id))) merged.push(draft);
    if (JSON.stringify(current.map(i => i.id)) !== JSON.stringify(before.map(i => i.id))) {
      const rank = new Map(current.map((item, index) => [item.id, index]));
      merged.sort((a,b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
    }
    return merged;
  }
  return { notes: merge(base?.notes ?? [], local.notes, remote.notes), tags: merge(base?.tags ?? [], local.tags, remote.tags) };
}

/** Stable sibling ordering: move a closed item with its subtree, never orphan children. */
export function stickyDisplayItems(items: StickyItem[]): StickyItem[] {
  const roots: { item: StickyItem; children: number[] }[] = [];
  const top: number[] = [], stack: number[] = [];
  for (const item of items) {
    while (stack.length && roots[stack[stack.length - 1]].item.depth >= item.depth) stack.pop();
    const index = roots.length;
    roots.push({ item, children: [] });
    (stack.length ? roots[stack[stack.length - 1]].children : top).push(index);
    stack.push(index);
  }
  const result: StickyItem[] = [];
  const visit = (siblings: number[]) => {
    for (const index of [...siblings].sort((a, b) => Number(roots[a].item.tagId === "closed") - Number(roots[b].item.tagId === "closed"))) {
      result.push(roots[index].item); visit(roots[index].children);
    }
  };
  visit(top);
  return result;
}
