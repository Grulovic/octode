import { useCallback, useRef } from "react";
import { indentItem, newItem, type StickyBoard, type StickyItem } from "../lib/stickies";

/** Stable editor callbacks always read the latest board, including concurrent edits. */
export function useStickyItemActions(board: StickyBoard, update: (board: StickyBoard) => void) {
  const latest = useRef({ board, update });
  latest.current = { board, update };
  const edit = useCallback((noteId: string, change: (items: StickyItem[]) => StickyItem[]) => {
    const { board, update } = latest.current;
    const next = { ...board, notes: board.notes.map(note => note.id === noteId ? { ...note, items: change(note.items) } : note) };
    latest.current = { board: next, update };
    update(next);
  }, []);
  const change = useCallback((noteId: string, id: string, patch: Pick<StickyItem, "text" | "content">) => {
    edit(noteId, items => items.map(item => item.id === id ? { ...item, ...patch } : item));
  }, [edit]);
  const indent = useCallback((noteId: string, id: string, direction: number) => {
    edit(noteId, items => indentItem(items, id, direction));
  }, [edit]);
  const insert = useCallback((noteId: string, id: string) => {
    let inserted: string | undefined;
    edit(noteId, items => {
      const index = items.findIndex(item => item.id === id);
      if (index < 0) return items;
      let end = index + 1;
      while (end < items.length && items[end].depth > items[index].depth) end++;
      const next = { ...newItem(), depth: items[index].depth };
      inserted = next.id;
      return [...items.slice(0, end), next, ...items.slice(end)];
    });
    if (inserted) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sticky-item="${inserted}"] [contenteditable]`)?.focus());
  }, [edit]);
  return { change, indent, insert };
}
