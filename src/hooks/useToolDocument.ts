import {
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  type SetStateAction,
} from "react";
import { registerSearchDocument } from "../lib/searchDocuments";
import { loadTool, saveTool } from "../lib/toolsBridge";
import { acknowledgeToolSave } from "../lib/acknowledgeToolSave";
import { toolChanges } from "../lib/toolChanges";
import { dirtyDraft } from "../lib/toolDefaults";
import { registerPendingToolSave } from "../lib/toolSaves";
import type { Project } from "../types";
import type { SavedTool, ToolDocument } from "../toolTypes";

export function useToolDocument<T extends ToolDocument>(
  project: Project,
  tool: SavedTool,
  empty: () => T,
  onError: (error: string) => void,
  onDirty: (dirty: boolean) => void,
) {
  const identity = useMemo(() => ({ id: project.id }), [project.id]);
  const fallback = useRef(empty);
  fallback.current = empty;
  const generation = useRef(0);
  const [document, render] = useState<T>(empty);
  const [saved, setSaved] = useState<T>(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const current = useRef(document);
  const baseline = useRef(saved);
  const loaded = useRef(false);
  const alive = useRef(true);
  const queue = useRef<Promise<boolean> | null>(null);
  const dirtyRef = useRef(onDirty);
  dirtyRef.current = onDirty;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const dirty = useMemo(() => dirtyDraft(document, saved), [document, saved]);
  const changes = useMemo(
    () => toolChanges(document, saved),
    [document, saved],
  );
  const persist = useCallback((selectSnapshot?: (current: T, saved: T) => T): Promise<boolean> => {
    if (queue.current && !selectSnapshot) return queue.current;
    const previous = queue.current;
    const scope = generation.current;
    if (!loaded.current) return Promise.resolve(false);
    const job = (async () => {
      if (previous && !(await previous)) return false;
      if (!alive.current || scope !== generation.current) return false;
      setSaving(true);
      try {
        const snapshot = selectSnapshot ? selectSnapshot(current.current, baseline.current) : current.current;
        if (dirtyDraft(snapshot, baseline.current)) {
          const result = await saveTool(identity, tool, snapshot);
          if (!alive.current || scope !== generation.current) return true;
          baseline.current = result;
          if (alive.current) setSaved(result);
          current.current = acknowledgeToolSave(current.current, snapshot, result);
          if (alive.current) render(current.current);
        }
        if (alive.current) setSaveError("");
        if (alive.current)
          dirtyRef.current(dirtyDraft(current.current, baseline.current));
        return true;
      } catch (reason) {
        if (!alive.current || scope !== generation.current) return false;
        setSaveError(String(reason));
        errorRef.current(
          `Could not save ${tool}: ${String(reason)}. Your changes are still open; use Save to retry.`,
        );
        return false;
      } finally {
        if (alive.current && scope === generation.current) setSaving(false);
      }
    })();
    queue.current = job;
    void job.finally(() => {
      if (queue.current === job) queue.current = null;
    });
    return job;
  }, [identity, tool]);
  const save = useCallback(() => persist(), [persist]);
  useEffect(() => {
    const reconcile = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId: string; tool: string; document: T }>).detail;
      if (detail.projectId !== project.id || detail.tool !== tool || !loaded.current) return;
      const previous = baseline.current;
      baseline.current = detail.document;
      current.current = dirtyDraft(current.current, previous)
        ? acknowledgeToolSave(current.current, previous, detail.document)
        : detail.document;
      setSaved(detail.document); render(current.current);
      dirtyRef.current(dirtyDraft(current.current, detail.document));
    };
    window.addEventListener("octode-mcp-tool-saved", reconcile);
    return () => window.removeEventListener("octode-mcp-tool-saved", reconcile);
  }, [project.id, tool]);
  // A layout action can update saved metadata without persisting open request drafts.
  const savePartial = useCallback((updateSaved: (saved: T) => T) => persist((_current, saved) => updateSaved(saved)), [persist]);
  const setDocument = useCallback((action: SetStateAction<T>) => {
    const next =
      typeof action === "function"
        ? (action as (previous: T) => T)(current.current)
        : action;
    current.current = next;
    render(next);
    dirtyRef.current(dirtyDraft(next, baseline.current));
  }, []);
  useEffect(() => {
    alive.current = true;
    loaded.current = false;
    queue.current = null;
    const fresh = fallback.current();
    current.current = fresh;
    baseline.current = fresh;
    render(fresh); setSaved(fresh); setSaving(false); setSaveError("");
    setLoading(true);
    let gone = false;
    void loadTool(identity, tool, fallback.current)
      .then((value) => {
        if (gone) return;
        current.current = value;
        baseline.current = value;
        loaded.current = true;
        render(value);
        setSaved(value);
        setLoading(false);
      })
      .catch((reason) => {
        if (!gone) {
          setSaveError(`Could not load settings: ${String(reason)}`);
          errorRef.current(`Could not load ${tool}: ${String(reason)}`);
          setLoading(false);
        }
      });
    // Closing waits only for a Save the user already started; it never starts one.
    const unregister = registerPendingToolSave(
      `${project.id}:${tool}`,
      () => queue.current ?? Promise.resolve(true),
    );
    return () => {
      gone = true;
      unregister();
      alive.current = false;
      ++generation.current;
    };
  }, [identity, tool]);
  useEffect(() => {
    if (!loading && loaded.current)
      return registerSearchDocument(project.id, tool, () => current.current);
  }, [project.id, tool, loading]);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => dirtyRef.current(false), []);
  return {
    document,
    savedDocument: saved,
    changes,
    setDocument,
    loading,
    saving,
    dirty,
    save,
    savePartial,
    saveError,
  };
}
