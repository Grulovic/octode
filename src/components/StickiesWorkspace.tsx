import { projectColors } from "../lib/projectColors";
import { registerMcpState } from "../lib/mcpState";
import { lazy, Suspense, createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent } from "react";
import { StickyNote as StickyIcon, GripVertical, Tags, ArrowLeft, ArrowRight, CornerDownRight, List, Undo2, Redo2 } from "lucide-react";
import { Plus, Trash2, X, Pencil } from "./DesignIcons";
import CustomSelect from "./CustomSelect";
import { confirmAction } from "./ToolLayout";
import { useNotes } from "./NotesWorkspace";
import { useVaults } from "./VaultProvider";
import { registerPendingToolSave } from "../lib/toolSaves";
import type { WorkspaceRuntime } from "../lib/workspaceRegistry";
import { defaultBoard, stickyDisplayItems, reconcileStickies, indentItem, loadStickies, moveItem, newItem, stickyColor, saveStickies, type StickyBoard, type StickyNote, type StickyItem } from "../lib/stickies";
import "./stickies.css";
const StickyRichText = lazy(() => import("./StickyRichText"));
function useModel(runtime: WorkspaceRuntime) {
  const notes = useNotes(), vault = useVaults();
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
    if (!ready.current || JSON.stringify(current.current) === JSON.stringify(saved.current ?? defaultBoard())) return true;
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
    if (!ready.current || JSON.stringify(next) === JSON.stringify(current.current)) return;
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
  useEffect(() => registerMcpState("stickies", () => ({ board: current.current, savedBoard: saved.current, loading: !ready.current, dirty: JSON.stringify(current.current) !== JSON.stringify(saved.current ?? defaultBoard()) })), []);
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
  useEffect(() => runtime.register("global-stickies", { saveCode: () => flushRef.current(), flushLayout: async () => { if (!(await flushRef.current())) throw new Error("Could not save Stickies"); }, hasUnsavedSettings: () => ready.current && JSON.stringify(current.current) !== JSON.stringify(saved.current ?? defaultBoard()) }), [runtime]);
  useEffect(() => {
    const imported = (event: Event) => { void loadStickies().then(raw => {
      const value = raw ?? defaultBoard();
      clearHistory();
      clearTimeout(timer.current);
      if ((event as CustomEvent).detail?.mode === "replace") {
        saved.current = raw; current.current = value; render(value); return;
      }
      const previous = saved.current;
      const editedNotes = current.current.notes.filter(note => JSON.stringify(note) !== JSON.stringify(previous?.notes.find(n => n.id === note.id)));
      const deleted = new Set(previous?.notes.filter(note => !current.current.notes.some(n => n.id === note.id)).map(n => n.id));
      const next = { notes: [...value.notes.filter(note => !deleted.has(note.id)).map(note => editedNotes.find(n => n.id === note.id) ?? note), ...editedNotes.filter(note => !value.notes.some(n => n.id === note.id))], tags: current.current.tags === previous?.tags ? value.tags : [...current.current.tags, ...value.tags.filter(tag => !current.current.tags.some(t => t.id === tag.id))] };
      saved.current = raw; current.current = next; render(next);
      timer.current = setTimeout(() => { void flushRef.current(); }, 600);
    }).catch(e => setError(String(e))); };
    window.addEventListener("octode-app-data-imported", imported);
    return () => window.removeEventListener("octode-app-data-imported", imported);
  }, []);
  useEffect(() => { if (notes.visible || vault.visible) show(false); }, [notes.visible, vault.visible]);
  return { board, update, undo: () => travel(true), redo: () => travel(false), canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0, listView, setListView, listWidth, setListWidth, selectedNoteId, setSelectedNoteId, visible, setVisible: (value: boolean) => { if (value) { notes.setVisible(false); vault.setVisible(false); } show(value); }, loading, error, saving, ready: ready.current, dirty: JSON.stringify(current.current) !== JSON.stringify(saved.current ?? defaultBoard()), retry: () => { if (!ready.current) { reload(attempt => attempt + 1); return Promise.resolve(false); } return flushRef.current(); } };
}
const Context = createContext<ReturnType<typeof useModel> | null>(null);
export function StickiesProvider({ runtime, children }: { runtime: WorkspaceRuntime; children: ReactNode }) { return <Context.Provider value={useModel(runtime)}>{children}</Context.Provider>; }
export const useStickies = () => { const value = useContext(Context); if (!value) throw new Error("StickiesProvider missing"); return value; };
const defaultTags = new Set(["todo", "testing", "review", "closed"]);
export default function StickiesWorkspace() {
  const model = useStickies(), { board, update, listView, setListView, listWidth, setListWidth, selectedNoteId, setSelectedNoteId } = model;
  const selectedNote = board.notes.find(note => note.id === selectedNoteId) ?? board.notes[0];
  const [editingTags, setEditingTags] = useState(false), [closedVisibility, setClosedVisibility] = useState<Record<string, boolean>>({});
  const [drop, setDrop] = useState("");
  const [editingNotes, setEditingNotes] = useState<Record<string, boolean>>({});
  const boardRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!editingTags) return;
    const previous = document.activeElement as HTMLElement | null;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [editingTags]);
  const activeDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => activeDrag.current?.(), []);
  const changeNote = (id: string, patch: Partial<StickyNote>) => update({ ...board, notes: board.notes.map(n => n.id === id ? { ...n, ...patch } : n) });
  const changeItem = (note: StickyNote, id: string, patch: Partial<StickyItem>) => changeNote(note.id, { items: note.items.map(i => i.id === id ? { ...i, ...patch } : i) });
  const reorderNote = (source: string, target: string, after = false) => {
    if (source === target) return;
    const note = board.notes.find(n => n.id === source); if (!note) return;
    const rest = board.notes.filter(n => n.id !== source), at = rest.findIndex(n => n.id === target) + (after ? 1 : 0);
    rest.splice(at, 0, note); update({ ...board, notes: rest });
  };
  const startDrag = (event: PointerEvent<HTMLButtonElement>, note: StickyNote, item?: StickyItem) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY };
    const button = event.currentTarget;
    button.setPointerCapture(event.pointerId);
    let moved = false, target = "", depth = 0, after = false;
    const move = (e: globalThis.PointerEvent) => {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5 && !moved) return;
      moved = true;
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(item ? `[data-sticky-note="${note.id}"] [data-sticky-item]` : "[data-sticky-note]");
      target = hit?.dataset[item ? "stickyItem" : "stickyNote"] ?? "";
      if (hit) {
        const rect = hit.getBoundingClientRect();
        after = item || (listView && hit.getAttribute("role") !== "tab") ? e.clientY > rect.top + rect.height / 2 : e.clientX > rect.left + rect.width / 2;
        depth = Math.max(0, Math.round((e.clientX - rect.left - 28) / 18));
      }
      setDrop(target ? `${target}:${after ? "after" : "before"}` : "");
      const scroller = boardRef.current;
      if (scroller) { const rect = scroller.getBoundingClientRect(); if (e.clientX > rect.right - 60) scroller.scrollLeft += 24; if (e.clientX < rect.left + 60) scroller.scrollLeft -= 24; if (e.clientY > rect.bottom - 50) scroller.scrollTop += 18; if (e.clientY < rect.top + 50) scroller.scrollTop -= 18; }
    };
    const cleanup = () => { button.removeEventListener("pointermove", move); button.removeEventListener("pointerup", up); button.removeEventListener("pointercancel", cancel); setDrop(""); activeDrag.current = null; };
    const up = () => { cleanup(); if (!moved || !target) return; if (item) changeNote(note.id, { items: moveItem(note.items, item.id, target, depth, after) }); else reorderNote(note.id, target, after); };
    const cancel = () => cleanup();
    activeDrag.current = cleanup;
    button.addEventListener("pointermove", move); button.addEventListener("pointerup", up); button.addEventListener("pointercancel", cancel);
  };
  const resizeNote = (event: PointerEvent<HTMLButtonElement>, note: StickyNote) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX, startWidth = listView ? listWidth : note.width ?? 370, button = event.currentTarget;
    button.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => { const width = Math.round(startWidth + e.clientX - startX); if (listView) setListWidth(Math.max(520, Math.min(1100, width))); else changeNote(note.id, { width: Math.max(370, Math.min(800, width)) }); };
    const cleanup = () => { button.removeEventListener("pointermove", move); button.removeEventListener("pointerup", cleanup); button.removeEventListener("pointercancel", cleanup); activeDrag.current = null; };
    activeDrag.current = cleanup;
    button.addEventListener("pointermove", move); button.addEventListener("pointerup", cleanup); button.addEventListener("pointercancel", cleanup);
  };
  const add = () => { const note: StickyNote = { id: crypto.randomUUID(), title: "Untitled note", color: "#e7d175", items: [newItem()] }; update({ ...board, notes: [...board.notes, note] }); setSelectedNoteId(note.id); setEditingNotes(old => ({ ...old, [note.id]: true })); requestAnimationFrame(() => { boardRef.current?.scrollTo?.({ left: boardRef.current.scrollWidth, behavior: "smooth" }); document.getElementById(`sticky-title-${note.id}`)?.focus(); if (listView) document.querySelector(`[data-sticky-note="${note.id}"]`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }); };
  return <section className={`stickies-workspace${listView ? " stickies-list-view" : ""}`} style={{ "--sticky-list-width": `${listWidth}px` } as CSSProperties} aria-label="Stickies workspace">
    <header className="stickies-toolbar"><div className="section-label"><StickyIcon size={16}/> Stickies <span className="count">{board.notes.length}</span></div><span className="stickies-hint">A little space for what’s next.</span><div className="stickies-actions"><button aria-label="Undo Stickies change" title="Undo Stickies change" disabled={!model.canUndo || model.loading} onClick={model.undo}><Undo2 size={14}/></button><button aria-label="Redo Stickies change" title="Redo Stickies change" disabled={!model.canRedo || model.loading} onClick={model.redo}><Redo2 size={14}/></button><button aria-label="Add sticky note" disabled={model.loading || !!model.error} onClick={add}><Plus size={14}/> Add note</button><button aria-label="Edit sticky tags" disabled={model.loading || !model.ready} onClick={() => setEditingTags(true)}><Tags size={14}/> Edit tags</button><button aria-pressed={listView} onClick={() => setListView(value => !value)} title="Toggle compact list view"><List size={14}/> List View</button></div><span className="stickies-save-state" aria-live="polite">{model.loading ? "Loading…" : model.error ? "Unsaved" : (model.saving || model.dirty) ? "Saving…" : "Autosaved"}</span></header>
    {model.error && <div className="error-banner" role="alert">{model.error}<button onClick={() => void model.retry()}>Retry</button></div>}
    {listView && board.notes.length > 0 && <div className="stickies-list-tabs" role="tablist" aria-label="Sticky lists">{board.notes.map((note, index) => <button key={note.id} id={`sticky-tab-${note.id}`} role="tab" data-sticky-note={note.id} aria-selected={selectedNote?.id === note.id} aria-controls={`sticky-panel-${note.id}`} tabIndex={selectedNote?.id === note.id ? 0 : -1} style={{ "--sticky-color": stickyColor(note.color) } as CSSProperties} onClick={() => setSelectedNoteId(note.id)} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? board.notes.length - 1 : (index + (event.key === "ArrowLeft" ? -1 : 1) + board.notes.length) % board.notes.length;
      const next = board.notes[nextIndex];
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) reorderNote(note.id, next.id, event.key === "ArrowRight");
      else { setSelectedNoteId(next.id); document.getElementById(`sticky-tab-${next.id}`)?.focus(); }
    }}><span className="sticky-tab-dot"/><span>{note.title || "Untitled note"}</span><span className="sticky-tab-count">{note.items.filter(item => item.tagId !== "closed").length}</span></button>)}</div>}
    <div className="stickies-board" ref={boardRef}>
      {!model.loading && !board.notes.length && <div className="stickies-empty"><StickyIcon size={36}/><h2>Room for your next idea</h2><p>Make a list, move things around, and keep work in sight.</p><button disabled={!!model.error} onClick={add}><Plus size={14}/> Add your first note</button></div>}
      {board.notes.map((note, noteIndex) => <article hidden={listView && note.id !== selectedNote?.id} id={`sticky-panel-${note.id}`} role={listView ? "tabpanel" : undefined} aria-labelledby={listView ? `sticky-tab-${note.id}` : undefined} key={note.id} data-sticky-note={note.id} className={`sticky-card ${drop.startsWith(note.id + ":") ? `drop-${drop.split(":")[1]}` : ""}`} style={{ "--sticky-width": `${note.width ?? 370}px`, "--sticky-color": stickyColor(note.color) } as CSSProperties}>
        <header className="sticky-heading"><button className="sticky-grip" aria-label={`Move ${note.title}`} title={listView ? "Drag section · Up/Down arrows to reorder" : "Drag note · Left/Right arrows to reorder"} onPointerDown={e => startDrag(e, note)} onKeyDown={e => { if (e.key === (listView ? "ArrowUp" : "ArrowLeft") || e.key === (listView ? "ArrowDown" : "ArrowRight")) { e.preventDefault(); const after = e.key === (listView ? "ArrowDown" : "ArrowRight"); const next = board.notes[noteIndex + (after ? 1 : -1)]; if (next) reorderNote(note.id, next.id, after); } }}><GripVertical size={14}/></button>{editingNotes[note.id] ? <input id={`sticky-title-${note.id}`} aria-label="Note title" value={note.title} maxLength={200} onChange={e => changeNote(note.id, { title: e.target.value })} onFocus={e => e.currentTarget.select()}/> : <h3 title={note.title} onDoubleClick={() => setEditingNotes(old => ({ ...old, [note.id]: true }))}>{note.title || "Untitled note"}</h3>}<button aria-label={editingNotes[note.id] ? "Finish editing note" : "Edit note"} title={editingNotes[note.id] ? "Finish editing" : "Edit title and color"} aria-pressed={!!editingNotes[note.id]} onClick={() => setEditingNotes(old => ({ ...old, [note.id]: !old[note.id] }))}><Pencil size={13}/></button><button aria-label={`Delete ${note.title}`} title="Delete note" onClick={async () => { if (await confirmAction(`Delete “${note.title || "Untitled note"}” and its list items?`, "Delete sticky note")) update({ ...board, notes: board.notes.filter(n => n.id !== note.id) }); }}><Trash2 size={13}/></button></header>
        {editingNotes[note.id] && <div className="sticky-colors" aria-label="Note color">{projectColors.map(([label, color]) => <button key={color} title={label} aria-label={`${label} note`} aria-pressed={stickyColor(note.color) === color} style={{ background: color }} onClick={() => changeNote(note.id, { color })}/>)}<label className="project-custom-color" title="Custom note color" data-selected={!projectColors.some(([, color]) => color === stickyColor(note.color))} style={!projectColors.some(([, color]) => color === stickyColor(note.color)) ? { background: stickyColor(note.color), "--project-color": stickyColor(note.color) } as CSSProperties : undefined}><input type="color" aria-label="Custom note color" value={stickyColor(note.color)} onChange={e => changeNote(note.id, { color: e.target.value })}/><Plus size={9}/></label></div>}
        <div className="sticky-list">{stickyDisplayItems(note.items).map(item => {
          const index = note.items.indexOf(item);
          // Closed parents remain as context when they contain open descendants.
          let end = index + 1; while (end < note.items.length && note.items[end].depth > item.depth) end++;
          if (!closedVisibility[note.id] && item.tagId === "closed" && !note.items.slice(index + 1, end).some(i => i.tagId !== "closed")) return null;
          const tag = board.tags.find(t => t.id === item.tagId);
          const label = (id: string, name: string) => <span className="sticky-tag-label"><i style={{ background: board.tags.find(t => t.id === id)?.color }}/>{name}</span>;
          return <div key={item.id} data-sticky-item={item.id} className={`sticky-row ${item.tagId === "closed" ? "is-closed" : ""} ${drop.startsWith(item.id + ":") ? `drop-${drop.split(":")[1]}` : ""}`}>
            <div className="sticky-item-main" style={{ paddingLeft: item.depth * 18 }}><button className="sticky-grip" aria-label="Move item" title="Drag to reorder or right to nest · Tab/Shift+Tab to indent" onPointerDown={e => startDrag(e, note, item)} onKeyDown={e => { if (e.key === "Tab") { e.preventDefault(); changeNote(note.id, { items: indentItem(note.items, item.id, e.shiftKey ? -1 : 1) }); } if (e.key === "ArrowUp" && index > 0 || e.key === "ArrowDown" && index < note.items.length - 1) { e.preventDefault(); const target = note.items[index + (e.key === "ArrowUp" ? -1 : 1)]; changeNote(note.id, { items: moveItem(note.items, item.id, target.id, item.depth, e.key === "ArrowDown") }); } }}><GripVertical size={12}/></button><Suspense fallback={<div className="sticky-rich-editor sticky-rich-document">{item.text || "Write an item…"}</div>}><StickyRichText item={item} onChange={patch => changeItem(note, item.id, patch)} onIndent={direction => changeNote(note.id, { items: indentItem(note.items, item.id, direction) })} onNewItem={() => { const next = { ...newItem(), depth: item.depth }; const items = [...note.items]; items.splice(end, 0, next); changeNote(note.id, { items }); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sticky-item="${next.id}"] [contenteditable]`)?.focus()); }}/></Suspense></div>
            <div className="sticky-item-tools"><button title="Outdent item" aria-label="Outdent item" disabled={item.depth === 0} onClick={() => changeNote(note.id, { items: indentItem(note.items, item.id, -1) })}><ArrowLeft size={11}/></button><button title="Indent item" aria-label="Indent item" disabled={!index || item.depth > note.items[index - 1].depth} onClick={() => changeNote(note.id, { items: indentItem(note.items, item.id, 1) })}><CornerDownRight size={11}/></button><button title="Delete item" aria-label="Delete item" onClick={async () => { if (await confirmAction("Delete this item and its sub-items?", "Delete list item")) changeNote(note.id, { items: note.items.filter((_, at) => at < index || at >= end) }); }}><X size={11}/></button></div>
            <CustomSelect className="sticky-tag" aria-label="Item tag" value={item.tagId} style={{ "--tag-color": tag?.color } as CSSProperties} onChange={e => changeItem(note, item.id, { tagId: e.target.value })} renderLabel={label} renderOptionLabel={label}>{board.tags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</CustomSelect>
          </div>;
        })}</div>
        <button className="sticky-add-item" onClick={() => changeNote(note.id, { items: [...note.items, newItem()] })}><Plus size={13}/> Add item</button>
        <footer className="sticky-footer"><label><input type="checkbox" checked={!!closedVisibility[note.id]} onChange={e => setClosedVisibility(old => ({ ...old, [note.id]: e.target.checked }))}/> Show closed items</label><span>{note.items.filter(i => i.tagId !== "closed").length} open</span></footer>
        <button className="sticky-resize" aria-label={`Resize ${note.title || "note"}`} title="Drag to resize · Left/Right arrows adjust width" onPointerDown={e => resizeNote(e, note)} onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const step = e.key === "ArrowLeft" ? -20 : 20; if (listView) setListWidth(Math.max(520, Math.min(1100, listWidth + step))); else changeNote(note.id, { width: Math.max(370, Math.min(800, (note.width ?? 370) + step)) }); } }}><span/></button>
      </article>)}
    </div>
    <footer className="stickies-board-footer"><span>Drag notes to arrange · Drag items right to nest · Tab to indent</span><span><ArrowRight size={12} style={listView ? { transform: "rotate(90deg)" } : undefined}/> Scroll to explore</span></footer>
    {editingTags && <div className="code-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setEditingTags(false); }}><section ref={dialogRef} className="stickies-tags-dialog" role="dialog" aria-modal="true" aria-label="Edit Stickies tags" onKeyDown={e => { if (e.key === "Escape") setEditingTags(false); }}><header><h2>Edit tags</h2><button autoFocus aria-label="Close tag editor" onClick={() => setEditingTags(false)}><X size={16}/></button></header><p>Default tags stay available. Closed items are hidden until you show them.</p>{board.tags.map(tag => <div className="stickies-tag-editor" key={tag.id}><input type="color" aria-label={`${tag.name} color`} value={tag.color} style={{ background: tag.color }} onChange={e => update({ ...board, tags: board.tags.map(t => t.id === tag.id ? { ...t, color: e.target.value } : t) })}/><input aria-label="Tag name" maxLength={100} value={tag.name} onChange={e => { if (e.target.value.trim()) update({ ...board, tags: board.tags.map(t => t.id === tag.id ? { ...t, name: e.target.value } : t) }); }}/>{defaultTags.has(tag.id) ? <span className="stickies-default-tag">Default</span> : <button aria-label={`Delete ${tag.name} tag`} title="Delete tag; move its items to Todo" onClick={async () => { if (await confirmAction(`Delete “${tag.name}”? Its items will use Todo.`, "Delete tag")) update({ tags: board.tags.filter(t => t.id !== tag.id), notes: board.notes.map(n => ({ ...n, items: n.items.map(i => i.tagId === tag.id ? { ...i, tagId: "todo" } : i) })) }); }}><Trash2 size={14}/></button>}</div>)}<button onClick={() => update({ ...board, tags: [...board.tags, { id: crypto.randomUUID(), name: "New tag", color: "#b9a0d9" }] })}><Plus size={14}/> Add custom tag</button><footer><button onClick={() => setEditingTags(false)}>Done</button></footer></section></div>}
  </section>;
}
