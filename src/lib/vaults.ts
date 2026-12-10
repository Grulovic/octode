import { callNative } from "./nativeCommands";
import { desktop } from "./bridge";
export type VaultKind = "section" | "url" | "value" | "password" | "login" | "privateKey" | "agent" | "note";
export interface VaultItem { id: string; kind: VaultKind; label: string; value: string; username?: string; passphrase?: string; keyPath?: string; issue?: string }
export interface CredentialUse { itemId: string; tool: string; connectionId: string; name: string }
export interface VaultDocument { id: string; name: string; projectId: string; revision: string; items: VaultItem[] }
// Browser preview deliberately keeps vault contents only in memory.
const preview = new Map<string, VaultDocument>();
export async function listVaults(): Promise<VaultDocument[]> {
  return desktop ? callNative("list_vaults", {}) : [...preview.values()].map((doc) => ({ ...doc, items: [] }));
}
export async function projectCredentials(projectId: string): Promise<VaultItem[]> {
  if (desktop) return callNative("project_credentials", { projectId });
  return (preview.get(projectId)?.items ?? []).filter((i) => ["login", "privateKey", "agent"].includes(i.kind)).map((i) => ({ ...i, value: "", passphrase: "" }));
}
export async function vaultUsage(id: string): Promise<CredentialUse[]> {
  return desktop ? callNative("vault_usage", { id }) : [];
}
export async function readPrivateKeyFile(path: string): Promise<string> {
  if (!desktop) throw new Error("Private key import is available in the desktop app.");
  return callNative("read_private_key_file", { path });
}
export function credentialsChanged(projectId: string) {
  window.dispatchEvent(new CustomEvent("octode-credentials-changed", { detail: { projectId } }));
}
export async function loadVault(id: string): Promise<VaultDocument> {
  if (desktop) return callNative("load_vault", { id });
  const doc = preview.get(id);
  if (!doc) throw new Error("Vault no longer exists");
  return structuredClone(doc);
}
export async function saveVault(document: VaultDocument): Promise<VaultDocument> {
  if (desktop) return callNative("save_vault", { document, expected: document.revision });
  if ((preview.get(document.id)?.revision ?? "") !== document.revision) throw new Error("Vault changed elsewhere");
  const saved = structuredClone({ ...document, revision: crypto.randomUUID() });
  preview.set(saved.id, saved);
  return saved;
}
export async function deleteVault(document: VaultDocument): Promise<void> {
  if (desktop) await callNative("delete_vault", { id: document.id, expected: document.revision });
  else preview.delete(document.id);
}
export function moveVaultItem(items: VaultItem[], source: string, target: string, after: boolean): VaultItem[] {
  if (source === target) return items;
  const item = items.find((item) => item.id === source);
  if (!item || !items.some((item) => item.id === target)) return items;
  const next = items.filter((item) => item.id !== source);
  next.splice(next.findIndex((item) => item.id === target) + Number(after), 0, item);
  return next;
}
export function vaultUrl(value: string): string | null {
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : null; } catch { return null; }
}

let backupReader: (() => VaultDocument[]) | undefined;
export function registerVaultBackup(read: () => VaultDocument[]) {
  backupReader = read;
  return () => { if (backupReader === read) backupReader = undefined; };
}
export function vaultsForBackup(saved: VaultDocument[], includeCredentials: boolean): VaultDocument[] {
  const drafts = backupReader?.() ?? [];
  const docs = new Map(saved.map((doc) => [doc.id, doc]));
  for (const doc of drafts) docs.set(doc.id, doc);
  return [...docs.values()].map((doc) => ({ ...doc, items: doc.items.map((item) => ({ ...item, value: ["password", "login", "privateKey"].includes(item.kind) && !includeCredentials ? "" : item.value, passphrase: includeCredentials ? item.passphrase : "" })) }));
}

/** Three-way reconciliation preserves drafts, and keeps a stale revision on conflicting edits. */
export function reconcileVaultDraft(draft: VaultDocument, previous: VaultDocument | undefined, incoming: VaultDocument): VaultDocument {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!previous) return draft;
  if (same(draft, previous)) return incoming;
  const before = new Map(previous.items.map((i) => [i.id, i]));
  const local = new Map(draft.items.map((i) => [i.id, i]));
  const remote = new Map(incoming.items.map((i) => [i.id, i]));
  if ([...new Set([...before.keys(), ...local.keys(), ...remote.keys()])].some((id) => !same(local.get(id), before.get(id)) && !same(remote.get(id), before.get(id)) && !same(local.get(id), remote.get(id)))) return draft;
  if (draft.name !== previous.name && incoming.name !== previous.name && draft.name !== incoming.name) return draft;
  const items = draft.items.flatMap((item) => before.has(item.id) && same(item, before.get(item.id)) ? remote.has(item.id) ? [remote.get(item.id)!] : [] : [item]);
  for (const item of incoming.items) if (!before.has(item.id) && !local.has(item.id)) items.push(item);
  return { ...draft, name: draft.name === previous.name ? incoming.name : draft.name, revision: incoming.revision, items };
}
