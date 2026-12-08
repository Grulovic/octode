import { useEffect, useRef, type RefObject } from "react";
import { useEventCallback } from "./useEventCallback";

export interface DragPoint { clientX: number; clientY: number }
export interface PointerDrag { x: number; y: number; moved: boolean }
/** Interaction mechanics only; domain target validation and writes stay in callers. */
export function usePointerDrag<Source extends PointerDrag, Target>(options: {
  drag: RefObject<Source | null>; scroll: RefObject<HTMLElement | null>; suppressClick: RefObject<boolean>;
  targetAt: (event: DragPoint) => Target | null;
  place: (source: Source, target: Target) => void;
  onTarget: (target: Target | null) => void;
}) {
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useEventCallback(() => { options.drag.current = null; options.onTarget(null); });
  const move = useEventCallback((event: MouseEvent) => {
    const source = options.drag.current;
    if (!source || (!source.moved && Math.hypot(event.clientX - source.x, event.clientY - source.y) < 6)) return;
    source.moved = true; event.preventDefault();
    const scroll = options.scroll.current, bounds = scroll?.getBoundingClientRect();
    if (scroll && bounds) {
      if (event.clientY < bounds.top + 24) scroll.scrollTop -= 20;
      else if (event.clientY > bounds.bottom - 24) scroll.scrollTop += 20;
    }
    options.onTarget(options.targetAt(event));
  });
  const finish = useEventCallback((event: MouseEvent) => {
    const source = options.drag.current;
    if (!source) return;
    const target = source.moved ? options.targetAt(event) : null;
    options.drag.current = null;
    if (source.moved) {
      options.suppressClick.current = true;
      clearTimeout(reset.current);
      reset.current = setTimeout(() => { options.suppressClick.current = false; }, 0);
      try { if (target !== null) options.place(source, target); }
      finally { options.onTarget(null); }
    } else options.onTarget(null);
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", finish);
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel); window.addEventListener("blur", cancel); window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", finish);
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel); window.removeEventListener("blur", cancel); window.removeEventListener("keydown", key);
      clearTimeout(reset.current); options.drag.current = null; options.suppressClick.current = false;
    };
  }, [move, finish, cancel]);
  return { move, finish, cancel };
}
