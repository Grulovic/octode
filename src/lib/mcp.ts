import { desktop, invoke } from "./bridge";

export interface McpStatus {
  enabled: boolean;
  codexAvailable: boolean;
  registered: boolean;
  otherRegistration: boolean;
  activeClients: number;
  serverName: string;
  error: string | null;
  allowActions: boolean;
  allowSecrets: boolean;
}

export const mcpDesktop = desktop;
export const mcpStatus = () => invoke<McpStatus>("mcp_status");
export const connectCodex = () => invoke<McpStatus>("mcp_connect_codex");
export const disconnectCodex = () => invoke<McpStatus>("mcp_disconnect_codex");
export const testCodex = () => invoke<McpStatus>("mcp_test_codex");
export const setMcpAccess = (allowActions: boolean, allowSecrets: boolean) => invoke<McpStatus>("mcp_set_access", { allowActions, allowSecrets });
