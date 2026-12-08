import { callNative } from "../lib/nativeCommands";
import { useMemo, useRef, useState } from "react";
import { commitGraphRows } from "../lib/gitGraph";
import type { GitHistoryPage, GitSnapshot } from "../devTypes";
import { useLatestRequest } from "./useLatestRequest";
import { useEventCallback } from "./useEventCallback";
type HistoryView = GitHistoryPage & { head: string; query: string };
export function useGitHistory(projectId: string, root: string, state: GitSnapshot | null,
  task: (title: string, job: () => Promise<void>) => Promise<void>) {
  const [historySource, setHistorySource] = useState<{ name: string; head: string } | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyView, setHistoryView] = useState<HistoryView | null>(null);
  const head = historySource?.head ?? state?.head;
  const current = useRef({ projectId, root, head }); current.current = { projectId, root, head };
  const requests = useLatestRequest();
  const currentHistory = historyView?.head === head ? historyView : null;
  const historyCommits = currentHistory?.commits ?? state?.history ?? [];
  const hasOlderCommits = currentHistory?.hasMore ?? state?.historyHasMore;
  const graph = useMemo(() => commitGraphRows(historyCommits, !!currentHistory?.query), [historyCommits, currentHistory?.query]);
  const readHistory = (head: string, exclude: string | null, offset: number, query: string) =>
    callNative("git_history", { projectId, root, head, exclude, offset, query });
  const loadHistory = useEventCallback((query: string, append = false) => task("Couldn’t load history", async () => {
    if (!head) return;
    const valid = requests.begin();
    if (!query && !append && !historySource) { setHistoryView(null); return; }
    const page = await readHistory(head, null, append ? historyCommits.length : 0, query);
    if (!valid() || current.current.head !== head || current.current.root !== root || current.current.projectId !== projectId) return;
    setHistoryView({ head, query, commits: append ? [...historyCommits, ...page.commits] : page.commits, hasMore: page.hasMore });
  }));
  return { historySource, setHistorySource, historyQuery, setHistoryQuery, historyView, setHistoryView,
    currentHistory, historyCommits, hasOlderCommits, graph, readHistory, loadHistory };
}
