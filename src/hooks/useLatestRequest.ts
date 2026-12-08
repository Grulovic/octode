import { useCallback, useEffect, useRef } from "react";

/** Invalidates results, not network operations. Cancellation remains explicit. */
export function useLatestRequest() {
  const epoch = useRef(0), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current++; }; }, []);
  const invalidate = useCallback(() => { epoch.current++; }, []);
  const begin = useCallback(() => {
    const version = ++epoch.current;
    return () => alive.current && epoch.current === version;
  }, []);
  return { begin, invalidate };
}
