import { memo, type MouseEvent } from "react";
import { FileText } from "lucide-react";
import { Copy, FolderOpen, Trash2 } from "./DesignIcons";
import FileIcon from "./FileIcon";
import CustomSelect from "./CustomSelect";
import type { Note, NoteFolder } from "../lib/notes";

export default memo(function NotesListRow({ note, selected, dirty, busy, deleteDisabled, drop, folders,
  onStart, onSelect, onMove, onDuplicate, onDelete }: {
  note: Note; selected: boolean; dirty: boolean; busy: boolean; deleteDisabled: boolean;
  drop?: "before" | "after" | "inside"; folders: { folder: NoteFolder; depth: number }[];
  onStart: (event: MouseEvent, id: string) => void; onSelect: (note: Note) => void;
  onMove: (id: string, folder: string) => void; onDuplicate: (note: Note) => void; onDelete: (id: string) => void;
}) {
  const title = note.title || "Untitled note";
  return <div className={`notes-list-row sidebar-tree-row ${selected ? "selected" : ""}`} data-note-id={note.id}
    data-note-drop={drop} draggable={false} onPointerDown={event => onStart(event, note.id)}
    onMouseDown={event => onStart(event, note.id)} title="Drag to sort or move to a folder">
    <button className="notes-select sidebar-tree-select" onClick={() => onSelect(note)}>
      {/\.[^.\s/\\]+$/.test(note.title.trim()) ? <FileIcon path={note.title.trim()} size={16} /> : <FileText size={16} />}
      <span>{title}<small>{note.text.split("\n").find(line => line.trim()) || "Empty note"}</small></span>
      {dirty && <span className="tool-unsaved-dot" aria-label="Unsaved note" />}
    </button>
    <CustomSelect className="notes-move" aria-label={`Move note ${title}`} title="Move note to folder" value={note.folderId ?? ""}
      triggerContent={<FolderOpen size={14} />} disabled={busy} onChange={event => onMove(note.id, event.target.value)}>
      <option value="">Unfiled</option>{folders.map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{`${"　".repeat(depth)}${folder.name}`}</option>)}
    </CustomSelect>
    <button className="notes-duplicate sidebar-tree-action sidebar-tree-duplicate" aria-label={`Duplicate note ${title}`} title="Duplicate note" disabled={busy} onClick={() => onDuplicate(note)}><Copy size={14} /></button>
    <button className="notes-delete sidebar-tree-action sidebar-tree-delete" aria-label={`Delete note ${title}`} title="Delete note" disabled={deleteDisabled} onClick={() => onDelete(note.id)}><Trash2 size={15} /></button>
  </div>;
});
