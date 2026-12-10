import { useLatestRequest } from "../hooks/useLatestRequest";
import { createGlobalToolStatus } from "./GlobalToolStatus";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { listProjects, desktop, previewProject } from "../lib/bridge";
import { reconcileVaultDraft, deleteVault, vaultUsage, credentialsChanged, type CredentialUse, registerVaultBackup, listVaults, loadVault, saveVault, type VaultDocument } from "../lib/vaults";
import type { Project } from "../types";
import type { WorkspaceRuntime } from "../lib/workspaceRegistry";
import { registerPendingToolSave } from "../lib/toolSaves";
import { useSaveShortcut } from "../lib/saveShortcut";
import { useNotesVisibility } from "./NotesProvider";
import { confirmAction } from "./ToolLayout";
const shell = createGlobalToolStatus("Vault");
export const useVaultStatus = shell.useStatus;
export const useVaultVisibility = shell.useVisibility;
function useModel(runtime: WorkspaceRuntime) {
  const notes = useNotesVisibility();
  const [visible, show] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [catalog, setCatalog] = useState<VaultDocument[]>([]);
  const [drafts, setDrafts] = useState<Record<string, VaultDocument>>({});
  const [saved, setSaved] = useState<Record<string, VaultDocument>>({});
  const savedRef = useRef(saved); savedRef.current = saved;
  const [active, setActive] = useState("");
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const externalReads = useRef(new Map<string, number>());
  const [usage, setUsage] = useState<CredentialUse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef<Promise<unknown> | null>(null);
  const reads = useLatestRequest();
  const dirty = Object.values(drafts).some((doc) => JSON.stringify(doc) !== JSON.stringify(saved[doc.id]));
  const latest = useRef({ dirty, drafts }); latest.current = { dirty, drafts };
  useEffect(() => registerVaultBackup(() => Object.values(latest.current.drafts)), []);
  useEffect(() => runtime.register("global-vaults", { saveCode: async () => true, flushLayout: async () => { await pending.current; }, hasUnsavedSettings: () => latest.current.dirty }), [runtime]);
  useEffect(() => registerPendingToolSave("global-vaults", async () => { await pending.current; return true; }), []);
  const refresh = async () => {
    const [docs, projects] = await Promise.all([listVaults(), desktop ? listProjects() : Promise.resolve([previewProject])]);
    setCatalog(docs); setProjects(projects);
    return docs;
  };
  useEffect(() => { if (visible) void refresh().catch((e) => setError(String(e))); }, [visible]);
  useEffect(() => { if (notes.visible) show(false); }, [notes.visible]);
  useEffect(() => {
    const imported = (event: Event) => {
      reads.invalidate(); setLoading(false); externalReads.current.clear();
      if ((event as CustomEvent).detail?.mode === "replace") { setDrafts({}); setSaved({}); setActive(""); setEditing({}); }
      void refresh().catch((e) => setError(String(e)));
    };
    window.addEventListener("octode-app-data-imported", imported);
    return () => window.removeEventListener("octode-app-data-imported", imported);
  }, []);
  useEffect(() => {
    let alive = true;
    setUsage([]);
    if (visible && active) void vaultUsage(active).then((items) => { if (alive) setUsage(items); }).catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [visible, active, catalog]);
  useEffect(() => {
    let alive = true;
    const updated = (event: Event) => {
      const id = (event as CustomEvent<{ projectId: string }>).detail.projectId;
      const request = (externalReads.current.get(id) ?? 0) + 1;
      externalReads.current.set(id, request);
      const previous = savedRef.current[id];
      void refresh().then(async (docs) => {
        if (!alive || externalReads.current.get(id) !== request || !latest.current.drafts[id] || !docs.some((doc) => doc.id === id && doc.revision)) return;
        const incoming = await loadVault(id);
        if (!alive || externalReads.current.get(id) !== request) return;
        setSaved((old) => ({ ...old, [id]: incoming }));
        setDrafts((old) => ({ ...old, [id]: old[id] ? reconcileVaultDraft(old[id], previous, incoming) : incoming }));
      }).catch((e) => { if (alive) setError(String(e)); });
    };
    window.addEventListener("octode-credentials-changed", updated);
    return () => { alive = false; window.removeEventListener("octode-credentials-changed", updated); };
  }, []);
  const setVisible = useCallback((value: boolean) => { if (value) notes.setVisible(false); show(value); }, [notes.setVisible]);
  const select = async (meta: VaultDocument) => {
    if (saving) return;

    setActive(meta.id); setError(""); const isCurrent = reads.begin();
    if (drafts[meta.id]) { setLoading(false); return; }
    setLoading(true);
    try {
      const doc = meta.revision ? await loadVault(meta.id) : meta;
      if (!isCurrent()) return;
      setDrafts((old) => ({ ...old, [doc.id]: doc }));
      setSaved((old) => ({ ...old, [doc.id]: doc }));
    } catch (e) { if (isCurrent()) setError(String(e)); }
    finally { if (isCurrent()) setLoading(false); }
  };
  const update = (doc: VaultDocument) => setDrafts((old) => ({ ...old, [doc.id]: doc }));
  const editItems = (id: string, change: (items: VaultDocument["items"]) => VaultDocument["items"]) => setDrafts((old) => old[id] ? { ...old, [id]: { ...old[id], items: change(old[id].items) } } : old);
  const save = async () => {
    const doc = drafts[active]; if (!doc || saving || loading) return;
    setSaving(true); setError("");
    const job = saveVault(doc).then((result) => {
      setSaved((old) => ({ ...old, [doc.id]: result }));
      setDrafts((old) => ({ ...old, [doc.id]: old[doc.id] === doc ? result : { ...old[doc.id], revision: result.revision } }));
      setCatalog((old) => [...old.filter((item) => item.id !== doc.id), { ...result, items: [] }]);
      setEditing((old) => ({ ...old, [doc.id]: false }));
      if (result.projectId) credentialsChanged(result.projectId);
    }).catch((e) => setError(`Could not save vault: ${String(e)}. Your draft is kept.`)).finally(() => { pending.current = null; setSaving(false); });
    pending.current = job; await job;
  };
  useSaveShortcut(visible && !!editing[active] && !saving, save);
  const create = () => {
    if (saving) return;
    reads.invalidate(); setLoading(false); setError("");
    const doc: VaultDocument = { id: crypto.randomUUID(), name: "New vault", projectId: "", revision: "", items: [] };
    update(doc); setActive(doc.id); setEditing((old) => ({ ...old, [doc.id]: true }));
  };
  const discard = async () => {
    if (!(await confirmAction("Discard changes to this vault?", "Discard vault changes"))) return;
    let doc = saved[active];
    if (doc?.revision) {
      const isCurrent = reads.begin();
      setLoading(true);
      try { doc = await loadVault(doc.id); if (!isCurrent()) return; setSaved((old) => ({ ...old, [doc!.id]: doc! })); }
      catch (e) { if (!isCurrent()) return; setError(`Could not reload vault: ${String(e)}. Your draft is kept.`); return; }
      finally { if (isCurrent()) setLoading(false); }
    }
    if (doc) update(doc);
    else { setDrafts((old) => { const next = { ...old }; delete next[active]; return next; }); setActive(""); }
    setEditing((old) => ({ ...old, [active]: false }));
  };
  const remove = async () => {
    const doc = drafts[active]; if (!doc || projects.some((project) => project.id === doc.id) || saving) return;
    if (!(await confirmAction(`Delete “${doc.name}” and all its items? This cannot be undone.`, "Delete vault"))) return;
    setSaving(true); setError("");
    const job = Promise.resolve().then(async () => {
      if (doc.revision) await deleteVault(doc);
      setCatalog((old) => old.filter((item) => item.id !== doc.id));
      setDrafts((old) => { const next = { ...old }; delete next[doc.id]; return next; });
      setSaved((old) => { const next = { ...old }; delete next[doc.id]; return next; }); setActive("");
    }).catch((e) => setError(String(e))).finally(() => { pending.current = null; setSaving(false); });
    pending.current = job; await job;
  };
  const projectVaults = projects.map((project) => ({ id: project.id, name: project.name, color: project.color, projectId: project.id, items: [], revision: catalog.find((doc) => doc.id === project.id)?.revision ?? "" }));
  useEffect(() => {
    const reconcile = (event: Event) => {
      const { document, previous, deleted } = (event as CustomEvent<{ document?: VaultDocument; previous?: VaultDocument; deleted?: string }>).detail;
      if (deleted) {
        setCatalog((old) => old.filter((doc) => doc.id !== deleted));
        setSaved((old) => { const next = { ...old }; delete next[deleted]; return next; });
        setDrafts((old) => {
          const next = { ...old };
          if (next[deleted] && JSON.stringify(next[deleted]) !== JSON.stringify(previous)) next[deleted] = { ...next[deleted], revision: "" };
          else delete next[deleted];
          return next;
        });
      } else if (document) {
        setCatalog((old) => [...old.filter((doc) => doc.id !== document.id), { ...document, items: [] }]);
        setSaved((old) => ({ ...old, [document.id]: document }));
        setDrafts((old) => ({ ...old, [document.id]: !old[document.id] ? document : reconcileVaultDraft(old[document.id], previous, document) }));
      }
    };
    window.addEventListener("octode-mcp-vault-saved", reconcile);
    return () => window.removeEventListener("octode-mcp-vault-saved", reconcile);
  }, []);
  const customVaults = [...catalog, ...Object.values(drafts).filter((doc) => !catalog.some((item) => item.id === doc.id))].filter((doc) => !projects.some((project) => project.id === doc.id)).map((doc) => drafts[doc.id] ?? doc);
  return { visible, setVisible, usage, projectVaults, customVaults, select, active, doc: drafts[active], update, editItems, create, save, discard, remove, editing: !!editing[active], edit: () => setEditing((old) => ({ ...old, [active]: true })), dirty, isDirty: (id: string) => !!drafts[id] && JSON.stringify(drafts[id]) !== JSON.stringify(saved[id]), saving, loading, error };
}
const Context = createContext<ReturnType<typeof useModel> | null>(null);
export function VaultProvider({ runtime, children }: { runtime: WorkspaceRuntime; children: ReactNode }) {
  const model = useModel(runtime);
  return <shell.Provider visible={model.visible} setVisible={model.setVisible} dirty={model.dirty} saving={model.saving}><Context.Provider value={model}>{children}</Context.Provider></shell.Provider>;
}
export function useVaults() { const value = useContext(Context); if (!value) throw new Error("Missing VaultProvider"); return value; }
