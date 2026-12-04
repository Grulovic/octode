import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GitSnapshot } from "../devTypes";
import { invoke } from "../lib/bridge";

interface Intent { staged: boolean; revision: number }
/** Immediate checkbox feedback; serialized, guarded index writes remain authoritative. */
export function useGitStaging(options: {
  projectId: string; root: string; snapshot: GitSnapshot | null;
  beforeAction: () => Promise<boolean>;
  onSnapshot: (snapshot: GitSnapshot) => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string) => void;
  onChanged: () => Promise<void>;
}) {
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const intents = useRef(new Map<string, Intent>());
  const revision = useRef(0);
  const running = useRef(false);
  const mounted = useRef(true);
  const [pending, setPending] = useState(new Map<string, Intent>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; intents.current.clear(); }; }, []);
  const publish = () => { if (mounted.current) setPending(new Map(intents.current)); };
  const enqueue = (paths: string[], staged: boolean) => {
    if (!paths.length || !latest.current.snapshot) return;
    for (const path of paths) intents.current.set(path, { staged, revision: ++revision.current });
    publish();
    if (running.current) return;
    running.current = true;
    const context = latest.current;
    context.onBusy(true);
    let snapshot = context.snapshot!;
    void (async () => {
      try {
        do {
          while (mounted.current && intents.current.size) {
            if (!(await context.beforeAction())) throw new Error("Save or resolve Code conflicts before changing Git.");
            if (!mounted.current) return;
            const staged = intents.current.values().next().value!.staged;
            const batch = [...intents.current].filter(([, intent]) => intent.staged === staged);
            const paths = batch.map(([path]) => path).filter((path) => snapshot.entries.some((entry) => entry.path === path && !entry.conflict &&
              (staged ? entry.worktree !== " " || entry.index === "?" : entry.index !== " " && entry.index !== "?")));
            if (paths.length) {
              await invoke("git_action", { projectId: context.projectId, root: context.root, request: {
                action: staged ? "stage-many" : "unstage-many", paths,
                expectedHead: snapshot.head, expectedBranch: snapshot.branch, expectedStaged: snapshot.stagedRevision,
              } });
              if (!mounted.current) return;
              snapshot = await invoke<GitSnapshot>("git_snapshot", { projectId: context.projectId, root: context.root });
              if (!mounted.current) return;
              // A concurrent checkout must never redirect a later queued staging request.
              if (snapshot.head !== context.snapshot!.head || snapshot.branch !== context.snapshot!.branch)
                throw new Error("The branch changed while staging. Review Git before trying again.");
              context.onSnapshot(snapshot);
            }
            for (const [path, intent] of batch) if (intents.current.get(path)?.revision === intent.revision) intents.current.delete(path);
            publish();
          }
          if (mounted.current) await context.onChanged();
        } while (mounted.current && intents.current.size);
      } catch (reason) {
        intents.current.clear();
        if (mounted.current) {
          // Refresh even on errors: a failed IPC response does not prove the index was unchanged.
          try { context.onSnapshot(await invoke<GitSnapshot>("git_snapshot", { projectId: context.projectId, root: context.root })); } catch { /* Keep the last known snapshot and report the failure. */ }
          publish();
          context.onError(reason instanceof Error ? reason.message : String(reason));
        }
      } finally {
        running.current = false;
        if (mounted.current) context.onBusy(false);
      }
    })();
  };
  return { pending, enqueue };
}
