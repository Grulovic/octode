import { callTool } from "../lib/nativeCommands";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { memo, useMemo } from "react";
import { useConnectionRecovery } from "../hooks/useConnectionRecovery";
import { registerMcpState } from "../lib/mcpState";
import { useSaveShortcut } from "../lib/saveShortcut";
import { changedIds } from "../lib/toolChanges";
import CustomSelect from "./CustomSelect";
import type { SearchEntry } from "../lib/searchEverywhere";
import { useToolView } from "../hooks/useToolView";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowUp, Download, Upload } from "lucide-react";
import { Server, Copy, Folder, Plus, RefreshCw, Trash2 } from "./DesignIcons";
import { useToolDocument } from "../hooks/useToolDocument";
import { serverDocument, serverConnection } from "../lib/toolDefaults";
import type { RemoteEntry, ServerConnection } from "../toolTypes";
import {
  ToolLayout,
  Field,
  SecretField,
  EmptyTool,
  chooseLocalFile,
  confirmAction,
  type ToolProps,
} from "./ToolLayout";
import { useTransfers } from "../hooks/useTransfers";
const ServerLogs = lazy(() => import("./ServerLogs"));
const RemoteTerminal = lazy(() => import("./RemoteTerminal"));
export default memo(function ServersWorkspace({
  project,
  visible,
  searchTarget,
  onError,
  onDirty,
  onOpenFile,
}: ToolProps & { onOpenFile?: (path: string, line: number) => void }) {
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
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [file, selectFile] = useState<RemoteEntry | null>(null);
  const [newName, setNewName] = useState("");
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
    onExhausted: (key) => {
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
  const add = () => {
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
  const list = async (location: string, sessionId = session) => {
    if (!sessionId) return;
    const connectionId = selected, isLatest = directoryReads.begin();
    const isCurrent = () => isLatest() && selectedRef.current === connectionId && sessionsRef.current[connectionId] === sessionId;
    try {
      const value = await callTool("sftp_list", { id: sessionId, path: location });
      if (!isCurrent()) return;
      setPath(value.path);
      setEntries([...value.entries].sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)));
      selectFile(null);
    } catch (error) { if (isCurrent()) throw error; }
  };
  const connect = (destination = "terminal") =>
    task(async () => {
      if (!current) return;
      const value = await callTool("ssh_connect", {
        projectId: project.id,
        connection: current,
      });
      if (!alive.current) {
        void callTool("ssh_close", { id: value });
        return;
      }
      sessionsRef.current = { ...sessionsRef.current, [current.id]: value };
      setSessions(sessionsRef.current);
      setTab(destination);
      if (destination === "files") await list(path, value);
    });
  const reconnectTerminal = (connectionId: string, oldSession: string) => task(async () => {
    if (recovery.includes(connectionId)) return;
    const connection = doc.connections.find(item => item.id === connectionId);
    if (!connection) return;
    const value = await callTool("ssh_connect", { projectId: project.id, connection });
    if (!alive.current || sessionsRef.current[connectionId] !== oldSession) {
      await callTool("ssh_close", { id: value });
      return;
    }
    transfers.cancelSession(oldSession);
    sessionsRef.current = { ...sessionsRef.current, [connectionId]: value };
    setSessions(sessionsRef.current);
    void callTool("ssh_close", { id: oldSession }).catch(() => {});
  });
  const disconnect = async () => {
    if (!session) return;
    sessionsRef.current = { ...sessionsRef.current };
    delete sessionsRef.current[selected];
    setSessions(sessionsRef.current);
    transfers.cancelSession(session);
    await callTool("ssh_close", { id: session });
    setSessions((previous) => {
      const next = { ...previous };
      delete next[selected];
      return next;
    });
    setTab("settings");
    setEntries([]);
  };
  listingRef.current = () =>
    session && tab === "files" ? list(path) : Promise.resolve();
  const transfer = (upload: boolean) =>
    task(async () => {
      if (!session) return;
      let local: string | null = null;
      let remote = "";
      if (upload) {
        local = await chooseLocalFile("Choose a file to upload");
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
  const duplicate = () => {
    if (!current || busy) return;
    const copy = structuredClone(current);
    copy.id = crypto.randomUUID();
    copy.name = `${current.name} copy`;
    set((previous) => ({
      ...previous,
      connections: [...previous.connections, copy],
    }));
    select(copy.id);
    setTab("settings");
    setEntries([]);
    selectFile(null);
    setPath(".");
  };
  const remove = () =>
    task(async () => {
      if (!current || session) return;
      if (
        !(await confirmAction(
          `Delete “${current.name}”? Use Save to keep this change.`,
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
  return (
    <ToolLayout
      title="Servers"
      toolbarActions={
        <button
          type="button"
          className="secondary-button"
          title="New server"
          disabled={busy}
          onClick={add}
        >
          <Plus size={15} />
          New connection
        </button>
      }
      {...{ loading, dirty, saving, save, saveError, changes }}
      sidebar={
        <>
          {doc.connections.map((item) => (
            <div
              className={`api-request-row ${selected === item.id ? "selected" : ""}`}
              key={item.id}
            >
              <button
                className={`service-list-item ${selected === item.id ? "selected" : ""}`}
                onClick={() => {
                  select(item.id);
                  setTab("settings");
                  setEntries([]);
                  selectFile(null);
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
            </div>
          ))}
        </>
      }
    >
      {!current ? (
        <>
          <EmptyTool icon={<Server size={24} />} title="Your servers, close by">
            Add an SSH connection to open a terminal or transfer files.
            Host fingerprints are checked automatically when connecting.
          </EmptyTool>
        </>
      ) : (
        <>
          <div className="service-content connection-header">
            <div>
              <div className="connection-title">
                <h2>{current.name}</h2>
              </div>
              <p className="service-hint">
                {recovery.includes(selected) ? "Reconnecting…" : session ? "SSH connected" : "Not connected"} · Changes require
                Save
              </p>
            </div>
            <div className="connection-header-buttons">                <button
                  title="Duplicate server"
                  aria-label={`Duplicate server ${current.name}`}
                  disabled={busy}
                  onClick={duplicate}
                >
                  <Copy size={18} />
                </button>
                <button
                  title="Delete server"
                  aria-label={`Delete server ${current.name}`}
                  disabled={busy || !!session}
                  onClick={() => void remove()}
                >
                  <Trash2 size={18} />
                </button>

              <button
                className="primary-button"
                disabled={busy}
                onClick={() =>
                  session ? void task(disconnect) : void connect()
                }
              >
                {busy ? "Working…" : session ? "Disconnect" : "Connect"}
              </button>
            </div>
          </div>
          <div className="service-tabs server-tabs">
            {["settings", "terminal", "files", "logs"].map((value) => (
              <button
                key={value}
                className={tab === value ? "active" : ""}
                disabled={busy}
                onClick={() => {
                  if (value !== "settings" && value !== "logs" && !session) {
                    void connect(value);
                    return;
                  }
                  setTab(value);
                  if (value === "files") void task(() => list(path));
                }}
              >
                {value === "files" ? "SFTP files" : value}
              </button>
            ))}
          </div>
          <div className="service-content" hidden={tab !== "settings"}>
            <fieldset
              disabled={!!session || busy}
              className="service-form-grid"
            >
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
              <Field label="Username">
                <input
                  value={current.username}
                  onChange={(e) => patch({ username: e.target.value })}
                />
              </Field>
              <Field label="Authentication">
                <CustomSelect
                  value={current.auth}
                  onChange={(e) =>
                    patch({ auth: e.target.value as ServerConnection["auth"] })
                  }
                >
                  <option value="agent">SSH agent</option>
                  <option value="key">Private key</option>
                  <option value="password">Password</option>
                </CustomSelect>
              </Field>
              {current.auth === "password" && (
                <SecretField
                  label="Password"
                  value={current.password}
                  onChange={(password) => patch({ password })}
                />
              )}{" "}
              {current.auth === "key" && (
                <>
                  <Field label="Private key file">
                    <span className="input-with-button">
                      <input
                        value={current.keyPath}
                        onChange={(e) => patch({ keyPath: e.target.value })}
                      />
                      <button
                        onClick={() =>
                          void callTool("ssh_key_directory", {})
                            .then((directory) =>
                              chooseLocalFile("Select private key", directory),
                            )
                            .then((path) => {
                              if (path) patch({ keyPath: path });
                            })
                            .catch((error) => onError(String(error)))
                        }
                      >
                        Choose
                      </button>
                    </span>
                  </Field>
                  <SecretField
                    label="Key passphrase"
                    value={current.passphrase}
                    onChange={(passphrase) => patch({ passphrase })}
                  />
                </>
              )}
            </fieldset>
            <p className="service-hint server-fingerprint-hint">Host fingerprints are recorded automatically on first connection and verified on every reconnect.</p>

          </div>
          {Object.entries(sessions).map(([connectionId, sessionId]) => (
            <div
              key={sessionId}
              className="remote-terminal-container"
              style={{
                display:
                  tab === "terminal" && selected === connectionId
                    ? "flex"
                    : "none",
              }}
            >
              <Suspense
                fallback={<div className="loading">Preparing terminal…</div>}
              >
                <RemoteTerminal
                  session={sessionId}
                  reconnecting={busy}
                  onReconnect={() => void reconnectTerminal(connectionId, sessionId)}
                  visible={
                    visible && tab === "terminal" && selected === connectionId
                  }
                  onError={onError}
                />
              </Suspense>
            </div>
          ))}
          {tab === "logs" && <Suspense fallback={<div className="loading">Preparing logs…</div>}><ServerLogs key={current.id} connection={current} session={session} projectId={project.id} roots={project.roots} onOpenFile={onOpenFile} patch={patch} onError={onError}/></Suspense>}
          {tab === "files" && (
            <div className="service-content">
              <div className="sftp-toolbar">
                <button
                  title="Parent folder"
                  disabled={busy}
                  onClick={() => void task(() => list(`${path}/..`))}
                >
                  <ArrowUp size={16} />
                </button>
                <input
                  aria-label="Remote folder"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void task(() => list(path));
                  }}
                />
                <button
                  title="Refresh remote files"
                  disabled={busy}
                  onClick={() => void task(() => list(path))}
                >
                  <RefreshCw size={15} />
                </button>
                <button disabled={busy || !file || file.directory} onClick={() => {
                  if (!file || file.directory) return;
                  const existing = current.logSources?.find(source => source.path === file.path);
                  if (!existing) patch({ logSources: [...(current.logSources ?? []), { id: crypto.randomUUID(), name: file.name, path: file.path }] });
                  setTab("logs");
                }}>Add to Logs</button>
                <button disabled={busy} onClick={() => void transfer(true)}>
                  <Upload size={14} />
                  Upload
                </button>
                <button
                  disabled={busy || !file || file.directory}
                  onClick={() => void transfer(false)}
                >
                  <Download size={14} />
                  Download
                </button>
              </div>
              {message && <p role="status">{message}</p>}
              {transfers.jobs.length > 0 && (
                <section className="transfer-queue" aria-label="File transfers">
                  <div className="service-subheading">
                    <strong>Transfers</strong>
                    <button onClick={transfers.clear}>Clear finished</button>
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
                        <button onClick={() => transfers.cancel(job.id)}>
                          Cancel
                        </button>
                      )}
                      {job.error && <p>{job.error}</p>}
                    </div>
                  ))}
                </section>
              )}
              <div className="data-grid">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Size</th>
                      <th>Modified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr
                        key={entry.path}
                        className={file?.path === entry.path ? "selected" : ""}
                        onClick={() => selectFile(entry)}
                        onDoubleClick={() => {
                          if (entry.directory)
                            void task(() => list(entry.path));
                        }}
                      >
                        <td>
                          {entry.directory && <Folder size={13} />} {entry.name}
                        </td>
                        <td>
                          {entry.directory ? "—" : entry.size.toLocaleString()}
                        </td>
                        <td>
                          {entry.modified
                            ? new Date(entry.modified * 1000).toLocaleString()
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="service-hint">
                Double-click folders to open them. Transfers run only when you
                choose Upload or Download.
              </p>
              <div className="sftp-toolbar">
                <input
                  aria-label="New remote name"
                  placeholder="New folder name or rename target"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <button
                  disabled={busy || !newName || newName.includes("/")}
                  onClick={() =>
                    void task(async () => {
                      await callTool("sftp_mutate", {
                        id: session,
                        action: "mkdir",
                        path: `${path}/${newName}`,
                        destination: "",
                      });
                      setNewName("");
                      await list(path);
                    })
                  }
                >
                  New folder
                </button>
                <button
                  disabled={busy || !file || !newName || newName.includes("/")}
                  onClick={() =>
                    void task(async () => {
                      if (!file) return;
                      await callTool("sftp_mutate", {
                        id: session,
                        action: "rename",
                        path: file.path,
                        destination: `${path}/${newName}`,
                      });
                      setNewName("");
                      await list(path);
                    })
                  }
                >
                  Rename selected
                </button>
                <button
                  disabled={busy || !file}
                  onClick={() =>
                    void task(async () => {
                      if (
                        file &&
                        (await confirmAction(
                          `Delete ${file.path}? This cannot be undone. Folders must be empty.`,
                        ))
                      ) {
                        await callTool("sftp_mutate", {
                          id: session,
                          action: file.directory ? "rmdir" : "delete",
                          path: file.path,
                          destination: "",
                        });
                        await list(path);
                      }
                    })
                  }
                >
                  Delete selected
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </ToolLayout>
  );
});
