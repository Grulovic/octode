// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { usePointerDrag, type PointerDrag } from "./usePointerDrag";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("shares threshold, scrolling, duplicate-event suppression and cancel behavior for pointer/mouse drags", async () => {
  let source!: { current: PointerDrag | null }, suppress!: { current: boolean };
  const place = vi.fn(), target = vi.fn(); const scroll = document.createElement("div");
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
  function Harness() {
    source = useRef<PointerDrag | null>(null); suppress = useRef(false);
    usePointerDrag({ drag: source, suppressClick: suppress, scroll: { current: scroll }, targetAt: () => "destination", place, onTarget: target }); return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Harness />));
    source.current = { x: 0, y: 60, moved: false };
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 2, clientY: 62 })); expect(target).not.toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 12, clientY: 90, cancelable: true }));
    expect(scroll.scrollTop).toBe(20);
    window.dispatchEvent(new MouseEvent("pointerup", { clientY: 90 })); window.dispatchEvent(new MouseEvent("mouseup", { clientY: 90 }));
    expect(place).toHaveBeenCalledTimes(1); expect(suppress.current).toBe(true);
    source.current = { x: 0, y: 60, moved: true };
    window.dispatchEvent(new Event("blur")); window.dispatchEvent(new MouseEvent("mouseup")); expect(place).toHaveBeenCalledTimes(1);
    source.current = { x: 0, y: 60, moved: true };
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); expect(source.current).toBeNull();
  } finally { await act(async () => root.unmount()); }
  expect(suppress.current).toBe(false);
});
