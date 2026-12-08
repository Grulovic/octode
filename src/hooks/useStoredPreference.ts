import { useCallback, useEffect, useId, useRef, useState, type SetStateAction } from "react";
import { registerPendingToolSave } from "../lib/toolSaves";

function read<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null"); return valid(value) ? value : fallback; }
  catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* UI preferences remain usable without storage. */ }
}

/** UI preferences only; writes happen in events/timers, never React state updaters. */
export function useStoredPreference<T>(key: string, fallback: T, valid: (value: unknown) => value is T, delay = 0) {
  const writerId = useId();
  const [snapshot, render] = useState(() => ({ key, value: read(key, fallback, valid) }));
  let current = snapshot;
  if (snapshot.key !== key) {
    current = { key, value: read(key, fallback, valid) };
    render(current);
  }
  const latest = useRef(current); latest.current = current;
  const pending = useRef<{ key: string; value: T; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    write(pending.current.key, pending.current.value);
    pending.current = null;
  }, []);
  useEffect(() => () => flush(), [key, flush]);
  useEffect(() => registerPendingToolSave(`ui-preference:${writerId}`, async () => { flush(); return true; }), [writerId, flush]);
  const update = useCallback((action: SetStateAction<T>) => {
    const old = latest.current;
    // A retained handler from a previous scope must not write into this one.
    if (old.key !== key) return;
    const value = typeof action === "function" ? (action as (value: T) => T)(old.value) : action;
    if (Object.is(value, old.value)) return;
    const next = { key, value };
    latest.current = next; render(next);
    if (pending.current?.key === key) { clearTimeout(pending.current.timer); pending.current = null; }
    else flush();
    if (delay) pending.current = { key, value, timer: setTimeout(flush, delay) };
    else write(key, value);
  }, [key, delay, flush]);
  return [current.value, update] as const;
}
