import { ideThemes, normalizeTheme } from "../theme/ideThemes";
import { exportAppData, importAppData, parseAppData, type ImportMode } from "../lib/appData";
import ContentHeader from "./ContentHeader";
import CustomSelect from "./CustomSelect";
import SaveStatus from "./SaveStatus";
import McpSettings from "./McpSettings";
import "./settings.css";
import { useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { Plus, Save, Trash2, Settings2, Code2, TerminalSquare, Sparkles, Database } from "./DesignIcons";
import { useSaveShortcut } from "../lib/saveShortcut";
import { defaultSettings, loadSettings, saveSettings } from "../lib/settings";
const sections = [
  { id: "appearance", title: "Appearance", detail: "Choose how Octode looks.", icon: Settings2 },
  { id: "editor", title: "Editor", detail: "Adjust text and editing preferences.", icon: Code2 },
  { id: "terminal", title: "Terminal", detail: "Manage launch and saved commands.", icon: TerminalSquare },
  { id: "integrations", title: "Integrations", detail: "Connect Octode to Codex.", icon: Sparkles },
  { id: "data", title: "App data", detail: "Back up or restore your workspace.", icon: Database },
] as const;
type SettingsSection = (typeof sections)[number]["id"];

export default function SettingsModal({ visible = true, beforeReplace }: { visible?: boolean; beforeReplace: () => Promise<void> }) {
  const [section, setSection] = useState<SettingsSection>("appearance");
  const content = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(loadSettings);
  const [saved, setSaved] = useState(value);
  const changes = (Object.keys(value) as (keyof typeof value)[]).filter((key) => JSON.stringify(value[key]) !== JSON.stringify(saved[key])).length;
  const reload = () => { const next = loadSettings(); setValue(next); setSaved(next); };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mcpBusy, setMcpBusy] = useState(false);
  const blocked = busy || mcpBusy;
  const [includeCredentials, setIncludeCredentials] = useState(true);
  const [pendingImport, setPendingImport] = useState<{ raw: string; name: string; projects: number; notes: number } | null>(null);
  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [message, setMessage] = useState("");
  const importInput = useRef<HTMLInputElement>(null);
  const save = () => {
    if (blocked || pendingImport || !changes) return;
    try {
      saveSettings(value);
      reload();
      setError("");
      setMessage("Settings saved.");
    } catch (reason) {
      setError(String(reason));
    }
  };
  useSaveShortcut(visible && !blocked && !pendingImport, save);
  const [draggingCommand, setDraggingCommand] = useState<string | null>(null);
  const [dropCommand, setDropCommand] = useState<string | null>(null);
  const drag = useRef<{ id: string; target: string } | null>(null);
  const moveCommand = (id: string, target: string) => {
    setValue((previous) => {
      const from = previous.terminalCommands.findIndex((item) => item.id === id);
      const to = previous.terminalCommands.findIndex((item) => item.id === target);
      if (from < 0 || to < 0 || from === to) return previous;
      const terminalCommands = [...previous.terminalCommands];
      terminalCommands.splice(to, 0, ...terminalCommands.splice(from, 1));
      return { ...previous, terminalCommands };
    });
  };
  const endDrag = () => {
    drag.current = null;
    setDraggingCommand(null);
    setDropCommand(null);
  };
  return (
      <form
        className="settings-workspace settings-modal"
        role="region"
        style={visible ? undefined : { display: "none" }}
        aria-label="Settings"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <ContentHeader title="Settings">
            <SaveStatus state={changes ? "unsaved" : "saved"} count={changes} />
            <button className="secondary-button"
              type="button"
              disabled={blocked || !!pendingImport}
              onClick={() => setValue({ ...defaultSettings })}
            >
              Reset defaults
            </button>
            <button data-save-shortcut className={changes ? "primary-button" : "secondary-button"} disabled={!changes || blocked || !!pendingImport} type="submit">
              <Save size={14} />Save
            </button>
        </ContentHeader>
        <div className="settings-layout">
          <nav className="settings-sidebar" aria-label="Settings sections">
            <span className="settings-sidebar-label">Preferences</span>
            {sections.map(({ id, title, icon: Icon }) => <button
              key={id} type="button" aria-current={section === id ? "page" : undefined}
              disabled={blocked || !!pendingImport}
              onClick={() => { setSection(id); setError(""); setMessage(""); content.current?.scrollTo?.(0, 0); }}
            ><Icon size={16} /><span>{title}</span></button>)}
            <p>Changes to preferences apply when you save.</p>
          </nav>
        <div className="settings-body" ref={content}>
        {!pendingImport && <div className="settings-page-heading"><h3>{sections.find((item) => item.id === section)!.title}</h3><p>{sections.find((item) => item.id === section)!.detail}</p></div>}
        {!pendingImport && <>
        <section className="settings-content-section" aria-label="Appearance preferences" hidden={section !== "appearance"}>
        <label>
          Theme
          <CustomSelect
            aria-label="Theme"
            value={value.theme}
            onChange={(event) => setValue({ ...value, theme: normalizeTheme(event.target.value) })}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            {Object.entries(ideThemes).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
          </CustomSelect>
        </label>
        </section>
        <section className="settings-content-section" aria-label="Editor preferences" hidden={section !== "editor"}>
        <label>
          Font size
          <input
            aria-label="Editor font size"
            type="number"
            min="10"
            max="22"
            value={value.fontSize}
            onChange={(event) =>
              setValue({
                ...value,
                fontSize: Math.max(
                  10,
                  Math.min(22, Number(event.target.value) || 13),
                ),
              })
            }
          />
        </label>
        <label>
          Indent size
          <CustomSelect
            aria-label="Indent size"
            value={value.tabSize}
            onChange={(event) =>
              setValue({ ...value, tabSize: Number(event.target.value) })
            }
          >
            {[2, 4, 8].map((value) => (
              <option key={value} value={value}>
                {value} spaces
              </option>
            ))}
          </CustomSelect>
        </label>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={value.wordWrap === "on"}
            onChange={(event) =>
              setValue({
                ...value,
                wordWrap: event.target.checked ? "on" : "off",
              })
            }
          />
          Wrap long lines
        </label>
        </section>
        <section className="settings-content-section" aria-label="Terminal preferences" hidden={section !== "terminal"}>
        <label>
          <span className="settings-command-label">Launch command<small>Runs when you press {navigator.platform.toLowerCase().includes("mac") ? "⌘2" : "Ctrl+2"} twice</small></span>
          <input
            aria-label="Terminal launch command"
            type="text"
            value={value.terminalCommand}
            maxLength={4096}
            placeholder="codex"
            onChange={(event) =>
              setValue({ ...value, terminalCommand: event.target.value })
            }
          />
        </label>
        <div className="settings-saved-commands" role="group" aria-label="Saved terminal commands">
          <div className="settings-command-heading"><strong>Saved commands</strong><div className="settings-command-actions">

            <button className="secondary-button compact" type="button" disabled={value.terminalCommands.length >= 100} onClick={() => setValue({ ...value, terminalCommands: [...value.terminalCommands, { id: crypto.randomUUID(), name: "", command: "" }] })}><Plus size={14} />Add command</button>
          </div></div>
          <p className="settings-note">Run in the current terminal tab. Drag the left handle to reorder. Save to keep edits and order.</p>
          {!value.terminalCommands.length && <p className="settings-note">No saved commands yet.</p>}
          {!!value.terminalCommands.length && <div className="settings-command-columns" aria-hidden="true"><span /><span>Name (optional)</span><span>Command</span></div>}
          <div className="settings-command-list">
          {value.terminalCommands.map((command, index) => <div className={`settings-saved-command${draggingCommand === command.id ? " is-dragging" : ""}${dropCommand === command.id && dropCommand !== draggingCommand ? " is-drop-target" : ""}`} data-command-id={command.id} key={command.id}>
            <button type="button" className="settings-command-handle" aria-label={`Reorder command ${index + 1}`} title="Drag to reorder · Arrow Up/Down to move"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: command.id, target: command.id };
                setDraggingCommand(command.id);
              }}
              onPointerMove={(event) => {
                if (!drag.current) return;
                const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-command-id]");
                if (row?.dataset.commandId) {
                  drag.current.target = row.dataset.commandId;
                  setDropCommand(row.dataset.commandId);
                }
                const viewport = content.current;
                if (viewport) {
                  const bounds = viewport.getBoundingClientRect();
                  if (event.clientY > bounds.bottom - 36) viewport.scrollTop += 12;
                  else if (event.clientY < bounds.top + 36) viewport.scrollTop -= 12;
                }
              }}
              onPointerUp={() => { if (drag.current) moveCommand(drag.current.id, drag.current.target); endDrag(); }}
              onPointerCancel={endDrag} onLostPointerCapture={endDrag}
              onKeyDown={(event) => {
                if (event.key === "Escape") { endDrag(); return; }
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const target = value.terminalCommands[index + (event.key === "ArrowUp" ? -1 : 1)];
                if (target) moveCommand(command.id, target.id);
              }}
            ><GripVertical size={14} /></button>
            <input aria-label={`Command ${index + 1} name`} title="Name (optional)" type="text" maxLength={100} placeholder="Optional name" value={command.name ?? ""} onChange={(event) => setValue({ ...value, terminalCommands: value.terminalCommands.map((item) => item.id === command.id ? { ...item, name: event.target.value } : item) })} />
            <input aria-label={`Command ${index + 1} text`} title={command.command || "Command"} type="text" maxLength={4096} placeholder="npm run dev" spellCheck={false} autoCorrect="off" autoCapitalize="off" value={command.command} onChange={(event) => setValue({ ...value, terminalCommands: value.terminalCommands.map((item) => item.id === command.id ? { ...item, command: event.target.value } : item) })} />
            <div className="settings-command-row-actions">
              <button type="button" className="icon-button compact danger" aria-label={`Delete command ${index + 1}`} title="Delete command" onClick={() => setValue({ ...value, terminalCommands: value.terminalCommands.filter((item) => item.id !== command.id) })}><Trash2 size={13} /></button>
            </div>
          </div>)}
          </div>
        </div>
        </section>
        <section className="settings-content-section" aria-label="Integration preferences" hidden={section !== "integrations"}>
          <McpSettings onBusyChange={setMcpBusy} />
        </section>
        <section className="settings-content-section" aria-label="App data preferences" hidden={section !== "data"}>
        <p className="settings-note">Back up global Notes (including open drafts), projects, saved connections, API environments, workspace state, recovery drafts, and preferences. Source files and running sessions are not included. Save tool changes before exporting.</p>
        <label className="settings-check"><input type="checkbox" checked={includeCredentials} disabled={blocked || !!pendingImport} onChange={(event) => setIncludeCredentials(event.target.checked)} /> Include saved passwords and secrets</label>
        {includeCredentials && <p className="settings-note">Passwords are included in this readable backup, so keep it private. Older passwords may require a one-time Keychain approval per item. After migration, Octode uses one unlock per app session. Canceling access stops the export.</p>}
        <div className="settings-data-actions">
          <button className="secondary-button" type="button" disabled={blocked || !!pendingImport} onClick={async () => {
            setBusy(true); setError(""); setMessage("Choose where to save the backup. Passwords are gathered after you choose a file.");
            try {
              const path = await exportAppData(includeCredentials);
              setMessage(path ? "App data exported." : "Export canceled.");
            } catch (reason) { setMessage(""); setError(String(reason)); }
            finally { setBusy(false); }
          }}>{busy && !pendingImport ? "Exporting…" : "Export app data"}</button>
          <button className="secondary-button" type="button" disabled={blocked || !!pendingImport} onClick={() => importInput.current?.click()}>Import app data</button>
        </div>
        <p className="settings-note">Choose Merge or Replace after selecting a backup. Project folders must be available at their saved paths or relinked through Edit project.</p>
        <input ref={importInput} type="file" accept=".json,application/json" aria-label="App data file" hidden onChange={async (event) => {
          const file = event.target.files?.[0]; event.target.value = "";
          if (!file) return;
          setBusy(true); setError(""); setMessage("");
          try {
            if (file.size > 20 * 1024 * 1024) throw new Error("App data exceeds 20 MB.");
            const raw = await file.text();
            const backup = parseAppData(raw);
            setImportMode("merge");
            setPendingImport({ raw, name: file.name, projects: backup.projects.length, notes: backup.notes?.length ?? 0 });
          } catch (reason) { setError(String(reason)); }
          finally { setBusy(false); }
        }} />
        </section></>}
        {pendingImport && <div className="settings-note" role="group" aria-label="Review app data import">
          <strong>{pendingImport.name}</strong>
          <p>{pendingImport.projects} projects and {pendingImport.notes} notes in this backup.</p>
          <CustomSelect className="settings-import-mode" aria-label="Import mode" value={importMode} disabled={busy} onChange={(event) => setImportMode(event.target.value as ImportMode)}>
            <option value="merge">Merge with current data</option>
            <option value="replace">Replace current data</option>
          </CustomSelect>
          <p>{importMode === "merge" ? "Adds projects and Notes as new copies. Keeps existing projects, Notes, live drafts, and preferences; adds missing preferences." : "Replaces all saved projects, Notes, workspace settings, recovery drafts, and preferences with this backup. Closes open project workspaces and their connections. Source files stay on disk. Save or discard unsaved tool changes first. This cannot be undone without another backup."}</p>
          <div className="settings-data-actions">
            <button className="secondary-button" type="button" disabled={busy} onClick={() => { setPendingImport(null); setError(""); }}>Cancel import</button>
            <button type="button" className="primary-button" disabled={busy} onClick={async () => {
              setBusy(true); setError(""); setMessage("");
              try {
                if (importMode === "replace") await beforeReplace();
                const count = await importAppData(pendingImport.raw, importMode);
                reload(); setMessage(`Imported ${count} project${count === 1 ? "" : "s"} and ${pendingImport.notes} note${pendingImport.notes === 1 ? "" : "s"}.`);
                setPendingImport(null);
              } catch (reason) { setError(String(reason)); }
              finally { setBusy(false); }
            }}>{busy ? "Importing…" : importMode === "replace" ? "Import and replace" : "Import and merge"}</button>
          </div>
        </div>}
        {message && <p role="status">{message}</p>}
        <p className="settings-note">
          Code autosaves. Server, Database, and API settings require Save.
          Requests, SQL, and database Apply stay explicit. Autocomplete is
          disabled throughout.
        </p>
        {error && <p role="alert">{error}</p>}
        </div>
        </div>
      </form>
  );
}
