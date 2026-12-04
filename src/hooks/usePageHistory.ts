import { useCallback, useRef, useState } from "react";
import type { Tool } from "../types";

export type Page = Tool | "projects" | "notes" | "stickies" | "vault" | "settings";
export interface PageLocation {
  workspace: string;
  page: Page;
  terminal: boolean;
  label: string;
}
const same = (a: PageLocation | undefined, b: PageLocation) =>
  a?.workspace === b.workspace && a.page === b.page && a.terminal === b.terminal;

/** Session-only navigation; never saves content or executes tool actions. */
export function usePageHistory() {
  const state = useRef({ entries: [] as PageLocation[], index: -1 });
  const [, render] = useState(0);
  const record = useCallback((location: PageLocation) => {
    const { entries, index } = state.current;
    if (same(entries[index], location)) return;
    const next = [...entries.slice(0, index + 1), location].slice(-200);
    state.current = { entries: next, index: next.length - 1 };
    render((value) => value + 1);
  }, []);
  const step = useCallback((direction: -1 | 1) => {
    const next = state.current.index + direction;
    const location = state.current.entries[next];
    if (!location) return null;
    state.current.index = next;
    render((value) => value + 1);
    return location;
  }, []);
  const prune = useCallback((workspaces: string[]) => {
    const { entries, index } = state.current;
    const remaining = entries.filter((entry) => workspaces.includes(entry.workspace));
    if (remaining.length === entries.length) return;
    const nextIndex = entries.slice(0, index + 1).filter((entry) => workspaces.includes(entry.workspace)).length - 1;
    state.current = { entries: remaining, index: nextIndex };
    render((value) => value + 1);
  }, []);
  const reset = useCallback(() => {
    state.current = { entries: [], index: -1 };
    render((value) => value + 1);
  }, []);
  return { record, step, prune, reset,
    back: state.current.entries[state.current.index - 1],
    forward: state.current.entries[state.current.index + 1] };
}
