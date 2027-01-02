// @vitest-environment jsdom
import { chooseMore } from "../test/moreMenu";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NotesProvider } from "./NotesWorkspace";
import { VaultProvider, useVaults } from "./VaultProvider";
import VaultWorkspace from "./VaultWorkspace";
import { createWorkspaceRuntime } from "../lib/workspaceRegistry";
import * as clipboard from "../lib/clipboard";
import * as storage from "../lib/vaults";
import { vaultsForBackup, type VaultDocument } from "../lib/vaults";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
const setup = async () => {
  const runtime = createWorkspaceRuntime();
  let model!: ReturnType<typeof useVaults>;
  function Harness() { model = useVaults(); return model.visible ? <VaultWorkspace/> : null; }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(<NotesProvider runtime={runtime}><VaultProvider runtime={runtime}><Harness/></VaultProvider></NotesProvider>));
  const close = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => model.setVisible(true));
  return { get model() { return model; }, host, runtime, close };
};
it("keeps vault drafts across navigation and only explicitly saves the selected vault", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  const save = vi.spyOn(storage, "saveVault").mockImplementation(async (doc) => ({ ...doc, revision: "saved" }));
  const app = await setup();
  try {
    await act(async () => app.model.create());
    await act(async () => app.model.update({ ...app.model.doc!, name: "Production", items: [{ id: "password", kind: "password", label: "Login", value: "keep-private" }] }));
    const first = app.model.doc!;
    await act(async () => app.model.setVisible(false));
    expect(app.runtime.hasUnsavedSettings()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await act(async () => { app.model.setVisible(true); app.model.create(); });
    const second = app.model.doc!;
    await act(async () => app.model.select(first));
    expect(app.model.doc?.items[0].value).toBe("keep-private");
    await act(async () => app.model.save());
    expect(save).toHaveBeenCalledTimes(1);
    expect(app.model.isDirty(first.id)).toBe(false);
    expect(app.model.isDirty(second.id)).toBe(true);
    expect(app.runtime.hasUnsavedSettings()).toBe(true);
    expect(app.host.textContent).not.toContain("keep-private");
    const reveal = app.host.querySelector<HTMLButtonElement>('[aria-label="Show password"]')!;
    await act(async () => reveal.click());
    expect(app.host.textContent).toContain("keep-private");
    await act(async () => app.model.setVisible(false));
    await act(async () => app.model.setVisible(true));
    expect(app.host.textContent).not.toContain("keep-private");
    expect(vaultsForBackup([], true).find((doc) => doc.id === first.id)?.items[0].value).toBe("keep-private");
    expect(vaultsForBackup([], false).find((doc) => doc.id === first.id)?.items[0].value).toBe("");
  } finally { await app.close(); }
});
it("retains failed saves and discards only after confirmation", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  vi.spyOn(storage, "saveVault").mockRejectedValue(new Error("Disk full"));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const app = await setup();
  try {
    await act(async () => app.model.create());
    await act(async () => app.model.save());
    expect(app.host.querySelector('[role="alert"]')?.textContent).toContain("Disk full");
    expect(app.model.editing).toBe(true);
    expect(app.runtime.hasUnsavedSettings()).toBe(true);
    await act(async () => app.model.discard());
    expect(app.model.doc).toBeDefined();
    confirm.mockReturnValue(true);
    await act(async () => app.model.discard());
    expect(app.model.doc).toBeUndefined();
    expect(app.runtime.hasUnsavedSettings()).toBe(false);
  } finally { await app.close(); }
});
it("ignores stale vault loads and preserves live drafts on merge import", async () => {
  const meta: VaultDocument = { id: "existing", projectId: "", name: "Existing", revision: "rev", items: [] };
  vi.spyOn(storage, "listVaults").mockResolvedValue([meta]);
  let resolve!: (doc: VaultDocument) => void;
  vi.spyOn(storage, "loadVault").mockImplementation(() => new Promise((done) => { resolve = done; }));
  const app = await setup();
  try {
    let pending!: Promise<void>;
    await act(async () => { pending = app.model.select(meta); });
    await act(async () => app.model.create());
    const draft = app.model.doc;
    await act(async () => { resolve(meta); await pending; });
    expect(app.model.doc).toBe(draft);
    await act(async () => window.dispatchEvent(new CustomEvent("octode-app-data-imported", { detail: { mode: "merge" } })));
    expect(app.model.doc).toBe(draft);
    await act(async () => window.dispatchEvent(new CustomEvent("octode-app-data-imported", { detail: { mode: "replace" } })));
    expect(app.model.doc).toBeUndefined();
  } finally { await app.close(); }
});
it("reorders items above and below targets and rejects unsafe URL schemes", () => {
  const items = ["a", "b", "c"].map((id) => ({ id, kind: "value" as const, label: id, value: "" }));
  expect(storage.moveVaultItem(items, "a", "c", true).map((item) => item.id)).toEqual(["b", "c", "a"]);
  expect(storage.moveVaultItem(items, "c", "a", false).map((item) => item.id)).toEqual(["c", "a", "b"]);
  expect(storage.moveVaultItem(items, "x", "a", false)).toBe(items);
  expect(storage.vaultUrl("javascript:alert(1)")).toBeNull();
  expect(storage.vaultUrl("file:///etc/passwd")).toBeNull();
  expect(storage.vaultUrl("https://example.com/login")).toBe("https://example.com/login");
});

