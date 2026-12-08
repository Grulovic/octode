import { callNative } from "./nativeCommands";
import { desktop } from "./bridge";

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
export const mcpStatus = () => callNative("mcp_status", {});
export const connectCodex = () => callNative("mcp_connect_codex", {});
export const disconnectCodex = () => callNative("mcp_disconnect_codex", {});
export const testCodex = () => callNative("mcp_test_codex", {});
export const setMcpAccess = (allowActions: boolean, allowSecrets: boolean) => callNative("mcp_set_access", { allowActions, allowSecrets });
