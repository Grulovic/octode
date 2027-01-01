import type { FileEntry } from "../types";
import FileIcon from "./FileIcon";
import { Folder } from "./DesignIcons";

export type SftpEntry = FileEntry & { size: number | null; modified: number | null; mode?: number | null };

function permissions(entry: SftpEntry) {
  if (entry.mode == null) return "";
  const mode = entry.mode;
  return (entry.directory ? "d" : "-") + [..."rwxrwxrwx"].map((letter, i) => {
    const enabled = mode & (1 << (8 - i));
    if (i === 2 && (mode & 0o4000)) return enabled ? "s" : "S";
    if (i === 5 && (mode & 0o2000)) return enabled ? "s" : "S";
    if (i === 8 && (mode & 0o1000)) return enabled ? "t" : "T";
    return enabled ? letter : "-";
  }).join("");
}
function sizeLabel(bytes: number) {
  const unit = Math.min(4, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  return (bytes / 1000 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " " + ["B","kB","MB","GB","TB"][unit];
}
export default function SftpTable<T extends SftpEntry>({ entries, selected, select, open, label }: {
  entries: T[]; selected?: string; select: (entry: T) => void; open: (entry: T) => void; label: string;
}) {
  return <div className="sftp-table-scroll"><table className="sftp-table" aria-label={label}>
    <thead><tr><th>Name</th><th>Modified</th><th>Size</th><th>Kind</th></tr></thead>
    <tbody>{entries.map(entry => <tr key={entry.path} className={selected === entry.path ? "selected" : ""}
      onClick={() => select(entry)} onDoubleClick={() => entry.directory && open(entry)}>
      <td><button className="sftp-entry-name" title={entry.name} onClick={event => {
        if (event.detail === 0) { event.stopPropagation(); entry.directory ? open(entry) : select(entry); }
      }}>{entry.directory ? <Folder size={17} className="sftp-folder-icon"/> : <FileIcon path={entry.name}/>}
        <span>{entry.name}<small>{permissions(entry)}</small></span></button></td>
      <td>{entry.modified == null ? "—" : new Date(entry.modified * 1000).toLocaleString(undefined, {dateStyle:"short", timeStyle:"short"})}</td>
      <td>{entry.directory || entry.size == null ? "—" : sizeLabel(entry.size)}</td>
      <td>{entry.directory ? "Folder" : entry.name.match(/[^.]+\.([^.]+)$/)?.[1].toUpperCase() || "File"}</td>
    </tr>)}</tbody>
  </table></div>;
}
