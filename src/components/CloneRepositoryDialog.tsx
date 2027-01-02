import { useRef, useState, type FormEvent } from "react";
import { callNative } from "../lib/nativeCommands";
import { GitBranch, X } from "./DesignIcons";
import Modal from "./Modal";

function suggestedFolder(source: string) {
  const path = source.trim().split(/[?#]/, 1)[0].replace(/[\\/]+$/, "");
  // SCP-style URLs use a colon before the path, e.g. git@host:repo.git.
  return path.split(/[\\/:]/).at(-1)?.replace(/\.git$/i, "") ?? "";
}

export default function CloneRepositoryDialog({ onClone, onClose }: {
  onClone: (path: string) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState("");
  const [parent, setParent] = useState("");
  const [customName, setCustomName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const name = customName ?? suggestedFolder(source);
  const close = () => { if (!pending.current) onClose(); };

  async function browse() {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const path = await open({
        directory: true,
        defaultPath: parent || undefined,
        title: "Choose a parent folder for the clone",
      });
      if (path) setParent(path);
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function clone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !source.trim() || !parent || !name.trim()) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      onClone(await callNative("git_clone", { source: source.trim(), parent, name: name.trim() }));
    } catch (reason) {
      setError(String(reason));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal className="modal-backdrop" onClick={close}>
      <form
        className="modal project-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="clone-repository-heading"
        aria-busy={busy}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === "Escape") close(); }}
        onSubmit={(event) => void clone(event)}
      >
        <div className="modal-heading">
          <span className="project-icon"><GitBranch size={24} /></span>
          <div><h2 id="clone-repository-heading">Clone Git repository</h2></div>
          <button className="icon-button" type="button" aria-label="Close" title="Close" disabled={busy} onClick={close}><X size={20} /></button>
        </div>
        <div className="project-dialog-body">
          <label className="field-label">
            Repository URL
            <input autoFocus required disabled={busy} spellCheck={false} autoCapitalize="off" autoCorrect="off"
              placeholder="https://github.com/owner/repository.git" value={source}
              onChange={(event) => setSource(event.target.value)} />
          </label>
          <div className="project-folder-field">
            <label htmlFor="clone-parent-folder" className="field-label">Parent folder</label>
            <div className="clone-parent-picker">
              <input id="clone-parent-folder" readOnly placeholder="Choose a local folder" value={parent} title={parent} />
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void browse()}>Browse…</button>
            </div>
          </div>
          <label className="field-label">
            Folder name
            <input required disabled={busy} spellCheck={false} value={name}
              onChange={(event) => setCustomName(event.target.value)} />
          </label>
          {busy && <p className="service-hint" role="status">Cloning repository…</p>}
          {error && <p className="error-banner" role="alert">{error}</p>}
        </div>
        <div className="modal-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button>
          <button className="primary-button" disabled={busy || !source.trim() || !parent || !name.trim()}>
            {busy ? "Cloning…" : "Clone"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
