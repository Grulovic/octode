import MoreMenu from "./MoreMenu";
import { useNotes } from "./NotesProvider";
export { NotesProvider, useNotes } from "./NotesProvider";
import type { editor } from "monaco-editor";
import { syncMarkdownScroll } from "../lib/markdownScrollSync";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { FileText, WrapText } from "lucide-react";
import { Plus, Save, Search, X } from "./DesignIcons";
import { desktop } from "../lib/bridge";
import { noteLanguage, noteFilename } from "../lib/notes";
import { exportText } from "../lib/export";
import { pickNoteFiles, readNotePaths, readNoteFiles } from "../lib/noteFiles";
import { installFilePathDrop } from "../lib/terminalDrop";
import { EmptyTool } from "./ToolLayout";
import MarkdownToolbar from "./MarkdownToolbar";
import type { MarkdownCommand } from "../lib/markdownEditing";
import SaveStatus from "./SaveStatus";
import MarkdownPreview from "./MarkdownPreview";
import { copyMarkdownForEmail } from "../lib/markdownClipboard";
import NotesSidebar from "./NotesSidebar";
import PanelResize, { SIDEBAR_WIDTH, usePanelSize } from "./PanelResize";
import "./notes.css";
const EditorPane = lazy(() => desktop ? import("./EditorPane") : import("./PreviewEditor"));
export default function NotesWorkspace() {
  const model = useNotes();
  const { note } = model;
  const [markdownView, setMarkdownView] = useState<"write" | "split" | "preview">("write");
  const [markdownCommand, setMarkdownCommand] = useState<MarkdownCommand | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied">("idle");
  const [copyError, setCopyError] = useState("");
  useEffect(() => { setCopyState("idle"); setCopyError(""); }, [note?.id, note?.text]);
  const copyForGmail = async () => {
    if (!note || copyState === "copying") return;
    setCopyState("copying"); setCopyError("");
    try { await copyMarkdownForEmail(note.text); setCopyState("copied"); }
    catch (reason) { setCopyState("idle"); setCopyError(`Could not copy for Gmail: ${String(reason)}`); }
  };
  useEffect(() => setMarkdownCommand(null), [note?.id, model.markdown]);
  const showingPreview = model.markdown && markdownView === "preview";
  const showingSplit = model.markdown && markdownView === "split";
  const previewScroll = useRef<HTMLElement>(null);
  const [scrollEditor, setScrollEditor] = useState<{ noteId: string; instance: editor.IStandaloneCodeEditor } | null>(null);
  const [syncScroll, setSyncScroll] = useState(() => {
    try { return localStorage.getItem("octode-layout:notes:sync-scroll") !== "false"; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem("octode-layout:notes:sync-scroll", String(syncScroll)); } catch { /* Best effort preference. */ }
  }, [syncScroll]);
  useEffect(() => {
    if (showingSplit && syncScroll && scrollEditor?.noteId === note?.id && scrollEditor && previewScroll.current) return syncMarkdownScroll(scrollEditor.instance, previewScroll.current);
  }, [showingSplit, syncScroll, scrollEditor, note?.id]);
  const syntax = model.markdown ? "Markdown" : note && noteLanguage(note.title) !== "plaintext" ? noteLanguage(note.title).toUpperCase() : "Plain text";
  const section = useRef<HTMLElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const splitEditor = useRef<HTMLDivElement>(null);
  const [splitWidth, setSplitWidth] = usePanelSize("octode-layout:notes:markdown-split", 400);
  const [savedWidth, setSidebarWidth] = usePanelSize("octode-layout:sidebar:notes", SIDEBAR_WIDTH);
  const sidebarWidth = Math.max(260, savedWidth);
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const importBusy = useRef(false);
  const [importError, setImportError] = useState("");
  const [dragging, setDragging] = useState(false);
  const importCopies = async (read: () => ReturnType<typeof readNotePaths>) => {
    if (importBusy.current || model.loading || (!model.notes.length && !!model.error)) return;
    importBusy.current = true;
    setImporting(true); setImportError("");
    try {
      const result = await read();
      model.addCopies(result.notes.map((item) => ({ ...item, folderId: model.folders.some((folder) => folder.id === model.creationFolder) ? model.creationFolder : "" })));
      setImportError(result.errors.join(" · "));
    } catch (reason) { setImportError(String(reason)); }
    finally { importBusy.current = false; setImporting(false); }
  };
  const open = () => {
    if (!desktop) { fileInput.current?.click(); return; }
    void importCopies(async () => readNotePaths(await pickNoteFiles()));
  };
  const dropHandlers = useRef({ model, importCopies });
  dropHandlers.current = { model, importCopies };
  useEffect(() => {
    if (!section.current) return;
    return installFilePathDrop(section.current, {
      native: desktop,
      capture: true,
      windows: navigator.platform.toLowerCase().includes("win"),
      active: () => dropHandlers.current.model.visible && !document.querySelector('[aria-modal="true"]'),
      onHover: setDragging,
      onError: setImportError,
      onPaths: (paths) => { void dropHandlers.current.importCopies(() => readNotePaths(paths)); },
      onFiles: (files) => { void dropHandlers.current.importCopies(() => readNoteFiles(files)); },
    });
  }, []);
  const [exporting, setExporting] = useState(false);
  const [findToken, setFindToken] = useState(0);
  const [exportError, setExportError] = useState("");
  useEffect(() => setExportError(""), [note?.id]);
  const saveAs = async () => {
    if (!note || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      await exportText(note.text, noteFilename(note.title), "Save note as");
    } catch (reason) {
      setExportError(`Could not save file: ${String(reason)}. Your note is still open.`);
    } finally {
      setExporting(false);
    }
  };
  return <section ref={section} className={`notes-workspace ${dragging ? "notes-drop-target" : ""}`} aria-label="Global notes">
    <input ref={fileInput} type="file" multiple hidden aria-label="Open note files" onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      void importCopies(() => readNoteFiles(files));
    }} />
    {dragging && <div className="notes-drop-overlay">Drop files to create notes</div>}
    <aside ref={sidebar} className="notes-sidebar" style={{ width: sidebarWidth }}>
      <NotesSidebar model={model} importing={importing} onOpen={open} />
    </aside>
    <PanelResize target={sidebar} size={sidebarWidth} onResize={setSidebarWidth} minSize={260} label="Resize Notes sidebar" />
    <div className="notes-main">
      <header>{note ? <input aria-label="Note title" placeholder="Untitled note" value={note.title} readOnly={model.deleting} maxLength={200} onChange={(event) => model.update({ title: event.target.value })} /> : <strong>Notes</strong>}<span className="notes-action-state" role="status">{exporting ? "Saving file…" : copyState === "copying" ? "Copying…" : copyState === "copied" ? "Copied for Gmail" : ""}</span>{!model.saving && !(note && model.isDirty(note)) && (model.layoutSaveFailed || model.layoutDirty)
        ? <span className="service-state" role="status">{model.layoutSaveFailed ? "Layout not saved" : "Saving layout…"}</span>
        : <SaveStatus state={model.saving ? "saving" : note && model.isDirty(note) ? "unsaved" : "saved"} />}<MoreMenu label="More note actions" disabled={!note || model.loading} items={[
        { label: "Save as…", disabled: exporting, onSelect: () => void saveAs() },
        { label: "Copy MD for Gmail", disabled: copyState === "copying", onSelect: () => void copyForGmail() },
      ]} /><button className={note && model.isDirty(note) ? "primary-button" : "secondary-button"} disabled={model.loading || model.saving || model.deleting || (!note || !model.isDirty(note))} onClick={() => void model.save()}><Save size={14} />Save</button></header>
      <div className="notes-toolbar" role="toolbar" aria-label="Note tools">
        <span>{note ? syntax : "Notes"}</span>
        <div className="notes-toolbar-actions">
          <button className="icon-button compact" aria-label="Find in note" title="Find in note" disabled={!note || model.loading || showingPreview} onClick={() => setFindToken((value) => value + 1)}><Search size={15} /></button>
          <button className="icon-button compact" aria-label="Word wrap" title="Word wrap" aria-pressed={model.wrap} disabled={!note || model.loading || showingPreview} onClick={() => model.setWrap((value) => !value)}><WrapText size={16} /></button>
          <button className="icon-button compact" aria-label="Markdown preview" title="Toggle Markdown mode" aria-pressed={model.markdown} disabled={!note || model.loading} onClick={() => model.setMarkdown((value) => !value)}>MD</button>
        </div>
      </div>
      {note && model.markdown && <MarkdownToolbar key={note.id} disabled={model.loading || model.deleting} preview={markdownView === "preview"} split={markdownView === "split"} onSplit={() => setMarkdownView("split")} onPreview={(preview) => setMarkdownView(preview ? "preview" : "write")} onCommand={setMarkdownCommand} syncScroll={syncScroll} onSyncScroll={() => setSyncScroll((value) => !value)} />}
      {importError && <div className="error-banner" role="alert"><span>{importError}</span><button className="icon-button compact" aria-label="Dismiss import error" title="Dismiss import error" onClick={() => setImportError("")}><X size={16} /></button></div>}
      {copyError && <div className="error-banner" role="alert"><span>{copyError}</span><button className="icon-button compact" aria-label="Dismiss copy error" title="Dismiss copy error" onClick={() => setCopyError("")}><X size={16} /></button></div>}
      {exportError && <div className="error-banner" role="alert"><span>{exportError}</span><button className="icon-button compact" aria-label="Dismiss export error" title="Dismiss export error" onClick={() => setExportError("")}><X size={16} /></button></div>}
      {model.error && !model.errorDismissed && <div className="error-banner" role="alert"><span>{model.error}</span>{!model.notes.length && !model.layoutSaveFailed && <button className="secondary-button compact" onClick={model.retry}>Retry</button>}{model.layoutSaveFailed && <button className="secondary-button compact" onClick={() => void model.retryLayout()}>Retry</button>}<button className="icon-button compact" aria-label="Dismiss note error" title="Dismiss note error" onClick={model.dismissError}><X size={16} /></button></div>}
      {model.loading ? <div className="loading">Loading notes…</div> : note ? <div className={`notes-content${showingSplit ? " notes-content-split" : ""}`}><div ref={splitEditor} className="notes-editor" style={showingPreview ? { display: "none" } : showingSplit ? { width: splitWidth } : undefined}><Suspense fallback={<div className="loading">Opening note…</div>}>{<EditorPane onReady={(instance) => { instance.updateOptions({ copyWithSyntaxHighlighting: false }); setScrollEditor({ noteId: note.id, instance }); }} key={note.id} document={{ path: `notes://${note.id}.txt`, name: note.title || "Untitled note", text: note.text, saved: note.text }} modelPath={`notes://${note.id}.txt`} retainModel readOnly={model.deleting} languageId={model.markdown ? "markdown" : noteLanguage(note.title)} wordWrap={model.wrap ? "on" : "off"} findToken={findToken} markdownCommand={markdownCommand} onMarkdownHandled={() => setMarkdownCommand(null)} onChange={(text) => model.update({ text })} />}</Suspense></div>{showingSplit && <PanelResize target={splitEditor} size={splitWidth} onResize={setSplitWidth} minSize={160} maxSize={1600} minRemainingSize={164} label="Resize Markdown split" title="Drag to resize editor and preview" />}{(showingPreview || showingSplit) && <MarkdownPreview text={note.text} scrollRef={previewScroll} />}</div> : <EmptyTool icon={<FileText size={24} />} title="A little space for your thoughts." actions={<button className="primary-button" disabled={!!model.error} onClick={() => model.create()}><Plus size={14} />New note</button>}>Plain-text notes, shared across all your projects.</EmptyTool>}
      {note && <footer>{note.text.split("\n").length} lines · {note.text.length} characters<span>{syntax} · {navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl"}S to save</span></footer>}
    </div>
  </section>;
}
