import { useCallback, useLayoutEffect, useRef } from "react";

/** Stable identity for UI event props, with the latest committed handler.
 * Do not use this to hide reactive dependencies in effects.
 */
export function useEventCallback<Args extends unknown[], Result>(handler: (...args: Args) => Result) {
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
