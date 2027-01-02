import { callTool } from "../lib/nativeCommands";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, Pause, Play, Search, Square, X } from "lucide-react";
import { Plus, Trash2 } from "./DesignIcons";
import CustomSelect from "./CustomSelect";
import { Field, confirmAction } from "./ToolLayout";
import { registerMcpState } from "../lib/mcpState";
import type { LogSource, ServerConnection } from "../toolTypes";
import { exportText } from "../lib/export";
import "./ServerLogs.css";

import type { NativeLogCursor as Cursor } from "../lib/nativeCommands";
export function appendLog(previous: string, next: string) { return (previous + next).slice(-512 * 1024).split("\n").slice(-3000).join("\n"); }
export function logLevel(text: string) { return /\b(emergency|alert|critical|fatal|error)\b/i.test(text) ? "error" : /\bwarn(?:ing)?\b/i.test(text) ? "warning" : "info"; }
export function logGroups(text: string) {
  const groups: string[] = [];
  for (const line of text.split("\n")) {
    if (groups.length && (/^\s|^#\d|^Stack trace:|^\[stacktrace\]/.test(line) || !line)) groups[groups.length - 1] += `\n${line}`;
    else groups.push(line);
  }
  return groups;
}
export function mappedLogPath(path: string, remoteRoot: string, localRoot: string) {
  const remote = remoteRoot.replace(/\/+$/, "");
  if (!remote || !localRoot || !path.startsWith(`${remote}/`)) return null;
  const relative = path.slice(remote.length + 1);
  if (relative.split("/").some(part => part === ".." || part === ".") || relative.includes("\\")) return null;
  return `${localRoot.replace(/\/+$/, "")}/${relative}`;
}
export default function ServerLogs({ connection, session, projectId, roots, onOpenFile, patch, onError }: {
  connection: ServerConnection; session?: string; projectId: string; roots: string[]; onOpenFile?: (path: string, line: number) => void;
  patch: (value: Partial<ServerConnection>) => void; onError: (message: string) => void;
}) {
  const sources = connection.logSources ?? [];
  const [selected, select] = useState(sources[0]?.id ?? "");
  const source = sources.find(s => s.id === selected);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("Select a source and click Watch.");
  const [watch, setWatch] = useState<{ session: string; path: string; key: string } | null>(null);
  const watching = !!watch && watch.session === session && watch.path === source?.path;
  const [paused, setPaused] = useState(false);
  const [newLines, setNewLines] = useState(0);
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [discovery, setDiscovery] = useState<{ sources: LogSource[]; warnings: string[] } | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [scanning, setScanning] = useState(false);
  const [editor, setEditor] = useState<LogSource | null>(null);
  const [error, setError] = useState("");
  const viewer = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const live = useRef({}); live.current = { connectionId: connection.id, session, selectedSource: source ?? null, watching, status, output: text };
  useEffect(() => registerMcpState(`serverLogs:${connection.id}:${projectId}`, () => live.current), [connection.id, projectId]);
  useEffect(() => { if (discovery) dialog.current?.showModal(); }, [discovery]);
  useEffect(() => {
    if (!watching || !watch) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let cursor: Cursor | null = null;
    let decoder = new TextDecoder();
    const read = async () => {
      try {
        const chunk = await callTool("ssh_log_read", { id: watch.session, path: watch.path, cursor });
        if (stopped) return;
        cursor = chunk.cursor;
        if (chunk.reset || chunk.skipped) decoder = new TextDecoder();
        const value = decoder.decode(new Uint8Array(chunk.bytes), { stream: true });
        const notice = chunk.reset ? "\n── Log rotated or replaced ──\n" : chunk.skipped ? "\n── Showing recent output; older bytes omitted ──\n" : "";
        if (notice || value) setText(previous => appendLog(previous, notice + value));
        if (pausedRef.current && value) setNewLines(n => n + value.split("\n").length - 1);
        setStatus(`Watching · ${chunk.cursor.path}`);
        timer = setTimeout(() => void read(), 1200);
      } catch (reason) {
        if (stopped) return;
        setStatus(`Stopped · ${String(reason)}. Click Watch to retry.`);
        setWatch(null);
      }
    };
    void read();
    return () => { stopped = true; clearTimeout(timer); };
  }, [watch, watching]);
  useEffect(() => { if (!paused && viewer.current) viewer.current.scrollTop = viewer.current.scrollHeight; }, [text, paused, query, level]);
  const filtered = useMemo(() => logGroups(text).filter(entry => (level === "all" || logLevel(entry) === level) && entry.toLowerCase().includes(query.toLowerCase())), [text, query, level]);
  const choose = (id: string) => { setWatch(null); select(id); setText(""); setStatus("Select Watch to read this source."); setNewLines(0); };
  const removeSource = async (item: LogSource) => {
    if (!(await confirmAction(`Remove ${item.name} from this list? The remote file is unchanged.`)) || !alive.current) return;
    const remaining = sources.filter(source => source.id !== item.id);
    patch({ logSources: remaining });
    if (selected === item.id) choose(remaining[0]?.id ?? "");
    if (editor?.id === item.id) setEditor(null);
  };
  const discover = async () => {
    if (!session || scanning) return;
    setScanning(true); setError("");
    try {
      const result = await callTool("ssh_log_discover", { id: session, root: connection.logRoot ?? "" });
      if (!alive.current) return;
      const listed = new Map(sources.map(item => [item.path, item]));
      const candidates = result.sources.map(item => listed.get(item.path) ?? item);
      setDiscovery({ ...result, sources: candidates });
      setChecked(new Set(candidates.map(item => item.id)));
    } catch (reason) { if (alive.current) setError(String(reason)); }
    finally { if (alive.current) setScanning(false); }
  };
  const selectedCandidates = discovery?.sources.filter(item => checked.has(item.id)) ?? [];
  const listedPaths = new Set(sources.map(item => item.path));
  const additions = selectedCandidates.filter(item => !listedPaths.has(item.path));
  const applyDiscovery = (replace: boolean) => {
    const next = replace ? selectedCandidates : [...sources, ...additions];
    patch({ logSources: next });
    if (!next.some(item => item.id === selected)) choose(next[0]?.id ?? "");
    if (replace) setEditor(null);
    setDiscovery(null);
  };
  const saveSource = () => {
    if (!editor?.name.trim() || !editor.path.trim()) { setError("Enter a source name and remote path."); return; }
    const next = { ...editor, name: editor.name.trim(), path: editor.path.trim() };
    if (sources.some(s => s.id !== next.id && s.path === next.path)) { setError("That log path is already listed."); return; }
    setWatch(null); patch({ logSources: sources.some(s => s.id === next.id) ? sources.map(s => s.id === next.id ? next : s) : [...sources, next] });
    select(next.id); setEditor(null); setText(""); setError("");
  };
  const renderEntry = (entry: string) => {
    const localRoot = connection.logLocalRoot;
    if (!onOpenFile || !localRoot || !roots.includes(localRoot) || !connection.logRoot) return entry;
    const matches = [...entry.matchAll(/(\/[^\s"'<>()[\]]+?)(?::(\d+)|\((\d+)\))/g)];
    const parts = []; let start = 0;
    for (const match of matches) {
      const path = mappedLogPath(match[1], connection.logRoot, localRoot);
      if (!path) continue;
      parts.push(entry.slice(start, match.index));
      parts.push(<button className="server-log-file-link" key={match.index} title={`Open local file ${path}`} onClick={() => onOpenFile(path, Number(match[2] || match[3]))}>{match[0]}</button>);
      start = match.index! + match[0].length;
    }
    parts.push(entry.slice(start)); return parts;
  };
  const exportDisplayed = async () => {
    try {
      await exportText(filtered.join("\n"), "octode-log.txt", "Export displayed log entries");
    } catch (reason) { onError(String(reason)); }
  };
  return <div className="server-logs">
    <div className="server-log-sources">
      <div className="server-log-actions"><strong>Log sources</strong><button className="icon-button compact" title="Add log source" aria-label="Add log source" onClick={() => { setEditor({ id: crypto.randomUUID(), name: "", path: "" }); setError(""); }}><Plus size={15}/></button></div>
      <button className="secondary-button" disabled={!session || scanning} onClick={() => void discover()}><Search size={14}/>{scanning ? "Discovering…" : "Discover logs"}</button>
      <Field label="Remote project folder (optional)"><input aria-label="Log discovery project folder" placeholder="/var/www/backend" value={connection.logRoot ?? ""} onChange={e => patch({ logRoot: e.target.value })}/></Field>
      <Field label="Map stack traces to local folder"><CustomSelect value={connection.logLocalRoot ?? ""} onChange={e => patch({ logLocalRoot: e.target.value })}><option value="">No local mapping</option>{roots.map(root => <option key={root} value={root}>{root}</option>)}</CustomSelect></Field>
      <p className="service-hint">The remote project folder above maps to the selected local folder. Your checkout may differ from the server.</p>
      <p className="service-hint">Scans common web-server logs and project folders. Select sources before adding. Changes require Save.</p>
      {!sources.length && <p className="service-hint">Discover logs or add a remote file path. Discovery does not start watching.</p>}
      {sources.map(s => <div key={s.id} className={`service-list-item server-log-source-row ${s.id === selected ? "selected" : ""}`}>
        <button className="server-log-source-open" onClick={() => choose(s.id)} aria-pressed={s.id === selected}><span>{s.name}<small>{s.path}</small></span></button>
        <button className="icon-button compact danger server-log-source-remove" title={`Remove ${s.name} from Logs`} aria-label={`Remove log source ${s.name}`} onClick={() => void removeSource(s)}><Trash2 size={15}/></button>
      </div>)}
    </div>
    <div className="server-log-main">
      {error && <p className="tool-error" role="alert">{error}</p>}
      {editor && <div className="server-log-editor">
        <Field label="Source name"><input autoFocus value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })}/></Field>
        <Field label="Remote log path"><input placeholder="/var/www/backend/storage/logs/laravel-*.log" value={editor.path} onChange={e => setEditor({ ...editor, path: e.target.value })}/></Field>
        <p className="service-hint">A single * in the filename follows the newest matching file. Remote files are read only.</p>
        <button className="primary-button" onClick={saveSource}>Use source</button><button className="secondary-button" onClick={() => setEditor(null)}>Cancel</button>
      </div>}
      {source ? <>
        <div className="server-log-toolbar"><strong>{source.name}</strong>
          <button className="primary-button" disabled={!session || watching} onClick={() => { if (session) { setText(""); setNewLines(0); setWatch({ session, path: source.path, key: crypto.randomUUID() }); } }}><Play size={14}/>Watch</button>
          <button className="secondary-button" disabled={!watching} onClick={() => { setWatch(null); setStatus("Stopped"); }}><Square size={14}/>Stop</button>
          <button className="secondary-button" onClick={() => { setPaused(!paused); setNewLines(0); }}><Pause size={14}/>{paused ? `Resume scrolling${newLines ? ` (${newLines} new lines)` : ""}` : "Pause scrolling"}</button>
          <button className="secondary-button" title="Edit log source" onClick={() => setEditor({ ...source })}>Edit</button>
          <button className="icon-button danger" title="Remove log source" aria-label="Remove log source" onClick={() => void removeSource(source)}><Trash2 size={15}/></button>
        </div>
        <p className="service-hint server-log-status" role="status">{!session ? "Disconnected · Connect to watch logs." : status}</p>
        <div className="server-log-toolbar"><input aria-label="Search log entries" placeholder="Search log entries…" value={query} onChange={e => setQuery(e.target.value)} spellCheck={false}/>
          <CustomSelect aria-label="Log level" value={level} onChange={e => setLevel(e.target.value)}><option value="all">All levels</option><option value="error">Errors</option><option value="warning">Warnings</option><option value="info">Other entries</option></CustomSelect>
          <button className="icon-button" title="Copy displayed entries" aria-label="Copy displayed entries" onClick={() => void navigator.clipboard.writeText(filtered.join("\n")).catch(e => onError(String(e)))}><Copy size={14}/></button>
          <button className="icon-button" title="Export displayed entries" aria-label="Export displayed entries" onClick={() => void exportDisplayed()}><Download size={14}/></button>
        </div>
        <div ref={viewer} className="server-log-output" tabIndex={0} aria-label="Remote log output">{filtered.map((entry, i) => <pre key={i} className={`log-level-${logLevel(entry)}`}>{renderEntry(entry)}</pre>)}</div>
        <p className="service-hint">Recent output only · up to 3,000 lines / 512 KB · switching server or Server tab stops watching.</p>
      </> : !editor && <div className="empty-tool"><h3>Server logs, in one place</h3><p>Discover common logs or add a source, then click Watch.</p><button className="primary-button" disabled={!session || scanning} onClick={() => void discover()}>Discover logs</button></div>}
    </div>
    {discovery && <dialog ref={dialog} className="server-log-discovery code-review-modal" onCancel={() => setDiscovery(null)}>
      <header><strong>Discovered log sources</strong><button className="icon-button" aria-label="Close log discovery" title="Close log discovery" onClick={() => setDiscovery(null)}><X size={17}/></button></header>
      <div className="server-log-discovery-body"><p className="service-hint">Add new paths or replace this server’s entire source list with the checked paths. Save to keep your changes.</p>
        {discovery.warnings.map(w => <p key={w} className="service-hint">{w}</p>)}
        {!discovery.sources.length && <p>No logs found. Try setting the remote project folder, or add a path manually. Missing or inaccessible common folders are skipped.</p>}
        {discovery.sources.length > 0 && <div className="server-log-discovery-selection">
          <button className="secondary-button compact" disabled={checked.size === discovery.sources.length} onClick={() => setChecked(new Set(discovery.sources.map(source => source.id)))}>Select all</button>
          <button className="secondary-button compact" disabled={!checked.size} onClick={() => setChecked(new Set())}>Deselect all</button>
          <span className="service-hint">{checked.size} of {discovery.sources.length} selected</span>
        </div>}
        {discovery.sources.map(s => <label className="server-log-candidate" key={s.id}><input type="checkbox" checked={checked.has(s.id)} onChange={e => setChecked(previous => { const next = new Set(previous); if (e.target.checked) next.add(s.id); else next.delete(s.id); return next; })}/><span>{s.name}<small>{s.path}</small></span></label>)}
      </div><footer>
        <button className="secondary-button" onClick={() => setDiscovery(null)}>Cancel</button>
        <button className="secondary-button" disabled={!checked.size} onClick={() => applyDiscovery(true)}>Replace all with selected</button>
        <button className="primary-button" disabled={!additions.length} onClick={() => applyDiscovery(false)}>Add selected ({additions.length})</button>
      </footer>
    </dialog>}
  </div>;
}
