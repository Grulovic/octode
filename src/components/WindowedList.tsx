import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import "./windowed-list.css";

/** Fixed-height, single-button rows. Small lists keep ordinary DOM/tab behavior. */
export default function WindowedList<T>({ items, itemKey, rowHeight, className, resetKey, children }: {
  items: T[]; itemKey: (item: T) => string; rowHeight: number; className: string;
  resetKey?: string; children: (item: T, index: number) => ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const windowed = items.length > 200;
  const focusIndex = focusedKey === null ? -1 : items.findIndex(item => itemKey(item) === focusedKey);
  const getItemKey = useCallback((index: number) => itemKey(items[index]), [items, itemKey]);
  const estimateSize = useCallback(() => rowHeight, [rowHeight]);
  const virtualizer = useVirtualizer({
    count: items.length, getScrollElement: () => host.current, estimateSize,
    getItemKey, enabled: windowed, overscan: 8,
    initialRect: { width: 300, height: 600 },
    rangeExtractor: range => {
      const indexes = defaultRangeExtractor(range);
      if (focusIndex >= 0 && !indexes.includes(focusIndex)) indexes.push(focusIndex);
      return indexes.sort((a, b) => a - b);
    },
  });
  useEffect(() => {
    host.current?.scrollTo?.({ top: 0 });
    if (windowed) virtualizer.scrollToOffset(0);
  }, [resetKey]);
  const frame = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); }, []);
  const focus = (index: number) => {
    setFocusedKey(itemKey(items[index]));
    virtualizer.scrollToIndex(index, { align: "auto" });
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      host.current?.querySelector<HTMLElement>(`[data-windowed-index="${index}"] button:not(:disabled)`)?.focus();
    });
  };
  return <div ref={host} className={className} onFocusCapture={event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-windowed-index]");
    const item = row && items[Number(row.dataset.windowedIndex)];
    if (item) setFocusedKey(itemKey(item));
  }} onBlurCapture={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedKey(null);
  }} onKeyDown={event => {
    if (!windowed || event.altKey || event.metaKey || event.ctrlKey) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-windowed-index]");
    if (!row) return;
    const index = Number(row.dataset.windowedIndex);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey) ? index + 1
      : event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey) ? index - 1 : -1;
    if (next < 0 || next >= items.length) return;
    event.preventDefault(); focus(next);
  }}>
    {windowed ? <div className="windowed-list-content" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(row => <div key={row.key} data-windowed-index={row.index}
        className="windowed-list-row" style={{ height: row.size, transform: `translateY(${row.start}px)` }}>
        {children(items[row.index], row.index)}
      </div>)}
    </div> : items.map(children)}
  </div>;
}
