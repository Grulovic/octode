import { createGlobalToolStatus } from "./GlobalToolStatus";
import { stickyBoardsEqual, stickyValuesEqual } from "../lib/stickyEquality";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { registerMcpState } from "../lib/mcpState";
import { useNotesVisibility } from "./NotesProvider";
import { useVaultVisibility } from "./VaultProvider";
import { registerPendingToolSave } from "../lib/toolSaves";
import type { WorkspaceRuntime } from "../lib/workspaceRegistry";
import { defaultBoard, reconcileStickies, loadStickies, saveStickies, type StickyBoard } from "../lib/stickies";
const shell = createGlobalToolStatus("Stickies");
export const useStickiesStatus = shell.useStatus;
export const useStickiesVisibility = shell.useVisibility;
const emptyBoard = defaultBoard();
function useModel(runtime: WorkspaceRuntime) {
  const notes = useNotesVisibility(), vault = useVaultVisibility();
  const [visible, show] = useState(false);
  const [listView, setListView] = useState(() => localStorage.getItem("octode-stickies-list-view") === "true");
  const [selectedNoteId, setSelectedNoteId] = useState(() => localStorage.getItem("octode-stickies-selected-note") ?? "");
  useEffect(() => { localStorage.setItem("octode-stickies-selected-note", selectedNoteId); }, [selectedNoteId]);
  const [listWidth, setListWidth] = useState(() => Math.max(520, Math.min(1100, Number(localStorage.getItem("octode-stickies-list-width")) || 800)));
  useEffect(() => { localStorage.setItem("octode-stickies-list-view", String(listView)); }, [listView]);
  useEffect(() => { localStorage.setItem("octode-stickies-list-width", String(listWidth)); }, [listWidth]);
  const [board, render] = useState<StickyBoard>(defaultBoard);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadAttempt, reload] = useState(0);
  const current = useRef(board), saved = useRef<StickyBoard | null>(null);
  const undoStack = useRef<StickyBoard[]>([]), redoStack = useRef<StickyBoard[]>([]);
  const clearHistory = () => { undoStack.current = []; redoStack.current = []; };
  const ready = useRef(false), pending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (pending.current) { if (!(await pending.current)) return false; return flush(); }
    if (!ready.current || stickyBoardsEqual(current.current, saved.current ?? emptyBoard)) return true;
    const snapshot = current.current;
    setSaving(true);
    const job = saveStickies(snapshot, saved.current).then(() => { saved.current = snapshot; setError(""); return true; }).catch(e => { setError(`Could not save Stickies: ${String(e)}. Your edits are kept.`); return false; }).finally(() => { pending.current = null; setSaving(false); });
    pending.current = job;
    return job;
  };
  const flushRef = useRef(flush); flushRef.current = flush;
  const apply = (next: StickyBoard) => {
    if (!ready.current) return;
    current.current = next; render(next);
    clearTimeout(timer.current); timer.current = setTimeout(() => { void flushRef.current(); }, 600);
  };
  const update = (next: StickyBoard) => {
    if (!ready.current || stickyBoardsEqual(next, current.current)) return;
    undoStack.current = [...undoStack.current.slice(-99), current.current];
    redoStack.current = [];
    apply(next);
  };
  const travel = (backward: boolean) => {
    const from = backward ? undoStack : redoStack, to = backward ? redoStack : undoStack;
    const next = from.current.pop();
    if (!next) return;
    to.current.push(current.current);
    apply(next);
  };
  useEffect(() => {
    let gone = false;
    setLoading(true); setError("");
    void loadStickies().then(value => {
      if (gone) return;
      clearHistory();
      saved.current = value; current.current = value ?? defaultBoard(); render(current.current); ready.current = true; setLoading(false);
    }).catch(e => { if (!gone) { setError(String(e)); setLoading(false); } });
    return () => { gone = true; clearTimeout(timer.current); };
  }, [loadAttempt]);
  useEffect(() => registerMcpState("stickies", () => ({ board: current.current, savedBoard: saved.current, loading: !ready.current, dirty: !stickyBoardsEqual(current.current, saved.current ?? emptyBoard) })), []);
  useEffect(() => {
    const reconcile = (event: Event) => {
      const { board, previous } = (event as CustomEvent<{ board: StickyBoard; previous: StickyBoard | null }>).detail;
      clearTimeout(timer.current);
      clearHistory();
      const next = reconcileStickies(previous, current.current, board);
      saved.current = board; current.current = next; render(next);
      timer.current = setTimeout(() => { void flushRef.current(); }, 600);
    };
    window.addEventListener("octode-mcp-stickies-saved", reconcile);
    return () => window.removeEventListener("octode-mcp-stickies-saved", reconcile);
  }, []);
  useEffect(() => registerPendingToolSave("global-stickies", () => flushRef.current()), []);
  useEffect(() => runtime.register("global-stickies", { saveCode: () => flushRef.current(), flushLayout: async () => { if (!(await flushRef.current())) throw new Error("Could not save Stickies"); }, hasUnsavedSettings: () => ready.current && !stickyBoardsEqual(current.current, saved.current ?? emptyBoard) }), [runtime]);
  useEffect(() => {
    const imported = (event: Event) => { void loadStickies().then(raw => {
      const value = raw ?? defaultBoard();
      clearHistory();
      clearTimeout(timer.current);
      if ((event as CustomEvent).detail?.mode === "replace") {
        saved.current = raw; current.current = value; render(value); return;
      }
      const previous = saved.current;
      const editedNotes = current.current.notes.filter(note => !previous?.notes.some(n => n.id === note.id && stickyValuesEqual(note, n)));
      const deleted = new Set(previous?.notes.filter(note => !current.current.notes.some(n => n.id === note.id)).map(n => n.id));
      const next = { notes: [...value.notes.filter(note => !deleted.has(note.id)).map(note => editedNotes.find(n => n.id === note.id) ?? note), ...editedNotes.filter(note => !value.notes.some(n => n.id === note.id))], tags: current.current.tags === previous?.tags ? value.tags : [...current.current.tags, ...value.tags.filter(tag => !current.current.tags.some(t => t.id === tag.id))] };
      saved.current = raw; current.current = next; render(next);
      timer.current = setTimeout(() => { void flushRef.current(); }, 600);
    }).catch(e => setError(String(e))); };
    window.addEventListener("octode-app-data-imported", imported);
    return () => window.removeEventListener("octode-app-data-imported", imported);
  }, []);
  useEffect(() => { if (notes.visible || vault.visible) show(false); }, [notes.visible, vault.visible]);
  const setVisible = useCallback((value: boolean) => { if (value) { notes.setVisible(false); vault.setVisible(false); } show(value); }, [notes.setVisible, vault.setVisible]);
  return { board, update, undo: () => travel(true), redo: () => travel(false), canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0, listView, setListView, listWidth, setListWidth, selectedNoteId, setSelectedNoteId, visible, setVisible, loading, error, saving, ready: ready.current, dirty: !stickyBoardsEqual(current.current, saved.current ?? emptyBoard), retry: () => { if (!ready.current) { reload(attempt => attempt + 1); return Promise.resolve(false); } return flushRef.current(); } };
}
const Context = createContext<ReturnType<typeof useModel> | null>(null);
export function StickiesProvider({ runtime, children }: { runtime: WorkspaceRuntime; children: ReactNode }) { const model = useModel(runtime); return <shell.Provider visible={model.visible} setVisible={model.setVisible} dirty={model.dirty} saving={model.saving}><Context.Provider value={model}>{children}</Context.Provider></shell.Provider>; }
export const useStickies = () => { const value = useContext(Context); if (!value) throw new Error("StickiesProvider missing"); return value; };
