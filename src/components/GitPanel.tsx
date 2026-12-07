import { watchProjectFiles } from "../lib/fileNotifications";
import GitBranchMenu, { type GitMenuAction } from "./GitBranchMenu";
import { createPortal } from "react-dom";
import { filename } from "../lib/workspace";
import CustomSelect from "./CustomSelect";
import PanelResize, { usePanelSize } from "./PanelResize";
import FileIcon from "./FileIcon";
import GitCommitFiles from "./GitCommitFiles";
import { useGitStaging } from "../hooks/useGitStaging";
import { commitGraphRows } from "../lib/gitGraph";
import GitDiffHunk from "./DeferredGitDiffHunk";
import GitRawDiff from "./GitRawDiff";
import { parseCommitDiff, type CommitDiffFile } from "../lib/gitDiff";
import {
  type ReactNode,
  useCallback,
  useMemo,
  useId,
  useEffect,
  useRef,
  useState,
} from "react";
import { GitBranch, Plus, RefreshCw, Download, Upload, X, RotateCcw, ArrowRight, ChevronDown, ChevronRight, AlertTriangle } from "./DesignIcons";
import { desktop, invoke, listDirectory } from "../lib/bridge";
import { registerTabCloser } from "../lib/closeTab";
import { confirmAction, EmptyTool } from "./ToolLayout";
import type { GitEntry, GitSnapshot, GitConflict, GitCommit, GitComparison, GitHistoryPage } from "../devTypes";
import type { Project } from "../types";
import "./code-tools.css";
import "./git-workspace.css";

const gitFailureTitles: Record<string, string> = {
  switch: "Couldn’t switch branches",
  merge: "Couldn’t merge the branch",
  pull: "Couldn’t pull changes",
  push: "Couldn’t push commits",
  fetch: "Couldn’t fetch updates",
  "create-branch": "Couldn’t create the branch",
  "rename-branch": "Couldn’t rename the branch",
  "delete-branch": "Couldn’t delete the branch",
  "track-branch": "Couldn’t track the remote branch",
  resolve: "Couldn’t stage the conflict resolution",
  "merge-upstream": "Couldn’t merge the upstream",
  "rebase-upstream": "Rebase needs attention",
  "continue-rebase": "Couldn’t continue the rebase",
  "abort-rebase": "Couldn’t abort the rebase",
  "cherry-pick": "Cherry-pick needs attention",
  "continue-cherry-pick": "Couldn’t continue the cherry-pick",
  "abort-cherry-pick": "Couldn’t abort the cherry-pick",
};

type BranchSelection = { kind: "local" | "remote"; name: string };
type BranchForm = { kind: "create"; value: string } | { kind: "rename"; name: string; value: string };

type CompareTarget = { kind: "local" | "remote" | "upstream"; name: string };
type ComparisonView = GitComparison & {
  target: CompareTarget;
  incoming: GitHistoryPage;
  outgoing: GitHistoryPage;
};
type HistoryView = GitHistoryPage & { head: string; query: string };

const isStaged = (entry: GitEntry) => entry.index !== " " && entry.index !== "?";
const isUnstaged = (entry: GitEntry) => entry.worktree !== " " || entry.index === "?";
function StageCheckbox({ checked, mixed, disabled, label, onChange }: {
  checked: boolean; mixed: boolean; disabled: boolean; label: string; onChange: (checked: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (input.current) input.current.indeterminate = mixed; }, [mixed, checked]);
  return <input ref={input} type="checkbox" className="git-stage-checkbox" checked={checked} aria-checked={mixed ? "mixed" : checked}
    disabled={disabled} aria-label={label} title={mixed ? `${label} · partially staged` : label} onChange={(event) => onChange(event.target.checked)} />;
}

