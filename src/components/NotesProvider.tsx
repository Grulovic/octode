import { createGlobalToolStatus } from "./GlobalToolStatus";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useSaveShortcut } from "../lib/saveShortcut";
import { loadNotes, loadNoteFolders, registerNotesBackup, saveNotesWorkspace, deleteNote, type Note, type NoteFolder } from "../lib/notes";
import { disposeRetainedEditorModel } from "../lib/retainedEditorModels";
import { registerPendingToolSave } from "../lib/toolSaves";
import type { WorkspaceRuntime } from "../lib/workspaceRegistry";
import { confirmAction } from "./ToolLayout";
const shell = createGlobalToolStatus("Notes");
export const useNotesStatus = shell.useStatus;
export const useNotesVisibility = shell.useVisibility;
const same = (a: Note, b?: Note) => !!b && a.title === b.title && a.text === b.text && (a.folderId ?? "") === (b.folderId ?? "");
function useNotesModel(runtime: WorkspaceRuntime) {
  const [notes, render] = useState<Note[]>([]);
  const [search, setSearch] = useState("");
  const [creationFolder, setCreationFolder] = useState("");
  const [folders, renderFolders] = useState<NoteFolder[]>([]);
  const currentFolders = useRef(folders);
  const savedFolders = useRef<NoteFolder[]>([]);
  const setFolders = (items: NoteFolder[]) => { currentFolders.current = items; renderFolders(items); };
  const savedOrder = useRef<string[]>([]);
  const order = (items: Note[]) => items.filter((item) => saved.current.has(item.id)).map((item) => item.id);
  const layoutKey = () => JSON.stringify([currentFolders.current, current.current.map(({ id, folderId }) => ({ id, folderId: folderId ?? "" }))]);
  const failedLayout = useRef<string | null>(null);
  const layoutWriter = useRef<() => Promise<boolean>>(async () => true);
  const layoutDirty = () => {
    const ids = new Set(current.current.map((item) => item.id));
    return JSON.stringify(order(current.current)) !== JSON.stringify(savedOrder.current.filter((id) => ids.has(id)))
      || JSON.stringify(currentFolders.current) !== JSON.stringify(savedFolders.current)
      || current.current.some((note) => saved.current.has(note.id) && (note.folderId ?? "") !== (saved.current.get(note.id)?.folderId ?? ""));
  };

  const current = useRef(notes);
  const saved = useRef(new Map<string, Note>());
  const [active, setActive] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, renderError] = useState("");
  const [errorDismissed, setErrorDismissed] = useState(false);
  const setError = (message: string) => { renderError(message); setErrorDismissed(false); };
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pending = useRef<Promise<boolean> | null>(null);
  const [revision, reload] = useState(0);
  const [visible, setVisible] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [markdown, setMarkdown] = useState(false);
  const setNotes = (items: Note[]) => { current.current = items; render(items); };
  useEffect(() => () => { for (const note of current.current) disposeRetainedEditorModel(`notes://${note.id}.txt`); }, []);
  useEffect(() => registerNotesBackup(() => loading ? null : { notes: current.current, noteFolders: currentFolders.current }), [loading]);
  const dirty = () => layoutDirty() || current.current.some((note) => !same(note, saved.current.get(note.id)));
  useEffect(() => runtime.register("global-notes", { saveCode: async () => true, flushLayout: async () => { if (!(await layoutWriter.current())) throw new Error("Could not save Notes layout"); }, hasUnsavedSettings: dirty }), [runtime]);
  useEffect(() => registerPendingToolSave("global-notes", () => layoutWriter.current()), []);
  useEffect(() => {
    let gone = false;
    setLoading(true); setError("");
    void Promise.all([loadNotes(), loadNoteFolders()]).then(([items, loadedFolders]) => {
      if (gone) return;
      setFolders(loadedFolders); savedFolders.current = loadedFolders;
      saved.current = new Map(items.map((note) => [note.id, note])); savedOrder.current = items.map((note) => note.id);
      setNotes(items); setActive(items[0]?.id ?? ""); setLoading(false);
    }).catch((reason) => { if (!gone) { setError(String(reason)); setLoading(false); } });
    return () => { gone = true; };
  }, [revision]);
  useEffect(() => {
    const imported = (event: Event) => { void Promise.all([loadNotes(), loadNoteFolders()]).then(([items, loadedFolders]) => {
      if ((event as CustomEvent).detail?.mode === "replace") {
        setFolders(loadedFolders); savedFolders.current = loadedFolders;
        for (const note of current.current) disposeRetainedEditorModel(`notes://${note.id}.txt`);
        saved.current = new Map(items.map((note) => [note.id, note])); savedOrder.current = items.map((note) => note.id);
        setNotes(items); setActive(items[0]?.id ?? ""); setSearch("");
        return;
      }
      const addedFolders = loadedFolders.filter((folder) => !savedFolders.current.some((item) => item.id === folder.id));
      setFolders([...currentFolders.current, ...addedFolders]);
      savedFolders.current = [...savedFolders.current, ...addedFolders];
      const additions = items.filter((item) => !current.current.some((note) => note.id === item.id));
      for (const item of additions) saved.current.set(item.id, item);
      savedOrder.current = [...additions.map((item) => item.id), ...savedOrder.current];
      setNotes([...additions, ...current.current]);
    }).catch((reason) => setError(String(reason))); };
    window.addEventListener("octode-app-data-imported", imported);
    return () => window.removeEventListener("octode-app-data-imported", imported);
  }, []);
  const addCopies = (copies: Note[]) => {
    if (!copies.length) return;
    setNotes([...copies, ...current.current]); setActive(copies[0].id); setSearch("");
  };
  const create = (folderId = currentFolders.current.some((folder) => folder.id === creationFolder) ? creationFolder : "") => addCopies([{ id: crypto.randomUUID(), title: "", text: "", folderId }]);
  const update = (patch: Partial<Pick<Note, "title" | "text" | "folderId">>) => setNotes(current.current.map((note) => note.id === active ? { ...note, ...patch } : note));
  const save = (layoutOnly = false): Promise<boolean> => {
    if (pending.current) return pending.current.then((ok) => ok ? save(layoutOnly) : false);
    const snapshot = current.current.find((note) => note.id === active);
    const noteToSave = !layoutOnly && snapshot && !same(snapshot, saved.current.get(snapshot.id)) ? snapshot : undefined;
    if (!noteToSave && !layoutDirty()) return Promise.resolve(true);
    const folderSnapshot = currentFolders.current;
    const noteSnapshot = current.current;
    const layoutSnapshot = layoutKey();
    setSaving(true); setError("");
    const job = saveNotesWorkspace(folderSnapshot, noteSnapshot, noteToSave).then((result) => {
      savedFolders.current = folderSnapshot;
      failedLayout.current = null;
      for (const item of noteSnapshot) {
        const previous = saved.current.get(item.id);
        if (previous) saved.current.set(item.id, { ...previous, folderId: item.folderId });
      }
      if (noteToSave && result) {
        saved.current.set(noteToSave.id, result);
        // Keep edits made while this save was in flight.
        setNotes(current.current.map((note) => note === noteToSave ? result : note));
      } else setNotes([...current.current]);
      savedOrder.current = order(noteSnapshot);
      return true;
    }).catch((reason) => { failedLayout.current = layoutSnapshot; setError(layoutOnly ? `Could not save Notes folders or order: ${String(reason)}. Your changes are still open.` : `Could not save note: ${String(reason)}. Your draft is still open.`); return false; }).finally(() => { pending.current = null; setSaving(false); });
    pending.current = job;
    return job;
  };
  layoutWriter.current = async () => {
    if (pending.current && !(await pending.current)) return false;
    return layoutDirty() ? save(true) : true;
  };
  useEffect(() => {
    if (loading || saving || deleting || !layoutDirty() || failedLayout.current === layoutKey()) return;
    const timer = setTimeout(() => { void layoutWriter.current(); }, 400);
    return () => clearTimeout(timer);
  }, [notes, folders, loading, saving, deleting]);
  const remove = (id: string): Promise<boolean> => {
    if (pending.current) return pending.current;
    const target = current.current.find((item) => item.id === id);
    if (!target) return Promise.resolve(true);
    setDeleting(true); setError("");
    const job = Promise.resolve().then(async () => {
      if (!(await confirmAction(`Delete “${target.title || "Untitled note"}”? This cannot be undone.`, "Delete note"))) return true;
      await deleteNote(id);
      const index = current.current.findIndex((item) => item.id === id);
      const remaining = current.current.filter((item) => item.id !== id);
      saved.current.delete(id);
      disposeRetainedEditorModel(`notes://${id}.txt`);
      setNotes(remaining);
      setActive((selected) => selected === id ? (remaining[Math.min(index, remaining.length - 1)]?.id ?? "") : selected);
      return true;
    }).catch((reason) => { setError(`Could not delete note: ${String(reason)}. Your note is still open.`); return false; })
      .finally(() => { pending.current = null; setDeleting(false); });
    pending.current = job;
    return job;
  };
  useEffect(() => {
    const reconcile = (event: Event) => {
      const { note: next, previous, deleted } = (event as CustomEvent<{ note?: Note; previous?: Note; deleted?: string }>).detail;
      if (deleted) {
        const existing = current.current.find((item) => item.id === deleted);
        saved.current.delete(deleted);
        savedOrder.current = savedOrder.current.filter((id) => id !== deleted);
        if (!existing || (previous && same(existing, previous))) {
          disposeRetainedEditorModel(`notes://${deleted}.txt`);
          const remaining = current.current.filter((item) => item.id !== deleted);
          setNotes(remaining); setActive((id) => id === deleted ? remaining[0]?.id ?? "" : id);
        }
      } else if (next) {
        const existing = current.current.find((item) => item.id === next.id);
        saved.current.set(next.id, next);
        if (!savedOrder.current.includes(next.id)) savedOrder.current.unshift(next.id);
        if (!existing) setNotes([next, ...current.current]);
        else if (previous && same(existing, previous)) setNotes(current.current.map((item) => item.id === next.id ? next : item));
      }
    };
    window.addEventListener("octode-mcp-note-saved", reconcile);
    return () => window.removeEventListener("octode-mcp-note-saved", reconcile);
  }, []);
  const note = notes.find((item) => item.id === active);
  const layoutChanged = layoutDirty();
  const hasDirtyNotes = current.current.some(item => !same(item, saved.current.get(item.id)));
  return { notes, creationFolder, setCreationFolder, folders, setFolders, setNotes, layoutDirty: layoutChanged, note, active, setActive, loading, error, errorDismissed, layoutSaveFailed: !!failedLayout.current && layoutChanged, retryLayout: () => layoutWriter.current(), dismissError: () => setErrorDismissed(true), saving, deleting, save, remove, create, addCopies, update, dirty: layoutChanged || hasDirtyNotes, isFolderDirty: (folder: NoteFolder) => JSON.stringify(folder) !== JSON.stringify(savedFolders.current.find((item) => item.id === folder.id)), isDirty: (item: Note) => !same(item, saved.current.get(item.id)), retry: () => reload((value) => value + 1), visible, setVisible, wrap, setWrap, markdown, setMarkdown, search, setSearch };
}
const NotesContext = createContext<ReturnType<typeof useNotesModel> | null>(null);
export function NotesProvider({ runtime, children }: { runtime: WorkspaceRuntime; children: ReactNode }) {
  const model = useNotesModel(runtime);
  useSaveShortcut(model.visible && !model.loading && !model.saving && !model.deleting, model.save);
  return <shell.Provider visible={model.visible} setVisible={model.setVisible} dirty={model.dirty} saving={model.saving}><NotesContext.Provider value={model}>{children}</NotesContext.Provider></shell.Provider>;
}
export function useNotes() {
  const notes = useContext(NotesContext);
  if (!notes) throw new Error("Notes provider missing");
  return notes;
}
