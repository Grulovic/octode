import type { DatabaseDocument, ServerDocument } from "../toolTypes";
import { searchDocument } from "./searchDocuments";
import type { CredentialUse } from "./vaults";
/** Include parked tool drafts, without ever saving them. Saved references remain authoritative too. */
export function liveCredentialUses(projectId: string): CredentialUse[] {
  const servers = (searchDocument(projectId, "servers") as ServerDocument | undefined)?.connections ?? [];
  const database = (searchDocument(projectId, "database") as DatabaseDocument | undefined)?.connections ?? [];
  const uses: CredentialUse[] = [];
  for (const [tool, connections] of [["Servers", servers], ["Database", database]] as const) {
    for (const c of connections) if (c.vaultItemId) uses.push({ itemId: c.vaultItemId, tool, connectionId: c.id, name: c.name });
  }
  for (const c of database) {
    const server = servers.find((s) => s.id === c.sshId);
    if (server?.vaultItemId) uses.push({ itemId: server.vaultItemId, tool: "Database (SSH tunnel)", connectionId: c.id, name: c.name });
  }
  return uses;
}
