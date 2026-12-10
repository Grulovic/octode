import { credentialsChanged, loadVault, saveVault } from "./vaults";
import type { VaultDocument, VaultItem } from "./vaults";
import { desktop, invoke } from "./bridge";
import type { Project } from "../types";
import type { SavedTool, ToolDocument } from "../toolTypes";

const preview = new Map<string, ToolDocument>();
export async function loadTool<T extends ToolDocument>(
  project: Pick<Project, "id">,
  tool: SavedTool,
  fallback: () => T,
): Promise<T> {
  const value = desktop
    ? await invoke<T | null>("load_tool_document", {
        projectId: project.id,
        tool,
      })
    : preview.get(`${project.id}:${tool}`);
  return value ? structuredClone(value as T) : fallback();
}
export async function saveTool<T extends ToolDocument>(
  project: Pick<Project, "id">,
  tool: SavedTool,
  document: T,
): Promise<T> {
  if (desktop) {
    const result = await invoke<T>("save_tool_document", {
      projectId: project.id,
      tool,
      document,
    });
    if (tool === "servers" || tool === "database") credentialsChanged(project.id);
    return result;
  }
  document = structuredClone(document);
  if (tool === "servers" || tool === "database") {
    let vault: VaultDocument;
    try { vault = await loadVault(project.id); } catch { vault = { id: project.id, projectId: project.id, name: "Project vault", revision: "", items: [] }; }
    const connections = (document as import("../toolTypes").ServerDocument | import("../toolTypes").DatabaseDocument).connections;
    for (const connection of connections) {
      if ("engine" in connection && connection.engine === "sqlite") continue;
      if (!connection.vaultItemId) {
        const kind = "auth" in connection ? connection.auth === "key" ? "privateKey" : connection.auth === "agent" ? "agent" : "login" : "login";
        const item: VaultItem = connection.credentialDraft ?? { id: crypto.randomUUID(), kind, label: connection.name, username: connection.username, value: kind === "login" ? connection.password.value : "" };
        vault.items.push(item); connection.vaultItemId = item.id;
      }
      connection.username = ""; connection.password = { id: "", value: "", secret: true };
      if ("auth" in connection) { connection.keyPath = ""; connection.passphrase = { id: "", value: "", secret: true }; }
      delete connection.credentialDraft;
    }
    await saveVault(vault); credentialsChanged(project.id);
  }
  preview.set(`${project.id}:${tool}`, structuredClone(document));
  return structuredClone(document);
}
export const nativeTool = <T>(
  command: string,
  args: Record<string, unknown>,
): Promise<T> =>
  desktop
    ? invoke(command, args)
    : Promise.reject(
        new Error(
          "Run the desktop app to connect to local or remote services.",
        ),
      );
