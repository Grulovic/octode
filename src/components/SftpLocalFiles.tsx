import { useEffect, useState } from "react";
import { desktop } from "../lib/bridge";
import { callNative } from "../lib/nativeCommands";
import SftpTable, { type SftpEntry } from "./SftpTable";
import { FolderOpen } from "./DesignIcons";

export default function SftpLocalFiles({ selected, select }: { selected: string; select: (path: string) => void }) {
  const [parts, setParts] = useState<string[]>([]);
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [error, setError] = useState("");
  const path = parts.join("/");
  useEffect(() => {
    let live = true;
    setEntries([]);
    setError("");
    if (desktop) void callNative("sftp_local_directory", { path }).then(items => {
      if (live) setEntries(items);
    }).catch(reason => { if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [path]);
  function navigate(next: string[]) {
    select("");
    setParts(next);
  }
  return <section className="sftp-local">
    <h3><FolderOpen size={16}/>Local files</h3>
    <nav className="sftp-path" aria-label="Local folder path">
      <button onClick={() => navigate([])}>Home</button>
      {parts.map((part, index) => <button key={index} onClick={() => navigate(parts.slice(0, index + 1))}>› {part}</button>)}
    </nav>
    {error && <p role="alert">{error}</p>}
    <SftpTable label="Local files" entries={entries} selected={selected}
      select={entry => select(entry.directory ? "" : entry.path)} open={entry => navigate([...parts, entry.name])}/>
  </section>;
}