it("copies encrypted credential fields and blocks removal with a list of usages", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  const uses = vi.spyOn(storage, "vaultUsage").mockResolvedValue([]);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const copy = vi.spyOn(clipboard, "copyTextToClipboard").mockResolvedValue();
  vi.spyOn(storage, "saveVault").mockImplementation(async (doc) => ({ ...doc, revision: "saved" }));
  const app = await setup();
  try {
    await act(async () => app.model.create());
    await act(async () => app.model.update({ ...app.model.doc!, items: [{ id: "key", kind: "privateKey", label: "SSH", username: "deploy", value: "private-key-fixture", passphrase: "key-pass" }] }));
    await act(async () => app.model.save());
    expect(app.host.textContent).not.toContain("private-key-fixture");
    await act(async () => app.host.querySelector<HTMLButtonElement>('[aria-label="Copy private key for SSH"]')!.click());
    expect(copy).toHaveBeenLastCalledWith("private-key-fixture");
    await act(async () => app.host.querySelector<HTMLButtonElement>('[aria-label="Copy passphrase for SSH"]')!.click());
    expect(copy).toHaveBeenLastCalledWith("key-pass");
    expect(vaultsForBackup([], false)[0].items[0]).toMatchObject({ value: "", passphrase: "" });
    uses.mockResolvedValue([{ itemId: "key", tool: "Servers", connectionId: "ssh", name: "Deploy host" }, { itemId: "key", tool: "Database (SSH tunnel)", connectionId: "db", name: "Production database" }]);
    await act(async () => app.model.edit());
    await act(async () => app.host.querySelector<HTMLButtonElement>('[aria-label="Remove item 1"]')!.click());
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Production database"));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Deploy host"));
    expect(app.model.doc!.items).toHaveLength(1);
    uses.mockResolvedValue([]);
    await act(async () => app.host.querySelector<HTMLButtonElement>('[aria-label="Remove item 1"]')!.click());
    expect(app.model.doc!.items).toHaveLength(0);
  } finally { await app.close(); }
});
it("merges new credentials into Vault drafts and retains stale revisions on conflicting edits", () => {
  const before: VaultDocument = { id: "project", projectId: "project", name: "Project", revision: "old", items: [{ id: "a", kind: "login", label: "A", username: "user", value: "old" }] };
  const draft = { ...before, items: [{ ...before.items[0], value: "local-edit" }] };
  const incoming = { ...before, revision: "new", items: [...before.items, { id: "b", kind: "agent" as const, label: "B", value: "", username: "agent" }] };
  const merged = storage.reconcileVaultDraft(draft, before, incoming);
  expect(merged.revision).toBe("new");
  expect(merged.items.map((i) => i.id)).toEqual(["a", "b"]);
  expect(merged.items[0].value).toBe("local-edit");
  expect(storage.reconcileVaultDraft(draft, before, { ...incoming, items: [{ ...before.items[0], value: "remote-edit" }] })).toBe(draft);
});

it("deletes a custom vault from its menu only after confirmation", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const app = await setup();
  try {
    await act(async () => app.model.create());
    await chooseMore("More vault actions", "Delete vault");
    expect(app.model.doc).toBeDefined();
    confirm.mockReturnValue(true);
    await chooseMore("More vault actions", "Delete vault");
    expect(app.model.doc).toBeUndefined();
  } finally { await app.close(); }
});
it("counts and searches vaults, and reveals a new vault hidden by the search", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  const app = await setup();
  const names = () => [...app.host.querySelectorAll(".vault-select")].map((item) => item.textContent);
  const search = (value: string) => act(async () => {
    const input = app.host.querySelector<HTMLInputElement>('[aria-label="Search vaults"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(async () => app.model.create());
    await act(async () => app.model.update({ ...app.model.doc!, name: "Production" }));
    await act(async () => app.model.create());
    await act(async () => app.model.update({ ...app.model.doc!, name: "Staging" }));
    expect(names()).toEqual(["Welcome to Octode", "Production", "Staging"]);
    expect(app.host.querySelector(".sidebar-header strong")?.textContent).toBe("Vaults 3");
    expect(app.host.querySelector<HTMLElement>(".vault-sidebar")!.style.width).toBe("300px");
    await search("PROD");
    expect(names()).toEqual(["Production"]);
    await search("missing");
    expect(names()).toEqual([]);
    expect(app.host.querySelector(".vault-sidebar")?.textContent).toContain("No matching vaults");
    await act(async () => app.host.querySelector<HTMLButtonElement>('[aria-label="Create custom vault"]')!.click());
    expect(names()).toHaveLength(4);
  } finally { await app.close(); }
});
it("clears the vault search from the empty screen's New vault button too", async () => {
  vi.spyOn(storage, "listVaults").mockResolvedValue([]);
  const app = await setup();
  try {
    const input = app.host.querySelector<HTMLInputElement>('[aria-label="Search vaults"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "missing"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => app.host.querySelector<HTMLButtonElement>(".empty-state-actions button")!.click());
    expect(input.value).toBe("");
  } finally { await app.close(); }
});
