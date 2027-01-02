import SftpTable from "./SftpTable";
import SftpLocalFiles from "./SftpLocalFiles";
import CredentialPicker from "./CredentialPicker";
import { callTool } from "../lib/nativeCommands";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { memo, useMemo } from "react";
import { useConnectionRecovery } from "../hooks/useConnectionRecovery";
import { registerMcpState } from "../lib/mcpState";
import { useSaveShortcut } from "../lib/saveShortcut";
import { changedIds } from "../lib/toolChanges";
import CustomSelect from "./CustomSelect";
import MoreMenu from "./MoreMenu";
import type { SearchEntry } from "../lib/searchEverywhere";
import SidebarHeader, { SidebarNoMatches, SidebarSearch } from "./SidebarHeader";
import ContentHeader from "./ContentHeader";
import { useToolView } from "../hooks/useToolView";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowUp, Download, Upload } from "lucide-react";
import { Server, Plus, RefreshCw } from "./DesignIcons";
import { useToolDocument } from "../hooks/useToolDocument";
import { serverDocument, serverConnection } from "../lib/toolDefaults";
import type { RemoteEntry, ServerConnection } from "../toolTypes";
import {
  ToolLayout,
  Field,
  EmptyTool,
  confirmAction,
  chooseLocalFile,
  type ToolProps,
} from "./ToolLayout";
import { useTransfers } from "../hooks/useTransfers";
const ServerLogs = lazy(() => import("./ServerLogs"));
import ServerTerminalPanel from "./ServerTerminalPanel";
export default memo(function ServersWorkspace({
  project,
  folderOrder = project.roots,
  visible,
  searchTarget,
  onError,
  onDirty,
  onOpenFile,
}: ToolProps & { folderOrder?: string[]; onOpenFile?: (path: string, line: number) => void }) {
  const {
    document: doc,
    savedDocument = doc,
    setDocument: set,
    loading,
    saving,
    saveError,
    changes,
    dirty,
    save,
  } = useToolDocument(project, "servers", serverDocument, onError, onDirty);
  useSaveShortcut(visible && !loading && !saving, save);
  const dirtyConnections = useMemo(() => changedIds(doc.connections, savedDocument.connections), [doc.connections, savedDocument.connections]);
  const [selected, select] = useToolView(
    project.id,
    "ServersWorkspace:selected",
    "",
  );
  const [operationBusy, setBusy] = useState(false);
  const working = useRef(false);
  const [sessions, setSessions] = useState<Record<string, string>>({});
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  useEffect(() => registerMcpState(`servers:${project.id}`, () => ({ sessions: sessionsRef.current })), [project.id]);
  const alive = useRef(true);
  const [tab, setTab] = useState("settings");
  const [choosing, setChoosing] = useState(true);
  const [localFile, setLocalFile] = useState("");
  const [search, setSearch] = useState("");
  const opened = useRef(false);
  useEffect(() => {
    if (!visible) opened.current = false;
    if (!visible || loading || opened.current) return;
    opened.current = true;
    setTab(savedDocument.connections.length ? "terminal" : "settings");
    setChoosing(true);
  }, [visible, loading, savedDocument.connections.length]);
  const handledSearch = useRef<SearchEntry | undefined>(undefined);
  useEffect(() => {
    if (
      loading ||
      !searchTarget ||
      searchTarget.target?.tool !== "servers" ||
      handledSearch.current === searchTarget
    )
      return;
    handledSearch.current = searchTarget;
    select(searchTarget.target.id);
    setTab("settings");
  }, [searchTarget, loading]);
  const directoryReads = useLatestRequest();
  const selectedRef = useRef(selected); selectedRef.current = selected;
  const [path, setPath] = useState(".");
  const [pathInput, setPathInput] = useState(".");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [file, selectFile] = useState<RemoteEntry | null>(null);
  // Names a new folder, or renames `file`, in the folder that was open when it started.
  const [naming, setNaming] = useState<{ folder: string; file?: RemoteEntry; value: string } | null>(null);
  const [message, setMessage] = useState("");
  const listingRef = useRef<() => Promise<void>>(async () => {});
  const transfers = useTransfers(() => {
    void listingRef.current().catch(() => {});
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const session of Object.values(sessionsRef.current))
        void callTool("ssh_close", { id: session }).catch(() => {});
    };
  }, []);
  const { recovering: recovery } = useConnectionRecovery({
    sessions,
    active: visible && tab === "terminal",
    check: (id) => callTool("ssh_connected", { id }),
    reconnect: async (connectionId, oldSession, isCurrent) => {
      const connection = doc.connections.find((item) => item.id === connectionId);
      if (!connection) throw new Error("Server connection no longer exists.");
      transfers.cancelSession(oldSession);
      const value = await callTool("ssh_connect", { projectId: project.id, connection });
      if (!isCurrent() || sessionsRef.current[connectionId] !== oldSession) { await callTool("ssh_close", { id: value }); return; }
      sessionsRef.current = { ...sessionsRef.current, [connectionId]: value };
      setSessions(sessionsRef.current);
      void callTool("ssh_close", { id: oldSession }).catch(() => {});
      if (selected === connectionId && tab === "files") await list(path, value);
    },
    onExhausted: (key, sessionId) => {
      transfers.cancelSession(sessionId);
      void callTool("ssh_close", { id: sessionId }).catch(() => {});
      const next = { ...sessionsRef.current };
      delete next[key];
      sessionsRef.current = next;
      setSessions(next);
    },
    onError,
  });
  const busy = operationBusy || recovery.includes(selected);
  const current = doc.connections.find((item) => item.id === selected);
  const session = sessions[selected];
  const patch = (value: Partial<ServerConnection>) =>
    set((previous) => ({
      ...previous,
      connections: previous.connections.map((item) =>
        item.id === selected ? { ...item, ...value } : item,
      ),
    }));
  const query = search.trim().toLocaleLowerCase();
  const shownConnections = doc.connections.filter((item) => [item.name, `${item.username}@${item.host}`].some((text) => text.toLocaleLowerCase().includes(query)));
  const add = () => {
    setSearch("");
    const connection = serverConnection();
    set((previous) => ({
      ...previous,
      connections: [...previous.connections, connection],
    }));
    select(connection.id);
    setTab("settings");
  };
  const actions = useAsyncAction({ onBusy: setBusy, lock: working });
  const task = (job: () => Promise<void>) => actions.run(job, { start: () => setMessage(""), error: error => onError(String(error)) });
  const list = async (location: string, sessionId = session, connectionId = selected) => {
    if (!sessionId) return;
    const isLatest = directoryReads.begin();
    const isCurrent = () => isLatest() && selectedRef.current === connectionId && sessionsRef.current[connectionId] === sessionId;
    try {
      const value = await callTool("sftp_list", { id: sessionId, path: location });
      if (!isCurrent()) return;
      setPath(value.path);
      setPathInput(value.path);
      setEntries([...value.entries].sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)));
      selectFile(null);
      setNaming((previous) => previous?.folder === value.path ? previous : null);
    } catch (error) { if (isCurrent()) throw error; }
  };
  const [connecting, setConnecting] = useState<{ name: string; address: string; stage: string } | null>(null);
  const connect = (destination = "terminal", connection = current) =>
    task(async () => {
      if (!connection) return;
      const host = { name: connection.name, address: connection.host + ":" + connection.port };
      setConnecting({ ...host, stage: "Connecting over SSH…" });
      try {
        const value = sessionsRef.current[connection.id] ?? await callTool("ssh_connect", {
          projectId: project.id,
          connection,
        });
        if (!alive.current) {
          void callTool("ssh_close", { id: value });
          return;
        }
        sessionsRef.current = { ...sessionsRef.current, [connection.id]: value };
        setSessions(sessionsRef.current);
        if (destination !== "terminal") setTab(destination);
        setChoosing(false);
        if (destination === "files") {
          setConnecting({ ...host, stage: "Opening remote folder…" });
          await list(".", value, connection.id);
        }
      } finally {
        if (alive.current) setConnecting(null);
      }
    });
  const disconnect = async () => {
    if (!session) return;
    sessionsRef.current = { ...sessionsRef.current };
    delete sessionsRef.current[selected];
    setSessions(sessionsRef.current);
    transfers.cancelSession(session);
    selectFile(null);
    setNaming(null);
    setEntries([]);
    if (tab === "files") setChoosing(true);
    await callTool("ssh_close", { id: session });
  };
  listingRef.current = () =>
    session && tab === "files" ? list(path) : Promise.resolve();
  const transfer = (upload: boolean) =>
    task(async () => {
      if (!session) return;
      let local: string | null = null;
      let remote = "";
      if (upload) {
        local = localFile || await chooseLocalFile("Choose a file to upload");
        if (!local) return;
        remote = `${path.replace(/\/$/, "")}/${local.split(/[\\/]/).pop()}`;
        if (
          !(await confirmAction(
            `Upload to ${remote}? An existing remote file at this path will be replaced.`,
          ))
        )
          return;
      } else {
        if (!file || file.directory) return;
        local = await (
          await import("@tauri-apps/plugin-dialog")
        ).save({ title: "Download file", defaultPath: file.name });
        if (!local) return;
        remote = file.path;
      }
      transfers.enqueue({ session, remote, local, upload });
      setMessage("Added to transfer queue");
    });
  const nameReady = !!naming?.value && !naming.value.includes("/") && naming.value !== naming.file?.name;
  const applyName = () =>
    task(async () => {
      if (!naming) return;
      const target = `${naming.folder}/${naming.value}`;
      await callTool("sftp_mutate", naming.file
        ? { id: session, action: "rename", path: naming.file.path, destination: target }
        : { id: session, action: "mkdir", path: target, destination: "" });
      setNaming(null);
      await list(path);
    });
  const addToLogs = () => {
    if (!current || !file || file.directory) return;
    const existing = current.logSources?.find(source => source.path === file.path);
    if (!existing) patch({ logSources: [...(current.logSources ?? []), { id: crypto.randomUUID(), name: file.name, path: file.path }] });
    setTab("logs");
  };
  const deleteRemote = () =>
    task(async () => {
      if (!file || !(await confirmAction(`Delete ${file.path}? This cannot be undone. Folders must be empty.`))) return;
      await callTool("sftp_mutate", { id: session, action: file.directory ? "rmdir" : "delete", path: file.path, destination: "" });
      await list(path);
    });
  const duplicate = () => {
    if (!current || busy) return;
    const copy = structuredClone(current);
    delete copy.logSources;
    delete copy.logRoot;
    delete copy.logLocalRoot;
    copy.id = crypto.randomUUID();
    copy.name = `${current.name} copy`;
    setSearch("");
    if (copy.credentialDraft) copy.credentialDraft.id = crypto.randomUUID();
    set((previous) => ({
      ...previous,
      connections: [...previous.connections, copy],
    }));
    select(copy.id);
    setTab("settings");
    setEntries([]);
    selectFile(null);
    setNaming(null);
    setPath(".");
  };
  const remove = () =>
    task(async () => {
      if (!current || session) return;
      if (
        !(await confirmAction(
          `Delete “${current.name}”? Its credential stays in Vault. Use Save to keep this change.`,
        ))
      )
        return;
      set((previous) => ({
        ...previous,
        connections: previous.connections.filter(
          (item) => item.id !== current.id,
        ),
      }));
      select("");
      setTab("settings");
    });
  function openHost(item: ServerConnection) {
    select(item.id);
    selectedRef.current = item.id;
    setEntries([]);
    selectFile(null);
    setNaming(null);
    setPath(".");
    setPathInput(".");
    if (tab === "logs") setChoosing(false);
    else void connect(tab, item);
  }
  const emptyServers = <EmptyTool icon={<Server size={24}/>} title="Your servers, close by"
    actions={<button className="primary-button" disabled={busy} onClick={add}><Plus size={15}/>New connection</button>}>
    Add an SSH connection to open a terminal or transfer files.
  </EmptyTool>;
  const renderPicker = (choose: (item: ServerConnection) => void) => !savedDocument.connections.length ? emptyServers : (
    <section className="server-picker" aria-label="Choose a server">
      <h3>Choose a server</h3>
      <div className="server-picker-list">
        {savedDocument.connections.map(item => (
          <button key={item.id} className="service-list-item" disabled={busy} onClick={() => choose(item)}>
            <span className="server-picker-icon"><Server size={16}/></span>
            <strong title={item.name}>{item.name}</strong>
            <code title={item.host}>{item.host}{item.host && item.port !== 22 ? `:${item.port}` : ""}</code>
          </button>
        ))}
      </div>
    </section>
  );
  return (
    <ToolLayout
      title="Servers"
      toolbarActions={
        <><nav className="service-tabs server-tabs" aria-label="Servers sections">
          {Object.entries({ terminal: "Terminals", files: "SFTP", logs: "Logs", settings: "Server Settings" }).map(([value, label]) =>
            <button key={value} aria-label={label} aria-pressed={tab === value} disabled={busy} className={tab === value ? "active" : ""} onClick={() => {
              setTab(value);
              setChoosing(true);
              setLocalFile("");
            }}>{label}</button>)}
        </nav></>
      }
      {...{ loading, dirty, saving, save, saveError, changes }}
      sidebar={tab === "files" ? <SftpLocalFiles selected={localFile} select={setLocalFile}/> : tab !== "settings" ? null :
        <>
          <SidebarHeader title="Connections" count={doc.connections.length}>
            <button className="icon-button" aria-label="New connection" title="New connection" disabled={busy} onClick={add}><Plus size={16} /></button>
          </SidebarHeader>
          <SidebarSearch noun="connections" value={search} onValueChange={setSearch} />
          <div className="sidebar-list" aria-label="Connections">
          {shownConnections.map((item) => (
              <button
                key={item.id}
                className={`service-list-item ${selected === item.id ? "selected" : ""}`}
                disabled={busy}
                onClick={() => {
                  select(item.id);
                  setTab("settings");
                  setEntries([]);
                  selectFile(null);
                  setNaming(null);
                  setPath(".");
                }}
              >
                <span
                  className={`connection-dot ${sessions[item.id] ? "connected" : ""}`}
                />
                <span>
                  {item.name}
                  <small>
                    {item.username}@{item.host || "Host not set"}
                  </small>
                </span>
                {dirtyConnections.has(item.id) && <span className="tool-unsaved-dot" role="img" aria-label={`Unsaved changes in ${item.name}`}/>}
              </button>
          ))}
          {!shownConnections.length && !!doc.connections.length && <SidebarNoMatches noun="connections" onClear={() => setSearch("")} />}
          </div>
        </>
      }
    >
      {tab === "terminal" ? null : connecting ? <div className="service-empty server-connecting" role="status">
        <span className="empty-state-icon"><Server size={24}/></span><h2>{connecting.name}</h2>
        <p>{connecting.address}</p><progress aria-label={connecting.stage}/><p>{connecting.stage}</p>
      </div> : tab !== "settings" && (choosing || !current) ? renderPicker(openHost) : !current ? (
        emptyServers
      ) : (
        <>
          <ContentHeader
            title={current.name}
            connected={!!session && !recovery.includes(selected)}
            status={recovery.includes(selected) ? "Reconnecting…" : session ? "SSH connected" : "Not connected"}
          >
              {tab !== "settings" && <button className="secondary-button" disabled={busy} onClick={() => setChoosing(true)}>Choose server</button>}
              {tab === "settings" && <MoreMenu
                label={`More actions for ${current.name}`}
                items={[
                  { label: "Duplicate", disabled: busy, onSelect: duplicate },
                  { label: "Delete", danger: true, disabled: busy || !!session, onSelect: () => void remove() },
                ]}
              />}
              <button
                className={session ? "secondary-button" : "primary-button"}
                disabled={busy}
                onClick={() =>
                  session ? void task(disconnect) : void connect(tab)
                }
              >
                {connecting ? "Connecting…" : session ? "Disconnect" : "Connect"}
              </button>
          </ContentHeader>
          <div className="service-content" hidden={tab !== "settings"}>
            <fieldset
              disabled={!!session || busy}
              className="service-form-grid"
            >
              <h3>Connection</h3>
              <Field label="Connection name">
                <input
                  value={current.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </Field>
              <Field label="Host">
                <input
                  aria-label="Host"
                  value={current.host}
                  onChange={(e) =>
                    patch({ host: e.target.value, fingerprint: "" })
                  }
                />
              </Field>
              <Field label="Port">
                <input
                  type="number"
                  min="1"
                  max="65535"
                  value={current.port}
                  onChange={(e) =>
                    patch({ port: Number(e.target.value), fingerprint: "" })
                  }
                />
              </Field>
              <h3>Authentication</h3>
              <Field label="Authentication">
                <CustomSelect value={current.auth} onChange={(e) => patch({ auth: e.target.value as ServerConnection["auth"], vaultItemId: "", credentialDraft: undefined })}>
                  <option value="agent">SSH agent</option><option value="key">Private key</option><option value="password">Password</option>
                </CustomSelect>
              </Field>
              <div className="service-field"><span>Vault credential</span><CredentialPicker key={`${current.id}:${current.auth}`} projectId={project.id} name={current.name} kind={current.auth === "key" ? "privateKey" : current.auth === "agent" ? "agent" : "login"} value={current} onChange={patch} disabled={saving || busy}/></div>
            </fieldset>
            <p className="service-hint server-fingerprint-hint">Changes require Save. Host fingerprints are recorded automatically on first connection and verified on every reconnect.</p>

          </div>
          {tab === "logs" && <Suspense fallback={<div className="loading">Preparing logs…</div>}><ServerLogs key={current.id} connection={current} session={session} projectId={project.id} roots={folderOrder} onOpenFile={onOpenFile} patch={patch} onError={onError}/></Suspense>}
          {tab === "files" && (
            <div className="sftp-remote">
              <div className="sftp-toolbar">
                <button className="icon-button"
                  title="Parent folder" aria-label="Parent folder"
                  disabled={busy}
                  onClick={() => void task(() => list(`${path}/..`))}
                >
                  <ArrowUp size={16} />
                </button>
                <input
                  aria-label="Remote folder"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void task(() => list(pathInput));
                  }}
                />
                <button className="icon-button"
                  title="Refresh remote files" aria-label="Refresh remote files"
                  disabled={busy}
                  onClick={() => void task(() => list(path))}
                >
                  <RefreshCw size={15} />
                </button>
                <button className="icon-button" title="Upload a file here" aria-label="Upload" disabled={busy} onClick={() => void transfer(true)}>
                  <Upload size={16} />
                </button>
                <button className="icon-button" title="Download selected file" aria-label="Download" disabled={busy || !file || file.directory} onClick={() => void transfer(false)}>
                  <Download size={16} />
                </button>
                <MoreMenu label="More file actions" disabled={busy} items={[
                  { label: "New folder…", onSelect: () => setNaming({ folder: path, value: "" }) },
                  { label: "Add to Logs", disabled: !file || file.directory, onSelect: addToLogs },
                  { label: "Rename…", disabled: !file, onSelect: () => file && setNaming({ folder: path, file, value: file.name }) },
                  { label: "Delete", danger: true, disabled: !file, onSelect: () => void deleteRemote() },
                ]} />
              </div>
              {naming && <form className="sftp-toolbar sftp-naming" onSubmit={(event) => { event.preventDefault(); if (nameReady && !busy) void applyName(); }}>
                <input
                  autoFocus
                  aria-label="New remote name"
                  placeholder={naming.file ? "New name" : "Folder name"}
                  value={naming.value}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setNaming({ ...naming, value: event.target.value })}
                  onKeyDown={(event) => { if (event.key === "Escape") setNaming(null); }}
                />
                <button type="submit" className="primary-button" disabled={busy || !nameReady}>{naming.file ? "Rename" : "Create folder"}</button>
                <button type="button" className="secondary-button" onClick={() => setNaming(null)}>Cancel</button>
              </form>}
              {message && <p role="status">{message}</p>}
              {transfers.jobs.length > 0 && (
                <section className="transfer-queue" aria-label="File transfers">
                  <div className="service-subheading">
                    <strong>Transfers</strong>
                    <button className="secondary-button compact" onClick={transfers.clear}>Clear finished</button>
                  </div>
                  {transfers.jobs.map((job) => (
                    <div className="transfer-job" key={job.id}>
                      <span title={`${job.local} ↔ ${job.remote}`}>
                        {job.upload ? "↑" : "↓"} {job.remote.split("/").at(-1)}
                      </span>
                      <progress
                        max={job.total ?? undefined}
                        value={job.total ? job.bytes : undefined}
                      />
                      <small>
                        {job.status} · {job.bytes.toLocaleString()}{" "}
                        {job.total ? `/ ${job.total.toLocaleString()}` : ""}{" "}
                        bytes
                      </small>
                      {["queued", "running"].includes(job.status) && (
                        <button className="secondary-button compact" onClick={() => transfers.cancel(job.id)}>
                          Cancel
                        </button>
                      )}
                      {job.error && <p>{job.error}</p>}
                    </div>
                  ))}
                </section>
              )}
              <SftpTable label="Remote files" entries={entries} selected={file?.path} select={selectFile}
                open={entry => void task(() => list(entry.path))}/>
            </div>
          )}
        </>
      )}
      <Suspense fallback={tab === "terminal" ? <div className="loading">Preparing terminals…</div> : null}>
        <ServerTerminalPanel sessions={sessions} selected={tab === "terminal"} visible={visible && tab === "terminal"}
          onError={onError} connect={async host => { await connect("terminal", host); return !!sessionsRef.current[host.id]; }}
          pendingHost={connecting && tab === "terminal" ? connecting : null}
          picker={renderPicker} />
      </Suspense>
    </ToolLayout>
  );
});