export default function GitPanel({
  project,
  overlayHost,
  branchHost,
  branchVisible = false,
  branchDisabled = false,
  onActionError,
  onShowGit,
  root,
  visible,
  revision,
  beforeAction,
  onChanged,
  onOpen,
  onOpenInCode,
  onBusy,
  onCount,
  renderMerge,
}: {
  project: Project;
  overlayHost?: Element;
  branchHost?: Element | null;
  branchVisible?: boolean;
  branchDisabled?: boolean;
  onActionError?: (error: string) => void;
  onShowGit?: () => void;
  root: string;
  visible: boolean;
  revision: number;
  beforeAction: () => Promise<boolean>;
  onChanged: () => Promise<void>;
  onBusy: (busy: boolean) => void;
  onCount?: (count: number) => void;
  onOpen: (path: string) => Promise<void>;
  onOpenInCode?: (path: string) => Promise<void>;
  renderMerge: (path: string, conflict: GitConflict) => ReactNode;
}) {
  const [state, setState] = useState<GitSnapshot | null>(null);
  useEffect(() => { if (state) onCount?.(state.entries.length); }, [state, onCount]);
  const [repositoryError, setRepositoryError] = useState("");
  const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [staging, setStaging] = useState(false);
  const [message, setMessage] = useState("");
  const [commit, setCommit] = useState("");
  const commitInitialized = useRef(false);
  const [pushPrompt, setPushPrompt] = useState(false);
  const [stashPrompt, setStashPrompt] = useState<{ paths?: string[] } | null>(null);
  const [stashName, setStashName] = useState("");
  const [pendingMenuAction, setPendingMenuAction] = useState<GitMenuAction | null>(null);
  const [commitIntent, setCommitIntent] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"commit" | "stashes">("commit");
  const commitInput = useRef<HTMLTextAreaElement>(null);
  const [focusCommit, setFocusCommit] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<BranchSelection | null>(null);
  const [branchForm, setBranchForm] = useState<BranchForm | null>(null);
  const [remote, setRemote] = useState("");
  const [view, setView] = useState<{
    path: string;
    text: string;
    staged: boolean;
    hunks?: { header: string; hunks: string[]; supported: boolean };
    historical?: boolean;
    fileIndex?: number;
    stash?: { hash: string; subject: string; fileIndex: number };
    compared?: boolean;
    commitDiff?: { header: string; files: CommitDiffFile[] };
  } | null>(null);
  const historicalPath = view?.historical ? view.commitDiff?.files[view.fileIndex ?? 0]?.path : undefined;
  const [availableHistoricalPath, setAvailableHistoricalPath] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    setAvailableHistoricalPath(undefined);
    if (historicalPath) {
      const absolute = `${root}/${historicalPath}`;
      void listDirectory(project, absolute.slice(0, absolute.lastIndexOf("/"))).then(entries => {
        if (!cancelled && entries.some(entry => entry.path === absolute && !entry.directory)) setAvailableHistoricalPath(absolute);
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [historicalPath, root, project, revision]);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [chosenHunks, setChosenHunks] = useState<number[]>([]);
  const [merge, setMerge] = useState<{
    path: string;
    data: GitConflict;
  } | null>(null);
  const [comparison, setComparison] = useState<ComparisonView | null>(null);
  const [historySource, setHistorySource] = useState<{ name: string; head: string } | null>(null);
  const [commitSelection, setCommitSelection] = useState<{ hash: string; item?: GitCommit; text: string; diff: ReturnType<typeof parseCommitDiff> } | null>(null);
  const inspectedPaths = useMemo(() => commitSelection?.diff.files.map((file) => file.path) ?? [], [commitSelection]);
  const repositoryRef = useRef<HTMLElement>(null);
  const branchesRef = useRef<HTMLElement>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const [repositoryHeight, setRepositoryHeight] = usePanelSize(`octode-layout:git:${project.id}:history-height`, 300);
  const [branchesWidth, setBranchesWidth] = usePanelSize(`octode-layout:git:${project.id}:branches-width`, 190);
  const [detailsWidth, setDetailsWidth] = usePanelSize(`octode-layout:git:${project.id}:details-width`, 240);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyView, setHistoryView] = useState<HistoryView | null>(null);
  const mounted = useRef(true);
  const working = useRef(false);
  const epoch = useRef(0);
  const pendingRefresh = useRef<{ root: string; job: Promise<void> } | null>(
    null,
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current++;
    };
  }, []);
  const readSnapshot = useCallback(async () => {
    const version = ++epoch.current;
    if (!desktop) return;
    try {
      const snapshot = await invoke<GitSnapshot>("git_snapshot", {
        projectId: project.id,
        root,
      });
      if (mounted.current && epoch.current === version) {
        setState(snapshot);
        if (!commitInitialized.current) {
          commitInitialized.current = true;
          setCommit(snapshot.history[0]?.subject ?? "");
        }
        setRepositoryError("");
        setRemote((previous) =>
          snapshot.remotes.includes(previous)
            ? previous
            : (snapshot.remotes[0] ?? ""),
        );
      }
    } catch (reason) {
      if (mounted.current && epoch.current === version)
        setRepositoryError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [project.id, root]);
  const refresh = useCallback(() => {
    if (pendingRefresh.current?.root === root)
      return pendingRefresh.current.job;
    const job = readSnapshot();
    pendingRefresh.current = { root, job };
    void job.finally(() => {
      if (pendingRefresh.current?.job === job) pendingRefresh.current = null;
    });
    return job;
  }, [root, readSnapshot]);
  useEffect(() => {
    setState(null);
    setRepositoryError("");
    setActionError(null);
    setMessage("");
    commitInitialized.current = false;
    setCommit("");
    setPushPrompt(false);
    setStashPrompt(null);
    setCommitSelection(null);
    setHistorySource(null);
    setView(null);
    setMerge(null);
    setComparison(null);
    setHistoryQuery("");
    setHistoryView(null);
    setSelectedBranch(null);
    setBranchForm(null);
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!visible && !branchVisible) return;
    void refresh();
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (document.visibilityState === "hidden") return;
      timer ??= setTimeout(() => {
        timer = undefined;
        if (disposed) return;
        if (working.current) { schedule(); return; }
        void refresh();
      }, 500);
    };
    const stop = watchProjectFiles(project, (changes) => {
      if (changes.rescan || changes.gitChanged) schedule();
    });
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => { disposed = true; stop(); clearTimeout(timer); window.removeEventListener("focus", schedule); document.removeEventListener("visibilitychange", schedule); };
  }, [visible, branchVisible, revision, refresh, project]);

  const task = async (failureTitle: string, job: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    onBusy(true);
    setMessage("");
    setActionError(null);
    try {
      await job();
    } catch (reason) {
      if (mounted.current) {
        if (!visible) onActionError?.(`${failureTitle}: ${reason instanceof Error ? reason.message : String(reason)}`);
        setActionError({
          title: failureTitle,
          detail: reason instanceof Error ? reason.message : String(reason),
        });
      }
    } finally {
      await refresh();
      working.current = false;
      onBusy(false);
      if (mounted.current) setBusy(false);
    }
  };
  const tracking = state?.tracking;
  const syncRemote = tracking?.remote || remote;
  const syncRef = tracking?.remoteRef ?? "";
  const syncDestination = tracking?.name ?? (remote && state ? `${remote}/${state.branch}` : "");
  const sequencer = state?.rebasing ? "rebase" : state?.cherryPicking ? "cherry-pick" : null;
  const inProgress = !!(sequencer || state?.merging || state?.reverting);
  const hasConflicts = !!state?.entries.some(({ conflict }) => conflict);
  const diverged = (tracking?.ahead ?? 0) > 0 && (tracking?.behind ?? 0) > 0;
  const showOperation = () => {
    setSidebarTab("commit");
    setComparison(null);
    setView(null);
    setMerge(null);
    setBranchForm(null);
  };
  const act = (action: string, path = "", value = "", reviewedDiff?: string, paths?: string[]) =>
    task(gitFailureTitles[action] ?? "Git couldn’t complete this action", async () => {
      if (!state) return;
      if (!(await beforeAction()))
        throw new Error("Save or resolve Code conflicts before changing Git.");
      if (action === "rollback") {
        const data = await invoke<{ patch: string }>("git_hunks", {
          projectId: project.id,
          root,
          path,
          staged: false,
        });
        reviewedDiff = data.patch;
      }
      const confirm = [
        "rollback",
        "abort-merge",
        "commit",
        "track-branch",
        "merge",
        "pull",
        "push",
        "stash-apply", "stash-pop",
        "resolve", "delete-branch", "revert", "abort-revert", "stash-drop",
        "merge-upstream", "rebase-upstream", "cherry-pick", "abort-rebase", "abort-cherry-pick",
      ].includes(action);
      if (
        confirm &&
        !(await confirmAction(
          action === "rollback"
            ? `Discard unstaged changes to ${path}? The file will be restored from the index; staged changes are kept. This cannot be undone.`
            : action === "abort-merge"
              ? "Abort this merge and discard edits to its result? Git will restore the state before the merge."
              : action === "commit"
                ? `Commit the reviewed staged changes?\n\n${value}`
                : action === "merge"
                  ? `Merge ${value} into ${state.branch}? The merge will stop before committing so you can review the result.`
                  : action === "track-branch" ? `Create local branch “${state.remoteBranches?.find((branch) => branch.name === value)?.localName}” tracking “${value}” and switch to it?`
                  : action === "delete-branch" ? `Delete local branch “${path}”? Unmerged branches will be refused.`
                  : action === "revert" ? `Apply the inverse of commit ${value.slice(0, 8)}? Changes will be staged for review; no commit is created automatically.`
                  : action === "stash-drop" ? `Drop ${path}? Its saved changes will be removed from the stash list.`
                  : action === "stash-pop" ? `Apply ${path} over the current working files and drop the stash after success? If applying fails or produces conflicts, the stash will be kept.`
                  : action === "stash-apply" ? `Apply ${path || "the latest stash"} over the current working files and keep the stash? Git will check for overlapping changes and may report conflicts.`
                  : action === "abort-revert" ? "Abort this revert and discard its result edits?"
                  : action === "pull" ? `Pull changes from ${syncDestination}?`
                  : action === "push" ? `Push ${state.branch} to ${syncDestination}?`
                  : action === "merge-upstream" ? `Merge ${syncDestination} into ${state.branch}? You can review the result before committing.`
                  : action === "rebase-upstream" ? `Rebase ${state.branch} onto ${syncDestination}? Git will rewrite the local commits. This won’t push them.`
                  : action === "cherry-pick" ? `Apply commit ${value.slice(0, 8)} to ${state.branch}? Git will create a commit if it applies cleanly.`
                  : action === "abort-rebase" ? "Abort the rebase and discard changes made while resolving it?"
                  : action === "abort-cherry-pick" ? "Abort the cherry-pick and discard changes made while resolving it?"
                  : `${action} ${value || path || remote}?`,
        ))
      )
        return;
      const syncing = action === "pull" || action === "push";
      const startingOperation = ["merge", "merge-upstream", "rebase-upstream", "cherry-pick"].includes(action);
      const integrating = action === "merge-upstream" || action === "rebase-upstream";
      if (integrating && (!comparison || comparison.baseHead !== state.head || comparison.baseBranch !== state.branch)) {
        throw new Error("The current branch changed. Refresh the comparison before continuing.");
      }
      if (startingOperation) showOperation();
      let result: string;
      try {
        result = await invoke<string>("git_action", {
          projectId: project.id,
          root,
          request: {
            action,
            path: syncing ? "sync-destination" : path,
            value: syncing ? syncRef : value,
            remote: syncing ? syncRemote : remote,
            expectedHead: state.head,
            expectedBranch: state.branch,
            expectedStaged: state.stagedRevision,
            reviewedDiff,
            paths,
          },
        });
      } finally {
        // Git can change files even when an integration or stash apply reports conflicts.
        if (startingOperation || action.startsWith("continue-") || action === "stash-apply" || action === "stash-pop" || action === "stash" || action === "stash-selected") await onChanged();
      }
      if (mounted.current) {
        setMessage(result || `${action} completed`);
        if (action === "resolve") setMerge(null);
        if (action === "stash" || action === "stash-selected") setSidebarTab("stashes");
        if ((action === "stash-drop" || action === "stash-pop") && view?.stash?.hash === value) setView(null);
        if (action === "stage" || action === "unstage" || action === "rollback")
          setView(null);
        if (["switch", "track-branch", "create-branch", "rename-branch"].includes(action)) {
          setHistorySource(null);
          setHistoryView(null);
          setHistoryQuery("");
        }
        if (action === "create-branch" || action === "rename-branch") {
          setBranchForm(null);
          setSelectedBranch({ kind: "local", name: value });
        }
        if (action === "track-branch" && selectedBranch?.kind === "remote" && selectedBranch.name === value) {
          const tracked = state.remoteBranches?.find(({ name }) => name === value);
          if (tracked) setSelectedBranch({ kind: "local", name: tracked.localName });
        }
      }
      if (!startingOperation && !action.startsWith("continue-") && !["stash-apply", "stash-pop", "stash", "stash-selected"].includes(action)) await onChanged();
    });
  const stagingQueue = useGitStaging({
    projectId: project.id, root, snapshot: state, beforeAction, onChanged,
    onSnapshot: (snapshot) => { setState(snapshot); setView(null); },
    onBusy: (value) => { working.current = value; setBusy(value); setStaging(value); onBusy(value); if (value) { setMessage(""); setActionError(null); } },
    onError: (detail) => setActionError({ title: "Couldn’t update staging", detail }),
  });
  const checkboxState = (entry: GitEntry) => {
    const intent = stagingQueue.pending.get(entry.path);
    return intent ? { staged: intent.staged, unstaged: !intent.staged } : { staged: isStaged(entry), unstaged: isUnstaged(entry) };
  };
  const commitAndPush = () =>
    task("Couldn’t commit and push", async () => {
      if (
        !state ||
        !commit.trim() ||
        !syncRemote || !!sequencer || hasConflicts ||
        state.branch === "Detached HEAD"
      )
        return;
      setPushPrompt(false);
      if (!(await beforeAction()))
        throw new Error("Save or resolve Code conflicts before changing Git.");
      await invoke<string>("git_action", {
        projectId: project.id,
        root,
        request: {
          action: "commit",
          path: "",
          value: commit,
          remote: syncRemote,
          expectedHead: state.head,
          expectedBranch: state.branch,
          expectedStaged: state.stagedRevision,
        },
      });
      setMessage("Committed locally. Pushing…");
      try {
        const committed = await invoke<GitSnapshot>("git_snapshot", {
          projectId: project.id,
          root,
        });
        if (committed.branch !== state.branch || !committed.head)
          throw new Error(
            "The active branch changed. Review it before pushing.",
          );
        await invoke<string>("git_action", {
          projectId: project.id,
          root,
          request: {
            action: "push",
            path: "sync-destination",
            value: syncRef,
            remote: syncRemote,
            expectedHead: committed.head,
            expectedBranch: committed.branch,
            expectedStaged: committed.stagedRevision,
          },
        });
        setMessage(`Committed and pushed ${state.branch} to ${tracking ? syncDestination : syncRemote}.`);
      } catch (reason) {
        setMessage("Commit saved locally.");
        throw new Error(
          `Commit succeeded locally, but push failed: ${String(reason)}. Use Push in the Git toolbar to retry; you do not need to commit again.`,
        );
      } finally {
        await onChanged();
      }
    });
  const showDiff = (entry: GitEntry, staged: boolean) =>
    task("Couldn’t load the diff", async () => {
      if (!(await beforeAction()))
        throw new Error(
          "Resolve Code save conflicts before reviewing the disk diff.",
        );
      const data = await invoke<{
        patch: string;
        header: string;
        hunks: string[];
        supported: boolean;
      }>("git_hunks", {
        projectId: project.id,
        root,
        path: entry.path,
        staged,
      });
      setChosenHunks([]);
      if (
        !data.hunks.length &&
        data.patch.startsWith(`New file: ${entry.path}\n\n`)
      ) {
        const content = data.patch.slice(`New file: ${entry.path}\n\n`.length);
        if (content) {
          const lines = content.split("\n");
          if (content.endsWith("\n")) lines.pop();
          data.hunks = [
            `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}\n`,
          ];
        }
      }
      setMerge(null);
      setComparison(null);
      setView({ path: entry.path, text: data.patch, staged, hunks: data });
    });
  const applyChosenHunks = () =>
    task("Couldn’t update the selected hunks", async () => {
      if (!view || !state || !chosenHunks.length) return;
      if (!(await beforeAction()))
        throw new Error("Resolve failed Code saves first.");
      await invoke("git_apply_hunks", {
        projectId: project.id,
        root,
        request: {
          path: view.path,
          staged: view.staged,
          reviewedPatch: view.text,
          selected: chosenHunks,
          expectedHead: state.head,
          expectedStaged: state.stagedRevision,
        },
      });
      setView(null);
      setChosenHunks([]);
      await onChanged();
    });
  const readHistory = (head: string, exclude: string | null, offset: number, query: string) =>
    invoke<GitHistoryPage>("git_history", { projectId: project.id, root, head, exclude, offset, query });
  const historyHead = historySource?.head ?? state?.head;
  const currentHistory = historyView?.head === historyHead ? historyView : null;
  const historyCommits = currentHistory?.commits ?? state?.history ?? [];
  const hasOlderCommits = currentHistory?.hasMore ?? state?.historyHasMore;
  const graph = useMemo(() => commitGraphRows(historyCommits, !!currentHistory?.query), [historyCommits, currentHistory?.query]);
  const loadHistory = (query: string, append = false) =>
    task("Couldn’t load history", async () => {
      if (!historyHead) return;
      if (!query && !append && !historySource) {
        setHistoryView(null);
        return;
      }
      const page = await readHistory(historyHead, null, append ? historyCommits.length : 0, query);
      setHistoryView({
        head: historyHead,
        query,
        commits: append ? [...historyCommits, ...page.commits] : page.commits,
        hasMore: page.hasMore,
      });
    });
  const openComparison = (target: CompareTarget) =>
    task("Couldn’t compare branches", async () => {
      const data = await invoke<GitComparison>("git_compare", { projectId: project.id, root, ...target });
      const empty = { commits: [], hasMore: false };
      const [incoming, outgoing] = await Promise.all([
        data.behind ? readHistory(data.targetHead, data.baseHead, 0, "") : empty,
        data.ahead ? readHistory(data.baseHead, data.targetHead, 0, "") : empty,
      ]);
      setView(null);
      setMerge(null);
      setBranchForm(null);
      setComparison({ ...data, target, incoming, outgoing });
    });
  const inspectComparisonDiff = () =>
    task("Couldn’t load the branch diff", async () => {
      if (!comparison) return;
      const { baseHead, targetHead, name, baseBranch } = comparison;
      const text = await invoke<string>("git_compare_diff", { projectId: project.id, root, baseHead, targetHead });
      setView({ path: `${baseBranch} → ${name}`, text, staged: false, compared: true, commitDiff: parseCommitDiff(text) });
    });
  const loadComparisonPage = (direction: "incoming" | "outgoing") =>
    task("Couldn’t load more commits", async () => {
      if (!comparison) return;
      const incoming = direction === "incoming";
      const existing = comparison[direction].commits;
      const page = await readHistory(
        incoming ? comparison.targetHead : comparison.baseHead,
        incoming ? comparison.baseHead : comparison.targetHead,
        existing.length,
        "",
      );
      setComparison({
        ...comparison,
        [direction]: { commits: [...existing, ...page.commits], hasMore: page.hasMore },
      });
    });
  const renderCommit = (item: GitCommit, withGraph = false) => (
    <button
      className="git-history"
      aria-pressed={commitSelection?.hash === item.hash}
      key={item.hash}
      disabled={busy}
      onClick={() => void inspectCommit(item.hash, item)}
    >
      <svg className="git-commit-graph" preserveAspectRatio="none" width={withGraph ? graph.width : 20} height="30" aria-hidden="true" viewBox={`0 0 ${withGraph ? graph.width : 20} 30`}>
        {withGraph && graph.rows.get(item.hash)?.paths.map((path, index) => <path key={index} d={path} />)}
        <circle cx={withGraph ? graph.rows.get(item.hash)?.x ?? 10 : 10} cy="15" r="3.5" />
      </svg>
      <strong>{item.subject}{item.references && <span className="git-commit-refs">{item.references}</span>}</strong>
      <code>{item.hash.slice(0, 8)}</code>
      <small>{item.author} · {item.date.slice(0, 10)}</small>
    </button>
  );
  const inspectCommit = (hash: string, item?: GitCommit) =>
    task("Couldn’t open the commit", async () => {
      const text = await invoke<string>("git_show_commit", {
        projectId: project.id,
        root,
        hash,
      });
      const diff = parseCommitDiff(text);
      setCommitSelection({ hash, item: item ?? historyCommits.find((entry) => entry.hash === hash), text, diff });
      setMerge(null);
      setView({ path: hash, text, staged: false, historical: true, commitDiff: diff, fileIndex: 0 });
    });
  const inspectStash = (stash: NonNullable<GitSnapshot["stashes"]>[number]) =>
    task("Couldn’t open the stash", async () => {
      const text = await invoke<string>("git_show_stash", {
        projectId: project.id, root, hash: stash.hash,
      });
      setMerge(null);
      setComparison(null);
      setView({ path: stash.reference, text, staged: false,
        stash: { hash: stash.hash, subject: stash.subject, fileIndex: 0 },
        commitDiff: parseCommitDiff(text) });
    });
  const conflict = (entry: GitEntry) =>
    task("Couldn’t open the conflict", async () => {
      if (!(await beforeAction()))
        throw new Error(
          "Resolve Code save conflicts before opening this merge.",
        );
      const data = await invoke<GitConflict>("git_conflict", {
        projectId: project.id,
        root,
        path: entry.path,
      });
      await onOpen(`${root}/${entry.path}`);
      setView(null);
      setComparison(null);
      setMerge({ path: entry.path, data });
    });
  useEffect(() => {
    if (!visible || busy || (!view && !merge && !comparison)) return;
    return registerTabCloser({
      active: () => !document.activeElement?.closest(".terminal-panel"),
      close: () => {
        setView(null);
        setMerge(null);
        if (!view && !merge) setComparison(null);
      },
    });
  }, [visible, busy, view, merge, comparison]);
  const pushDialogId = useId();
  const stagedCount = state?.entries.filter((entry) => !entry.conflict && entry.index !== " " && entry.index !== "?").length ?? 0;
  const selectBranch = (kind: BranchSelection["kind"], name: string) => {
    setSelectedBranch({ kind, name });
    setComparison(null);
    setView(null);
    setBranchForm(null);
    setActionError(null);
    setHistoryQuery("");
    if (kind === "local" && name === state?.branch) { setHistorySource(null); setHistoryView(null); }
    else void task("Couldn’t load branch history", async () => {
      const data = await invoke<GitComparison>("git_compare", { projectId: project.id, root, kind, name });
      const page = await readHistory(data.targetHead, null, 0, "");
      setHistorySource({ name, head: data.targetHead });
      setHistoryView({ ...page, head: data.targetHead, query: "" });
    });
  };
  const localBranches = state?.branches ?? [];
  const remoteBranches = state?.remoteBranches ?? [];
  const selectedRemote = selectedBranch?.kind === "remote"
    ? remoteBranches.find(({ name }) => name === selectedBranch.name)
    : undefined;
  const selectedLocal = selectedBranch?.kind === "local" && localBranches.includes(selectedBranch.name)
    ? selectedBranch.name
    : state?.branch && localBranches.includes(state.branch)
      ? state.branch
      : undefined;
  const currentBranch = !selectedRemote && selectedLocal === state?.branch;
  const existingTrackingBranch = selectedRemote && localBranches.includes(selectedRemote.localName);
  const canChangeBranch = !busy && !inProgress;
  const hasChanges = !!state?.entries.length;
  const openInCode = (path: string) => (onOpenInCode ?? onOpen)(`${root}/${path}`);
  const comparisonStale = !!comparison && (comparison.baseHead !== state?.head || comparison.baseBranch !== state?.branch);
  const feedback = actionError ?? (repositoryError ? {
    title: state ? "Couldn’t refresh the repository" : "Couldn’t open the repository",
    detail: repositoryError,
  } : null);
  const requestMenuAction = (action: GitMenuAction) => {
    if (busy || branchDisabled) return;
    window.dispatchEvent(new Event("octode-dismiss-popovers"));
    onShowGit?.();
    setPendingMenuAction(action);
  };
  useEffect(() => {
    if (!visible || !pendingMenuAction || !state) return;
    const action = pendingMenuAction;
    setPendingMenuAction(null);
    if (action === "push" || action === "update" || action === "fetch") {
      showOperation();
      void act(action === "update" ? "pull" : action);
    } else if (action === "new-branch") {
      setView(null);
      setMerge(null);
      setComparison(null);
      setBranchForm({ kind: "create", value: "" });
    } else {
      showOperation();
      setCommitIntent(action === "commit-push");
      const ready = !!commit.trim() && (!!state.stagedRevision || state.merging) && !sequencer && !hasConflicts && !!syncRemote && state.branch !== "Detached HEAD";
      if (action === "commit-push" && ready) setPushPrompt(true);
      else setFocusCommit(true);
    }
  });
  useEffect(() => {
    if (visible && sidebarTab === "commit" && focusCommit) {
      commitInput.current?.focus();
      setFocusCommit(false);
    }
  }, [visible, sidebarTab, focusCommit]);
  useEffect(() => {
    if (!branchVisible || !state || repositoryError) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || !(event.metaKey || event.ctrlKey) ||
        document.querySelector('[aria-modal="true"]') ||
        (document.activeElement instanceof Element && document.activeElement.closest(".terminal-panel, .local-terminal-panel, .xterm"))) return;
      const name = event.code === "KeyK" ? "k" : event.key.toLowerCase();
      let action: GitMenuAction | undefined;
      if (name === "t" && !event.shiftKey && !event.altKey) action = "update";
      else if (name === "k" && !(event.shiftKey && event.altKey)) action = event.shiftKey ? "push" : event.altKey ? "commit-push" : "commit";
      if (!action) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (busy || branchDisabled || ((action === "push" || action === "update") && (!syncRemote || !!sequencer))) return;
      requestMenuAction(action);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const branchSelect = (className: string, label: string) => state && (
          <CustomSelect
            className={className}
            aria-label={label}
            title={`Switch branch in ${root}`}
            value={state.branch}
            disabled={!canChangeBranch || branchDisabled}
            onChange={(event) => {
              const value = event.target.value;
              if (value.startsWith("remote:"))
                void act("track-branch", "", value.slice("remote:".length));
              else if (value !== state.branch)
                void act("switch", "", value);
            }}
          >
            {!state.branches.includes(state.branch) && (
              <option value={state.branch}>
                {state.branch}
              </option>
            )}
            {state.branches.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            {(state.remoteBranches ?? []).map(({ name, localName }) => (
              <option key={`remote:${name}`} value={`remote:${name}`} disabled={state.branches.includes(localName)}>
                {name} — {state.branches.includes(localName) ? `local ${localName} exists` : `track as ${localName}`}
              </option>
            ))}
          </CustomSelect>
  );
  const checkedStashPaths = state?.entries.filter((entry) => !entry.conflict && checkboxState(entry).staged).map((entry) => entry.path) ?? [];
  const checkedStashAction = <button type="button" className="secondary-button git-stash-action"
    title="Stash all changes in checked files, including partially staged files"
    disabled={!checkedStashPaths.length || !canChangeBranch || hasConflicts}
    onClick={() => { setStashName(""); setStashPrompt({ paths: checkedStashPaths }); }}>Stash checked changes…</button>;
  const stashAction = <button type="button" className="secondary-button git-stash-action"
    title="Stash staged, unstaged, and new untracked files; ignored files are excluded"
    disabled={!hasChanges || !canChangeBranch || hasConflicts} onClick={() => { setStashName(""); setStashPrompt({}); }}>Stash all changes…</button>;
  const newBranchAction = (<button
                  className="secondary-button"
                  disabled={!canChangeBranch || hasChanges}
                  title={hasChanges ? "Commit or stash local changes first" : undefined}
                  onClick={() => {
                    setActionError(null);
                    setComparison(null);
                    setView(null);
                    setBranchForm({ kind: "create", value: "" });
                  }}
                >
                  <Plus size={13} /> New branch
                </button>);
  const branchPane = state && (<>
            <div className="git-branch-list">
              <div className="git-list-heading">
                <strong>Local</strong>

              </div>
              {!localBranches.length && <p className="git-help">No local branches yet.</p>}
              {localBranches.map((name) => (
                <button
                  className="git-branch-row"
                  key={name}
                  title={name}
                  aria-pressed={!branchForm && !selectedRemote && name === selectedLocal}
                  disabled={busy}
                  onClick={() => selectBranch("local", name)}
                >
                  <GitBranch size={14} />
                  <span>{name}</span>
                  {name === state.branch && <small>Current</small>}
                </button>
              ))}
              {!!remoteBranches.length && <div className="git-list-heading"><strong>Remote</strong></div>}
              {remoteBranches.map(({ name }) => (
                <button
                  className="git-branch-row"
                  key={name}
                  title={name}
                  aria-pressed={!branchForm && selectedRemote?.name === name}
                  disabled={busy}
                  onClick={() => selectBranch("remote", name)}
                >
                  <GitBranch size={14} />
                  <span>{name}</span>
                </button>
              ))}
            </div>
          {state && (branchForm || selectedBranch) && (
            <section className="git-branch-detail" aria-label="Branch details">
              {branchForm ? (
                <form
                  className="git-branch-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = branchForm.value.trim();
                    if (!name || !canChangeBranch) return;
                    if (branchForm.kind === "create" && !hasChanges) void act("create-branch", "", name);
                    if (branchForm.kind === "rename" && name !== branchForm.name && localBranches.includes(branchForm.name))
                      void act("rename-branch", branchForm.name, name);
                  }}
                >
                  <h2>{branchForm.kind === "create" ? "New branch" : `Rename ${branchForm.name}`}</h2>
                  <label className="git-control">
                    Branch name
                    <input
                      autoFocus
                      value={branchForm.value}
                      onChange={(event) => setBranchForm({ ...branchForm, value: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && !busy) {
                          event.preventDefault();
                          setBranchForm(null);
                        }
                      }}
                      readOnly={busy}
                    />
                  </label>
                  <div className="git-branch-actions">
                    <button className="primary-button" type="submit" disabled={!canChangeBranch || !branchForm.value.trim() || (branchForm.kind === "create" ? hasChanges : branchForm.name === branchForm.value.trim() || !localBranches.includes(branchForm.name))}>
                      {branchForm.kind === "create" ? "Create & switch" : "Rename branch"}
                    </button>
                    <button className="secondary-button" type="button" disabled={busy} onClick={() => setBranchForm(null)}>Cancel</button>
                  </div>
                </form>
              ) : selectedRemote ? (
                <>
                  <h2>{selectedRemote.name}</h2>
                  <p className="git-help">Remote branch</p>
                  <div className="git-branch-actions">
                    <button className="secondary-button" disabled={busy || !state.head} onClick={() => void openComparison({ kind: "remote", name: selectedRemote.name })}>Compare with current</button>
                    {existingTrackingBranch
                      ? <button className="secondary-button" disabled={busy} onClick={() => selectBranch("local", selectedRemote.localName)}>View local branch</button>
                      : <button className="primary-button" disabled={!canChangeBranch || hasChanges} onClick={() => void act("track-branch", "", selectedRemote.name)}>Track & switch…</button>}
                  </div>
                </>
              ) : selectedLocal ? (
                <>
                  <h2>{selectedLocal}</h2>
                  <p className="git-help">{currentBranch ? "Current branch" : `${selectedLocal} → ${state.branch}`}</p>
                  <div className="git-branch-actions">
                    {!currentBranch && <>
                      <button className="primary-button" disabled={!canChangeBranch} onClick={() => void act("switch", "", selectedLocal)}>Switch branch</button>
                      <button className="secondary-button" disabled={busy || !state.head} onClick={() => void openComparison({ kind: "local", name: selectedLocal })}>Compare with current</button>
                      <button className="secondary-button" disabled={!canChangeBranch || hasChanges} onClick={() => void act("merge", "", selectedLocal)}>Merge into {state.branch}…</button>
                    </>}
                    <button className="secondary-button" disabled={!canChangeBranch} onClick={() => setBranchForm({ kind: "rename", name: selectedLocal, value: selectedLocal })}>Rename…</button>
                    {!currentBranch && <button className="secondary-button danger-outline" disabled={!canChangeBranch} onClick={() => void act("delete-branch", selectedLocal)}>Delete…</button>}
                  </div>
                </>
              ) : <p className="git-help">Select a branch to view its actions.</p>}
              {inProgress && (
                <p className="git-help">Finish or abort the current operation before changing branches.</p>
              )}
              {hasChanges && !inProgress && !branchForm && (
                selectedRemote && !existingTrackingBranch
                  ? <p className="git-help">Commit or stash local changes before tracking this branch.</p>
                  : !selectedRemote && selectedLocal && !currentBranch
                    ? <p className="git-help">Commit or stash local changes before merging.</p>
                    : null
              )}
            </section>
          )}
  </>);
  const stashPane = state && (<>
            <section className="git-stash-section" aria-label="Stashes">
              <div className="git-list-heading">
                <strong>Stashes</strong>
                {stashAction}
              </div>
              {!state.stashes?.length && <p className="git-help git-stash-empty">No stashes yet. Stash changes to set your work aside without committing.</p>}
              {(state.stashes ?? []).map((stash) => (
                <div key={stash.hash}>
                  <div className="git-stash-row">
                    <button className="git-stash-open" disabled={busy}
                      aria-label={`Browse ${stash.reference}: ${stash.subject}`}
                      aria-expanded={view?.stash?.hash === stash.hash}
                      title={stash.subject}
                      onClick={() => view?.stash?.hash === stash.hash ? setView(null) : void inspectStash(stash)}>
                      {view?.stash?.hash === stash.hash ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span><code>{stash.reference}</code> {stash.subject}</span>
                    </button>
                    <button title={hasConflicts ? "Resolve existing conflicts before applying another stash" : "Apply and keep this stash"} disabled={hasConflicts || !canChangeBranch} onClick={() => void act("stash-apply", stash.reference, stash.hash)}>Apply</button>
                    <button title={hasConflicts ? "Resolve existing conflicts before applying another stash" : "Apply this stash and drop it after success"} disabled={hasConflicts || !canChangeBranch} onClick={() => void act("stash-pop", stash.reference, stash.hash)}>Apply &amp; Drop</button>
                    <button className="danger-outline" disabled={!canChangeBranch} onClick={() => void act("stash-drop", stash.reference, stash.hash)}>Drop</button>
                  </div>
                  {view?.stash?.hash === stash.hash && <div className="git-stash-files" aria-label={`Files in ${stash.reference}`}>
                    {view.commitDiff?.files.length ? view.commitDiff.files.map((file, fileIndex) => (
                      <div className="git-change" key={fileIndex}>
                        <button disabled={busy} title={file.path} aria-pressed={view.stash?.fileIndex === fileIndex}
                          onClick={() => setView((current) => current?.stash?.hash === stash.hash
                            ? { ...current, stash: { ...current.stash, fileIndex } } : current)}>
                          <span className="git-change-name">{filename(file.path)}</span>
                          {/[\\/]/.test(file.path) && <span className="git-change-path">{file.path.slice(0, file.path.lastIndexOf("/"))}</span>}
                        </button>
                      </div>
                    )) : <p className="git-help">No file changes in this stash.</p>}
                  </div>}
                </div>
              ))}
            </section>
  </>);

  const historySearch = state && (<>
              {state.head && (
                <form className="git-history-search" onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) void loadHistory(historyQuery.trim());
                }}>
                  <input type="search" aria-label="Search commit history" placeholder="Message or commit hash" value={historyQuery}
                    maxLength={250}
                    onChange={(event) => {
                      setHistoryQuery(event.target.value);
                      if (!event.target.value) void loadHistory("");
                    }} />
                  <button className="secondary-button" type="submit" disabled={busy}>Search</button>
                </form>
              )}
  </>);

  const historyPane = state && (<>


              <div className="git-history-list">
              {!historyCommits.length && <p className="git-help git-pane-empty">{currentHistory?.query ? "No matching commits." : "No commits yet."}</p>}
              {historyCommits.map((item) => renderCommit(item, true))}
              {hasOlderCommits && <button className="secondary-button git-load-older" disabled={busy} onClick={() => void loadHistory(currentHistory?.query ?? "", true)}>Load older commits</button>}
              </div>
  </>);
  const toolbar = (
    <header className="git-workspace-toolbar" aria-label="Repository controls">
      <div className="git-heading">
        <GitBranch size={14} />
        {state ? (
          branchSelect("git-branch-switch", `Switch branch in ${filename(root)}`)
        ) : (
          <strong>Repository</strong>
        )}
        <button
          title="Refresh Git"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={13} />
        </button>
        {state && <p
          className="git-help git-repository-summary"
          aria-label="Branch tracking status"
          title="Compared with the locally fetched upstream. Fetch to update remote information."
        >
          {state.branch === "Detached HEAD"
            ? "Detached HEAD · no upstream comparison"
            : !state.head
              ? "No commits yet · no upstream comparison"
              : !state.tracking
                ? "No upstream configured"
                : state.tracking.gone
                  ? `${state.tracking.name} · upstream missing`
                  : state.tracking.ahead === null || state.tracking.behind === null
                    ? `${state.tracking.name} · comparison unavailable`
                    : <>
                        <span>{state.tracking.name}</span>{" · "}
                        <button
                          type="button"
                          className="git-tracking-counts"
                          aria-label={`${state.tracking.ahead} commits ahead, ${state.tracking.behind} commits behind`}
                          title="Compare with upstream"
                          disabled={busy}
                          onClick={() => void openComparison({ kind: "upstream", name: "" })}
                        >
                          ↑{state.tracking.ahead} ↓{state.tracking.behind}
                        </button>
                        {state.tracking.ahead === 0 && state.tracking.behind === 0 ? " · up to date" : ""}
                      </>}
        </p>}
      </div>
      {state && (!!state.remotes.length || !!tracking?.remote) && (
        <div className="git-sync-controls">
          {!!state.remotes.length && <CustomSelect
            aria-label={tracking?.remote ? "Fetch remote" : "Git remote"}
            value={remote}
            onChange={(event) => setRemote(event.target.value)}
          >
            <option value="">Select remote…</option>
            {state.remotes.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </CustomSelect>}
          <div className="git-action-row">
            {(["fetch", "pull", "push"] as const).map((action) => (
              <button
                key={action}
                className="git-sync-action"
                disabled={busy || (action === "fetch" ? !remote : !syncRemote || state.branch === "Detached HEAD" || !!sequencer || (action === "pull" && inProgress))}
                title={action === "fetch" ? undefined : `${action === "pull" ? "Pull from" : "Push to"} ${syncDestination}`}
                onClick={() => action === "pull" && diverged
                  ? void openComparison({ kind: "upstream", name: "" })
                  : void act(action)}
              >
                {action === "fetch" ? <RefreshCw size={14} /> : action === "pull" ? <Download size={14} /> : <Upload size={14} />}
                {action === "pull" ? diverged ? "Review divergence" : "Pull" : action === "fetch" ? "Fetch" : "Push"}
              </button>
            ))}
          </div>
        </div>
      )}
    </header>
  );
  return (
    <div className="git-tools">
      {branchHost && state && !repositoryError && createPortal(<>
        <span className="project-nav-separator" aria-hidden="true">/</span>
        <GitBranchMenu state={state} folder={root} disabled={busy || branchDisabled}
          canSwitch={canChangeBranch && !branchDisabled} canSync={!!syncRemote && !sequencer}
          onAction={requestMenuAction}
          onSwitch={(name, remote) => void act(remote ? "track-branch" : "switch", "", name)} />
      </>, branchHost)}
      {busy && !staging && (
        <p className="git-help" role="status">
          Working…
        </p>
      )}
      {state && (
        <>
          <div className="git-sidebar-tabs" role="tablist" aria-label="Commit and stashes" onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "commit" : event.key === "End" ? "stashes" : sidebarTab === "commit" ? "stashes" : "commit";
            setSidebarTab(next);
            event.currentTarget.querySelector<HTMLButtonElement>(`[id="git-${next === "commit" ? "commit" : "stashes"}-tab-${project.id}"]`)?.focus();
          }}>
            <button type="button" role="tab" tabIndex={sidebarTab === "commit" ? 0 : -1} id={`git-commit-tab-${project.id}`} aria-controls={`git-commit-panel-${project.id}`} aria-selected={sidebarTab === "commit"} onClick={() => setSidebarTab("commit")}>Commit <span>{state.entries.length}</span></button>
            <button type="button" role="tab" tabIndex={sidebarTab === "stashes" ? 0 : -1} id={`git-stashes-tab-${project.id}`} aria-controls={`git-stashes-panel-${project.id}`} aria-selected={sidebarTab === "stashes"} onClick={() => setSidebarTab("stashes")}>Stashes <span>{state.stashes?.length ?? 0}</span></button>
          </div>
          <div className="git-commit-tab-panel" id={`git-commit-panel-${project.id}`} role="tabpanel" aria-labelledby={`git-commit-tab-${project.id}`} hidden={sidebarTab !== "commit"}>
          <div className="git-changes-scroll">
            {state.merging && (
              <button
                className="secondary-button git-wide"
                disabled={busy}
                onClick={() => void act("abort-merge")}
              >
                Abort merge…
              </button>
            )}
            {state.reverting && <button className="secondary-button git-wide" disabled={busy} onClick={() => void act("abort-revert")}>Abort revert…</button>}
            {(["conflicts", "changes"] as const).map((group) => {
              const entries = state.entries.filter((entry) => group === "conflicts" ? entry.conflict
                : !entry.conflict);
              if (!entries.length) return null;
              const label = group === "conflicts" ? "Conflicts" : "Changes";
              const allStaged = entries.every((entry) => { const value = checkboxState(entry); return value.staged && !value.unstaged; });
              const someStaged = entries.some((entry) => checkboxState(entry).staged);
              return <div className="git-group" key={group}>
                <div className="git-group-heading">
                  {group !== "conflicts" && <StageCheckbox checked={allStaged} mixed={someStaged && !allStaged} disabled={busy && !staging}
                    label={`${allStaged ? "Unstage" : "Stage"} all ${label.toLowerCase()}`}
                    onChange={(checked) => stagingQueue.enqueue(entries.map((entry) => entry.path), checked)} />}
                  <button aria-expanded={!collapsed.includes(group)} onClick={() => setCollapsed((old) => old.includes(group) ? old.filter((name) => name !== group) : [...old, group])}>
                    {collapsed.includes(group) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{label} <span>{entries.length}</span>
                  </button>
                </div>
                {!collapsed.includes(group) && entries.map((entry) => {
                  const { staged, unstaged } = checkboxState(entry);
                  return <div className="git-change" key={entry.path}>
                    {!entry.conflict && <StageCheckbox checked={staged && !unstaged} mixed={staged && unstaged} disabled={busy && !staging}
                      label={`${staged && !unstaged ? "Unstage" : "Stage"} ${entry.path}`}
                      onChange={(checked) => stagingQueue.enqueue([entry.path], checked)} />}
                    <button className="git-file-select" disabled={busy}
                      aria-pressed={entry.conflict ? merge?.path === entry.path : view?.path === entry.path && !view.historical && !view.stash && !view.compared}
                      title={`${entry.originalPath ? `${entry.originalPath} → ` : ""}${entry.path}${staged ? unstaged ? " · Partially staged" : " · Staged" : ""}`}
                      onClick={() => entry.conflict ? void conflict(entry) : void showDiff(entry, staged && !unstaged)}>
                      <FileIcon path={entry.path} size={14} />
                      <span className={`git-change-name${entry.index === "?" || entry.index === "A" || entry.worktree === "A" ? " git-change-name-added" : ""}`}>{filename(entry.path)}</span>
                      {entry.path.includes("/") && <span className="git-change-path">{entry.path.slice(0, entry.path.lastIndexOf("/"))}</span>}
                      {staged && <small className="git-stage-status">{unstaged ? "Partial" : "Staged"}</small>}
                    </button>
                    {!entry.conflict && unstaged && entry.index !== "?" && <button disabled={busy}
                      aria-label={`Roll back ${entry.path}`} title="Roll back unstaged changes to this file" onClick={() => void act("rollback", entry.path)}><RotateCcw size={14} /></button>}
                    {entry.conflict && <button disabled={busy} onClick={() => void openInCode(entry.path)} title="Edit conflict in Code">Edit</button>}
                  </div>;
                })}
              </div>;
            })}

          </div>
          <div className="git-commit-compose">
            {staging && <span className="git-staging-status" role="status">Updating staging…</span>}
            <div className="git-control">
              <div className="git-commit-message-heading">
                <label htmlFor={`git-commit-message-${project.id}`}>Commit message</label>
                <div className="git-stash-compose-action">{checkedStashPaths.length ? checkedStashAction : stashAction}</div>
              </div>
              <textarea
                id={`git-commit-message-${project.id}`}
                ref={commitInput}
                aria-label="Commit message"
                value={commit}
                onChange={(e) => {
                  commitInitialized.current = true;
                  setCommit(e.target.value);
                }}
                placeholder="Describe these staged changes"
              />
            </div>
            {commitIntent && <p className="git-help">Stage the changes and enter a message, then choose Commit &amp; Push to review the destination.</p>}
            <div className="git-commit-actions">
              <button
                className="secondary-button"
                disabled={
                  busy ||
                  !!sequencer ||
                  hasConflicts ||
                  !commit.trim() ||
                  (!state.stagedRevision && !state.merging)
                }
                onClick={() => void act("commit", "", commit)}
              >
                Commit
              </button>
              <button
                disabled={
                  busy ||
                  !!sequencer ||
                  hasConflicts ||
                  !commit.trim() ||
                  (!state.stagedRevision && !state.merging) ||
                  !syncRemote ||
                  state.branch === "Detached HEAD"
                }
                title={
                  !syncRemote
                    ? "Configure a Git remote before pushing"
                    : "Review the destination, commit, and push"
                }
                className={commitIntent ? "primary-button" : "secondary-button"}
                onClick={() => setPushPrompt(true)}
              >
                Commit & Push…
              </button>
            </div>
          </div>
          </div>
          <div className="git-stashes-tab-panel" id={`git-stashes-panel-${project.id}`} role="tabpanel" aria-labelledby={`git-stashes-tab-${project.id}`} hidden={sidebarTab !== "stashes"}>{stashPane}</div>

        </>
      )}

      {stashPrompt && state && (
        <div className="code-modal-backdrop">
          <form className="file-operation-modal git-push-modal git-stash-modal" role="dialog" aria-modal="true" aria-label="Name stash"
            onSubmit={(event) => {
              event.preventDefault();
              if (!stashName.trim() || busy) return;
              const paths = stashPrompt.paths;
              setStashPrompt(null);
              void act(paths ? "stash-selected" : "stash", "", stashName.trim(), undefined, paths);
            }}
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setStashPrompt(null); } }}>
            <header><strong>{stashPrompt.paths ? "Stash checked changes" : "Stash all changes"}</strong>
              <button type="button" aria-label="Close stash popup" onClick={() => setStashPrompt(null)}><X size={17} /></button>
            </header>
            <div className="git-push-options">
              <p className="git-help">{stashPrompt.paths
                ? `All changes in ${stashPrompt.paths.length} checked ${stashPrompt.paths.length === 1 ? "file" : "files"} will be stashed, including unstaged edits in partially staged files.`
                : "All staged, unstaged, and new untracked files will be stashed. Ignored files are excluded."}</p>
              <label className="git-control">Stash name
                <input autoFocus aria-label="Stash name" value={stashName} maxLength={200}
                  placeholder="Describe this work" onChange={(event) => setStashName(event.target.value)} />
              </label>
            </div>
            <footer>
              <button type="button" className="secondary-button" onClick={() => setStashPrompt(null)}>Cancel</button>
              <button type="submit" className="primary-button" disabled={busy || !stashName.trim()}>Create stash</button>
            </footer>
          </form>
        </div>
      )}
      {pushPrompt && state && (
        <div className="code-modal-backdrop">
          <form
            className="file-operation-modal git-push-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Commit and push"
            onSubmit={(event) => {
              event.preventDefault();
              void commitAndPush();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setPushPrompt(false);
              }
            }}
          >
            <header>
              <strong>Commit and push</strong>
              <button
                type="button"
                aria-label="Close commit and push"
                onClick={() => setPushPrompt(false)}
              >
                <X size={17} />
              </button>
            </header>
            <div className="git-push-options">
              <div className="git-push-summary">
                <code>{filename(root)}</code>
                <ArrowRight size={14} aria-hidden="true" />
                <span>push <strong>{state.branch}</strong> · {stagedCount} staged {stagedCount === 1 ? "file" : "files"}</span>
              </div>
              <div className="git-push-fields">
                {tracking?.remote ? (
                  <>
                    <span className="git-push-field-label">Destination</span>
                    <strong>{syncDestination}</strong>
                  </>
                ) : (
                  <>
                    <label htmlFor={`${pushDialogId}-remote`}>Remote</label>
                    <CustomSelect
                      id={`${pushDialogId}-remote`}
                      aria-label="Commit push remote"
                      value={remote}
                      onChange={(event) => setRemote(event.target.value)}
                    >
                      {state.remotes.map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </CustomSelect>
                  </>
                )}
                <span className="git-push-field-label" id={`${pushDialogId}-message`}>Message</span>
                <pre aria-labelledby={`${pushDialogId}-message`}>{commit}</pre>
              </div>
            </div>
            <footer>
              <button className="secondary-button" type="button" onClick={() => setPushPrompt(false)}>
                Cancel
              </button>
              <button
                className="primary-button"
                type="submit"
                disabled={busy || !syncRemote || !!sequencer}
              >
                Commit and push
              </button>
            </footer>
          </form>
        </div>
      )}
      {createPortal(
        <div className="git-main">
          {toolbar}
          {feedback ? (
            <div className="git-feedback">
              <AlertTriangle size={17} aria-hidden="true" />
              <div className="git-feedback-content" role="alert">
                <strong>{feedback.title}</strong>
                <p tabIndex={0}>{feedback.detail}</p>
              </div>
              {actionError ? (
                <button className="icon-button" type="button" aria-label="Dismiss Git message" onClick={() => setActionError(null)}>
                  <X size={15} />
                </button>
              ) : (
                <button className="secondary-button" type="button" disabled={busy} onClick={() => void refresh()}>
                  Retry
                </button>
              )}
            </div>
          ) : message && <p className="git-message" role="status">{message}</p>}
          {sequencer && (
            <div className="git-operation" role="group" aria-label="Git operation in progress">
              <div>
                <strong>{sequencer === "rebase" ? "Rebase in progress" : "Cherry-pick in progress"}</strong>
                <p className="git-help">{hasConflicts ? "Open a conflicted file in Changes, then resolve and stage it." : "Review staged changes before continuing."}</p>
              </div>

              <button className="primary-button" disabled={busy || hasConflicts} onClick={() => void act(`continue-${sequencer}`)}>Continue</button>
              <button className="secondary-button" disabled={busy} onClick={() => void act(`abort-${sequencer}`)}>Abort…</button>
            </div>
          )}
          <div className="git-review-area">
          {view && (
            <section
              className="code-review-modal git-inline-review"
              aria-label="Git diff"
            >
              <header>
                <strong>
                  {view.stash ? "Stash" : view.compared ? "Branch diff" : view.historical
                    ? "Commit"
                    : view.staged
                      ? "Staged"
                      : "Working tree"}{" "}
                  · {view.path}
                </strong>
                {!view.historical && !view.stash && !view.compared && <div className="git-diff-scope" role="group" aria-label="Diff scope">
                  {([false, true] as const).map((staged) => {
                    const entry = state?.entries.find((entry) => entry.path === view.path);
                    return <button key={String(staged)} type="button" aria-pressed={view.staged === staged}
                      disabled={busy || !entry || !(staged ? isStaged(entry) : isUnstaged(entry))}
                      onClick={() => entry && void showDiff(entry, staged)}>{staged ? "Staged" : "Working tree"}</button>;
                  })}
                </div>}
                <button aria-label="Close Git diff" onClick={() => setView(null)}>
                  <X size={17} />
                </button>
              </header>
              {(view.stash || view.historical || view.compared) && view.commitDiff?.files.length ? (
                <div className="git-hunk-review" key={`${view.path}:${view.stash?.fileIndex ?? view.fileIndex ?? "all"}`}>
                  {view.stash ? <p className="git-help">{view.stash.subject}</p> : <details className="git-patch-details">
                    <summary>{view.compared ? "Diff summary" : "Commit details"}</summary>
                    <pre className="git-patch-header">{view.commitDiff.header}</pre>
                  </details>}
                  {(view.stash || view.historical ? view.commitDiff.files.filter((_, index) => index === (view.stash?.fileIndex ?? view.fileIndex ?? 0)) : view.commitDiff.files).map((file, fileIndex) => <section className="git-commit-file" key={fileIndex}>
                    <h3>{file.path}</h3>
                    {file.hunks.length ? <>
                      <details className="git-patch-details"><summary>File details</summary><pre className="git-patch-header">{file.header}</pre></details>
                      {file.hunks.map((hunk, index) => <section className="git-hunk" key={index}>
                        <label><span>Change {index + 1}</span><code className="git-hunk-range">{hunk.split("\n")[0]}</code></label>
                        <GitDiffHunk source={hunk} path={file.path} />
                      </section>)}
                    </> : <pre className="git-raw-patch">{file.header}</pre>}
                  </section>)}
                </div>
              ) : view.hunks?.hunks.length ? (
                <div className="git-hunk-review">
                  <details className="git-patch-details">
                    <summary>Patch details</summary>
                    <pre className="git-patch-header">{view.hunks.header}</pre>
                  </details>
                  {view.hunks.hunks.map((hunk, index) => (
                    <section className="git-hunk" key={index}>
                      <label>
                        {view.hunks?.supported && (
                          <input
                            type="checkbox"
                            checked={chosenHunks.includes(index)}
                            onChange={(event) =>
                              setChosenHunks((previous) =>
                                event.target.checked
                                  ? [...previous, index]
                                  : previous.filter((value) => value !== index),
                              )
                            }
                          />
                        )}
                        <span>Change {index + 1}</span>
                        <code className="git-hunk-range">
                          {hunk.split("\n")[0]}
                        </code>
                      </label>
                      <GitDiffHunk source={hunk} path={view.path} />
                    </section>
                  ))}
                </div>
              ) : (
                <GitRawDiff source={view.text} />
              )}
              <footer>
                {view.historical && (
                  <button className="secondary-button" disabled={busy || hasChanges || inProgress || state?.branch === "Detached HEAD"} onClick={() => void act("cherry-pick", "", view.path)}>
                    Cherry-pick…
                  </button>
                )}
                {view.historical && <button className="secondary-button" disabled={busy || !availableHistoricalPath}
                  title={availableHistoricalPath ? "Open the current file in Code" : "This file is unavailable in the working folder"}
                  onClick={() => void task("Couldn’t open the file", async () => {
                    if (!availableHistoricalPath) return;
                    await (onOpenInCode ?? onOpen)(availableHistoricalPath);
                    setView(null);
                  })}>Open in Code</button>}
                {view.historical && <button className="secondary-button" disabled={busy || hasChanges || inProgress} onClick={() => { const hash = view.path; setView(null); void act("revert", "", hash); }}>Revert commit…</button>}
                {!view.stash && !view.historical && !view.compared && (
                  <>
                    <button
                      onClick={() => {
                        void openInCode(view.path);
                        setView(null);
                      }}
                    >
                      Open in Code
                    </button>
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          view.staged ? "unstage" : "stage",
                          view.path,
                          "",
                          view.staged ? undefined : view.text,
                        )
                      }
                    >
                      {" "}
                      {view.staged ? "Unstage" : "Stage"} whole file
                    </button>
                    {view.hunks?.supported && (
                      <button
                        className="primary-button"
                        disabled={busy || !chosenHunks.length}
                        onClick={() => void applyChosenHunks()}
                      >
                        {view.staged ? "Unstage" : "Stage"} selected hunks
                      </button>
                    )}
                  </>
                )}
              </footer>
            </section>
          )}
          {merge && (
            <section
              className="code-review-modal git-inline-review merge-conflict-modal"
              aria-label="Merge conflict"
            >
              <header>
                <strong>Conflict · {merge.path}</strong>
                <button aria-label="Close merge" onClick={() => setMerge(null)}>
                  <X size={17} />
                </button>
              </header>
              {renderMerge(`${root}/${merge.path}`, merge.data)}
              <footer>
                <button
                  className="secondary-button"
                  onClick={() => {
                    void openInCode(merge.path);
                    setMerge(null);
                  }}
                >
                  Edit result in Code
                </button>
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void act("resolve", merge.path)}
                >
                  Validate & stage result
                </button>
              </footer>
            </section>
          )}
          {state && comparison && !view && !merge && (
            <section className="git-branch-detail git-comparison" aria-label="Branch comparison">
              <header>
                <div>
                  <h2>{comparison.baseBranch} and {comparison.name}</h2>
                  <p className="git-help">{comparison.ahead} outgoing · {comparison.behind} incoming</p>
                </div>
                <button className="secondary-button" disabled={busy || !comparison.stat} onClick={() => void inspectComparisonDiff()}>View branch diff</button>
                <button className="secondary-button" disabled={busy} onClick={() => void openComparison(comparison.target)}>Refresh comparison</button>
                <button className="icon-button" aria-label="Close branch comparison" onClick={() => setComparison(null)}><X size={15} /></button>
              </header>
              {comparison.target.kind === "upstream" && comparison.ahead > 0 && comparison.behind > 0 && (
                <div className="git-comparison-resolution">
                  <strong>Both branches have new commits</strong>
                  <p className="git-help">
                    {hasChanges ? "Commit or stash local changes before integrating the upstream."
                      : "Merge keeps both histories. Rebase replays your local commits on top of the upstream."}
                  </p>
                  <div className="git-branch-actions">
                    <button className="secondary-button" disabled={!canChangeBranch || hasChanges || comparisonStale} onClick={() => void act("merge-upstream", comparison.reference, comparison.targetHead)}>Merge upstream…</button>
                    <button className="secondary-button" disabled={!canChangeBranch || hasChanges || comparisonStale} onClick={() => void act("rebase-upstream", comparison.reference, comparison.targetHead)}>Rebase onto upstream…</button>
                  </div>
                </div>
              )}
              {comparisonStale && <p className="git-help">The checked-out branch or commit changed. Refresh the comparison to see the latest commits.</p>}
              <div className="git-comparison-columns">
                {(["incoming", "outgoing"] as const).map((direction) => (
                  <section key={direction} aria-label={direction === "incoming" ? "Incoming commits" : "Outgoing commits"}>
                    <h3>{direction === "incoming" ? "Incoming commits" : "Outgoing commits"}</h3>
                    {comparison[direction].commits.length ? comparison[direction].commits.map((item) => renderCommit(item)) : <p className="git-help">No {direction} commits.</p>}
                    {comparison[direction].hasMore && <button className="secondary-button git-load-older" disabled={busy} onClick={() => void loadComparisonPage(direction)}>Load more</button>}
                  </section>
                ))}
              </div>
              {comparison.stat && (
                <details className="git-comparison-stat">
                  <summary>Changed files between branches</summary>
                  <pre>{comparison.stat}</pre>
                </details>
              )}
            </section>
          )}
          {!view && !merge && !comparison && (state ? true : !repositoryError) && (
            <EmptyTool icon={<GitBranch size={24} />} title={state?.merging ? "Merge in progress" : "Your changes, in view"}>
              {state?.merging ? "Merge in progress. Resolve conflicts, review staged files, then commit." : state ? state.entries.length
                  ? "Select a changed file to review it."
                  : "No working tree changes."
                : desktop ? "Loading repository…" : "Git operations are available in the desktop app."}
            </EmptyTool>
          )}          </div>
          {state && <>
            <PanelResize target={repositoryRef} size={repositoryHeight} axis="y" onResize={setRepositoryHeight}
              label="Resize Git repository panel" title="Drag to resize repository history" minSize={180} minRemainingSize={180} />
            <section className="git-repository-panel" aria-label="Repository browser" ref={repositoryRef} style={{ height: repositoryHeight }}>
              <header className="git-repository-heading"><strong>Repository</strong><span>{filename(root)}</span></header>
              <div className="git-repository-columns">
                <section className="git-repository-branches" aria-label="Repository branches" ref={branchesRef} style={{ width: branchesWidth }}>
                  <div className="git-pane-heading git-branches-heading"><span>Branches</span>{newBranchAction}</div>
                  {!selectedBranch && !branchForm && <p className="git-help git-branch-hint">Select a branch to compare, switch, or merge into {state.branch}.</p>}
                  {branchPane}
                </section>
                <PanelResize target={branchesRef} size={branchesWidth} onResize={setBranchesWidth} label="Resize Git branches" minSize={150} maxSize={360} minRemainingSize={360} />
                <section className="git-repository-history" aria-label="Repository history"><div className="git-pane-heading git-history-heading"><span>History · {historySource?.name ?? state.branch}</span>{historySearch}</div>{historyPane}</section>
                <PanelResize target={detailsRef} size={detailsWidth} onResize={setDetailsWidth} label="Resize Git commit details" minSize={170} maxSize={420} minRemainingSize={400} reverse />
                <section className="git-repository-details" aria-label="Selected commit details" ref={detailsRef} style={{ width: detailsWidth }}>
                  <div className="git-pane-heading">Commit details</div>
                  {commitSelection ? <>
                    <div className="git-selected-commit"><strong>{commitSelection.item?.subject ?? commitSelection.hash.slice(0, 8)}</strong>
                      <code>{commitSelection.hash.slice(0, 12)}</code>
                      {commitSelection.item && <small>{commitSelection.item.author} · {commitSelection.item.date}</small>}
                    </div>
                    <div className="git-commit-file-list" aria-label="Files in selected commit">
                      <GitCommitFiles key={commitSelection.hash} paths={inspectedPaths} disabled={busy}
                        selected={view?.historical && view.path === commitSelection.hash ? view.fileIndex : undefined}
                        onSelect={(index) => { setMerge(null); setView({ path: commitSelection.hash, text: commitSelection.text, historical: true, staged: false, commitDiff: commitSelection.diff, fileIndex: index }); }} />
                      {!commitSelection.diff.files.length && <p className="git-help">No file changes in this commit.</p>}
                    </div>
                    <details className="git-raw-commit-details" key={`raw:${commitSelection.hash}`}>
                      <summary>Raw commit details</summary><pre className="git-selected-metadata">{commitSelection.diff.header}</pre>
                    </details>
                  </> : <p className="git-help git-pane-empty">Select a commit to see its files and details.</p>}
                </section>
              </div>
            </section>
          </>}

        </div>,
        overlayHost ?? document.body,
      )}
    </div>
  );
}
