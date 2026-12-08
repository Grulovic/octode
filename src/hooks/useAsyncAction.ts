import { useEffect, useRef, type RefObject } from "react";
import { useEventCallback } from "./useEventCallback";

/** Exclusion/lifecycle only. Callers retain their own cancellation and review rules. */
export function useAsyncAction(options: {
  onBusy: (busy: boolean) => void;
  blocked?: boolean;
  lock?: RefObject<boolean>;
  onDispose?: () => void;
}) {
  const ownLock = useRef(false), alive = useRef(true);
  const lock = options.lock ?? ownLock;
  const latest = useRef(options); latest.current = options;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; latest.current.onDispose?.(); };
  }, []);
  const run = useEventCallback(async (job: () => Promise<void>, handlers: {
    start?: () => void; error?: (error: unknown) => void; settled?: () => Promise<void>;
  } = {}) => {
    if (!alive.current || lock.current || latest.current.blocked) return;
    lock.current = true;
    latest.current.onBusy(true);
    try { handlers.start?.(); await job(); }
    catch (error) { if (alive.current) handlers.error?.(error); }
    finally {
      try { await handlers.settled?.(); }
      catch (error) { if (alive.current) handlers.error?.(error); }
      finally { lock.current = false; if (alive.current) latest.current.onBusy(false); }
    }
  });
  return { run, lock };
}
