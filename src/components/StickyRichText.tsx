import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Extension, getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Bold, Italic, Heading2, List, ListOrdered, Link, Table, Undo2, Redo2, Code, X, ChevronDown, ChevronUp } from "lucide-react";
import { useStoredPreference } from "../hooks/useStoredPreference";
import { registerSelectAll } from "../lib/selectAll";
import { desktop, invoke } from "../lib/bridge";
import type { StickyItem } from "../lib/stickies";
import { stickyContentFits, stickyDocument, stickyPlainText } from "../lib/stickyRichText";

const extensions = [StarterKit.configure({
  heading: { levels: [2, 3] },
  link: { openOnClick: false, autolink: true, isAllowedUri: url => /^https?:\/\/[^\s]+$/i.test(url) },
  trailingNode: false,
}), TableKit.configure({ table: { resizable: false, renderWrapper: true } })];
const schema = getSchema(extensions);
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
function initialDocument(item: StickyItem) {
  const content = stickyDocument(item);
  try { Node.fromJSON(schema, content).check(); return content; }
  catch { return stickyDocument({ text: item.text }); }
}

export default function StickyRichText({ item, onChange, onNewItem, onIndent }: {
  item: StickyItem;
  onChange: (patch: Pick<StickyItem, "text" | "content">) => void;
  onNewItem: () => void;
  onIndent: (direction: number) => void;
}) {
  const latest = useRef({ item, onChange, onNewItem, onIndent });
  latest.current = { item, onChange, onNewItem, onIndent };
  const preview = useRef<HTMLSpanElement>(null);
  const focusOnExpand = useRef(false);
  const contentId = useId();
  const [expanded, setExpanded] = useStoredPreference(`octode-view:sticky-expanded:${item.id}`, false, isBoolean);
  const [long, setLong] = useState(false);
  const [editing, setEditing] = useState(false);
  const collapsed = long && !expanded && !editing;
  const [title, ...body] = item.text.trim().split("\n");
  const hasBody = body.length > 0;
  const [linkOpen, setLinkOpen] = useState(false), [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const editor = useEditor({
    // Defer creation until commit: suspended renders must not retain an editor
    // whose scheduled cleanup has already destroyed its command manager.
    immediatelyRender: false,
    extensions: [...extensions, Extension.create({ name: "stickyLimits", addProseMirrorPlugins: () => [new Plugin({ filterTransaction: transaction => {
      if (!transaction.docChanged || stickyContentFits(transaction.doc.toJSON())) return true;
      setError("This item is full. Split its content into another item.");
      return false;
    } })] })],
    content: initialDocument(item),
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { role: "textbox", "aria-label": "List item", "aria-multiline": "true", class: "sticky-rich-document", spellcheck: "false" },
      handleKeyDown: (view, event) => {
        if (event.isComposing || view.composing) return false;
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); latest.current.onNewItem(); return true; }
        const parent = view.state.selection.$from;
        const inStructure = Array.from({ length: parent.depth }, (_, i) => parent.node(i + 1).type.name).some(type => ["table", "bulletList", "orderedList", "codeBlock"].includes(type));
        if (event.key === "Tab" && !inStructure) { event.preventDefault(); latest.current.onIndent(event.shiftKey ? -1 : 1); return true; }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      const content = editor.getJSON(); setError("");
      latest.current.onChange({ text: stickyPlainText(content), content });
    },
  });
  const state = useEditorState({ editor, selector: ({ editor }) => editor && !editor.isDestroyed ? {
    bold: editor.isActive("bold"), italic: editor.isActive("italic"), heading: editor.isActive("heading"),
    bullet: editor.isActive("bulletList"), ordered: editor.isActive("orderedList"), code: editor.isActive("code"),
    link: editor.isActive("link"), table: editor.isActive("table"),
    undo: editor.can().undo(), redo: editor.can().redo(),
  } : null }) ?? { bold: false, italic: false, heading: false, bullet: false, ordered: false, code: false, link: false, table: false, undo: false, redo: false };
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const incoming = initialDocument(item);
    if (!editor.state.doc.eq(Node.fromJSON(editor.schema, incoming))) editor.commands.setContent(incoming, { emitUpdate: false });
  }, [editor, item.text, item.content]);
  useEffect(() => registerSelectAll(() => {
    if (!editor || editor.isDestroyed || !editor.isFocused) return false;
    editor.commands.selectAll(); return true;
  }), [editor]);
  useEffect(() => {
    const label = preview.current;
    if (!editor || editor.isDestroyed || !label) return;
    const measure = () => {
      // Hidden List View panels have no layout; keep their last measured state.
      if (label.getClientRects().length) {
        const hasTable = editor.state.doc.firstChild?.type.name === "table";
        setLong(hasBody || hasTable || label.scrollHeight > label.clientHeight);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(label);
    return () => observer?.disconnect();
  }, [editor, title, hasBody, item.content]);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!collapsed, false);
    if (!collapsed && focusOnExpand.current) {
      focusOnExpand.current = false;
      editor.view.focus();
    }
  }, [editor, collapsed]);
  if (!editor || editor.isDestroyed) return null;
  const button = (label: string, icon: React.ReactNode, run: () => void, pressed?: boolean, disabled = false) => <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={run}>{icon}</button>;
  return <div className={`sticky-rich-editor${collapsed ? " is-collapsed" : ""}`} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) {
      setEditing(false);
      setLinkOpen(false);
    }
  }}>
    <div className="sticky-rich-toolbar" role="toolbar" aria-label="Item formatting">
      {button("Bold", <Bold size={13}/>, () => { editor.chain().focus().toggleBold().run(); }, state.bold)}
      {button("Italic", <Italic size={13}/>, () => { editor.chain().focus().toggleItalic().run(); }, state.italic)}
      {button("Heading", <Heading2 size={14}/>, () => { editor.chain().focus().toggleHeading({ level: 2 }).run(); }, state.heading)}
      {button("Bullet list", <List size={14}/>, () => { editor.chain().focus().toggleBulletList().run(); }, state.bullet)}
      {button("Numbered list", <ListOrdered size={14}/>, () => { editor.chain().focus().toggleOrderedList().run(); }, state.ordered)}
      {button("Inline code", <Code size={14}/>, () => { editor.chain().focus().toggleCode().run(); }, state.code)}
      {button("Link", <Link size={13}/>, () => { setUrl(editor.getAttributes("link").href ?? ""); setLinkOpen(value => !value); }, state.link)}
      {button("Insert table", <Table size={14}/>, () => { editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run(); }, undefined, state.table)}
      {button("Undo", <Undo2 size={13}/>, () => { editor.chain().focus().undo().run(); }, undefined, !state.undo)}
      {button("Redo", <Redo2 size={13}/>, () => { editor.chain().focus().redo().run(); }, undefined, !state.redo)}
      {state.table && <div className="sticky-table-tools">
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addRowAfter().run()}>+ Row</button>
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().addColumnAfter().run()}>+ Column</button>
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteRow().run()}>− Row</button>
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteColumn().run()}>− Column</button>
        {button("Remove table", <X size={13}/>, () => { editor.chain().focus().deleteTable().run(); })}
      </div>}
    </div>
    {linkOpen && <form className="sticky-link-form" onSubmit={event => { event.preventDefault(); if (!url.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run(); else if (/^https?:\/\/[^\s]+$/i.test(url.trim())) editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run(); else { setError("Use a full http:// or https:// link."); return; } setLinkOpen(false); setError(""); }}>
      <input aria-label="Link URL" placeholder="https://… (empty to remove)" autoFocus value={url} onChange={event => setUrl(event.target.value)}/><button type="submit">Apply</button><button type="button" aria-label="Cancel link" onClick={() => { setLinkOpen(false); editor.commands.focus(); }}><X size={12}/></button>
    </form>}
    <button type="button" className="sticky-rich-document sticky-rich-preview" aria-hidden={!collapsed} tabIndex={collapsed ? 0 : -1} aria-controls={contentId} onClick={() => {
      focusOnExpand.current = true;
      setEditing(true);
    }}>
      <span ref={preview}>{title || "Write an item…"}</span>
    </button>
    <div id={contentId} hidden={collapsed} onFocus={() => setEditing(true)}>
    <EditorContent editor={editor} onClick={event => {
      const link = (event.target as Element).closest("a");
      if (!link) return;
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && /^https?:\/\//i.test(link.href)) {
        if (desktop) void invoke("open_terminal_url", { url: link.href }).catch(reason => setError(String(reason)));
        else window.open(link.href, "_blank", "noopener,noreferrer");
      }
    }}/>
    </div>
    {long && <button type="button" className="sticky-expand" aria-expanded={!collapsed} aria-controls={contentId} onClick={() => { setLinkOpen(false); setEditing(false); setExpanded(collapsed); }}>{collapsed ? <ChevronDown size={12}/> : <ChevronUp size={12}/>} {collapsed ? "Show more" : "Show less"}</button>}
    {error && <div className="sticky-rich-error" role="alert">{error}</div>}
    <span className="sticky-rich-hint">Enter for a new line · ⌘/Ctrl+Enter for a new item</span>
  </div>;
}
