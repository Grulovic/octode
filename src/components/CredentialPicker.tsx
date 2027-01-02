import { useEffect, useRef, useState } from "react";
import { X } from "./DesignIcons";
import CustomSelect from "./CustomSelect";
import Modal from "./Modal";
import CredentialEditor from "./CredentialEditor";
import { projectCredentials, type VaultItem } from "../lib/vaults";
import "./credentials.css";

type Selection = { vaultItemId?: string; credentialDraft?: VaultItem };
export default function CredentialPicker({ projectId, kind, name, value, onChange, disabled = false }: { projectId: string; kind: "login" | "privateKey" | "agent"; name: string; value: Selection & { username?: string }; onChange: (selection: Selection) => void; disabled?: boolean }) {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<VaultItem | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  const generation = useRef(0);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      const request = ++generation.current; setLoading(true);
      void projectCredentials(projectId).then((items) => { if (alive && request === generation.current) { setItems(items); setError(""); } }).catch((e) => { if (alive && request === generation.current) setError(String(e)); }).finally(() => { if (alive && request === generation.current) setLoading(false); });
    };
    const changed = (event: Event) => { const id = (event as CustomEvent<{ projectId?: string; document?: { id: string } }>).detail; if ((!id?.projectId && !id?.document) || id?.projectId === projectId || id?.document?.id === projectId) refresh(); };
    refresh();
    for (const event of ["octode-credentials-changed", "octode-mcp-vault-saved", "octode-app-data-imported"]) window.addEventListener(event, changed);
    return () => { alive = false; ++generation.current; for (const event of ["octode-credentials-changed", "octode-mcp-vault-saved", "octode-app-data-imported"]) window.removeEventListener(event, changed); };
  }, [projectId]);
  const selected = items.find((i) => i.id === value.vaultItemId);
  const pending = value.credentialDraft;
  const original = useRef<Selection>({});
  const finish = () => { setDraft(null); trigger.current?.focus(); };
  const close = () => { onChange(original.current); finish(); };
  const create = () => { original.current = { vaultItemId: value.vaultItemId, credentialDraft: value.credentialDraft }; trigger.current = document.activeElement as HTMLElement; setDraft(pending ? structuredClone(pending) : { id: crypto.randomUUID(), kind, label: name, username: value.username ?? "", value: "" }); };
  const label = value.vaultItemId ? selected?.label || "Credential unavailable" : pending ? `${pending.label} (new)` : loading ? "Loading credentials…" : "Choose credentials…";
  return <div className="credential-picker">
    <CustomSelect aria-label="Vault credential" value={value.vaultItemId || (pending ? "__draft" : "__new")} disabled={disabled || loading} renderLabel={() => label} renderOptionLabel={(_value, optionLabel) => optionLabel} separatorBeforeOption={(value) => value === (pending ? "__draft" : items.find((i) => i.kind === kind)?.id)} onChange={(e) => {
      if (e.target.value === "__new") create();
      else if (e.target.value === "__draft") create();
      else onChange({ vaultItemId: e.target.value, credentialDraft: undefined });
    }}>
      <option value="__new">Create new…</option>
      {pending && <option value="__draft">{pending.label} (new, unsaved)</option>}
      {items.filter((i) => i.kind === kind).map((i) => <option key={i.id} value={i.id}>{i.label}{i.username ? ` · ${i.username}` : ""}</option>)}
    </CustomSelect>
    <p className="service-hint">{selected ? `${selected.username || "No username"} · Managed in this project's Vault` : pending ? "New credential will be added to Vault when you Save these settings." : "Create a credential or reuse an item from this project's Vault."}</p>
    {selected?.issue && <p className="credential-warning">{selected.issue}</p>}
    {error && <p className="credential-warning" role="alert">Could not load credentials: {error}</p>}
    {draft && <Modal className="code-modal-backdrop"><form className="code-review-modal credential-modal" role="dialog" aria-modal="true" aria-label="Create Vault credential" onSubmit={(e) => { e.preventDefault(); if (!draft.label.trim()) return; onChange({ vaultItemId: "", credentialDraft: draft }); finish(); }} onKeyDown={(e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key === "Tab") {
        const fields = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')];
        const first = fields[0], last = fields.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }}>
      <header><strong>Create {kind === "privateKey" ? "SSH private key" : kind === "agent" ? "SSH agent identity" : "login"}</strong><button className="icon-button" type="button" aria-label="Close credential dialog" title="Close credential dialog" onClick={close}><X size={17}/></button></header>
      <CredentialEditor item={draft} autoFocus onChange={(patch) => { if (!draftRef.current) return; const next = { ...draftRef.current, ...patch }; draftRef.current = next; setDraft(next); onChange({ vaultItemId: "", credentialDraft: next }); }}/>
      <footer><button type="button" className="secondary-button" onClick={close}>Cancel</button><button type="submit" data-save-shortcut className="primary-button" disabled={!draft.label.trim() || (kind === "privateKey" && !draft.value.trim())}>Use credential</button></footer>
    </form></Modal>}
  </div>;
}
