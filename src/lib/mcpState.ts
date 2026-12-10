type Reader = () => unknown;
const readers = new Map<string, Reader>();
export function registerMcpState(key: string, read: Reader) {
  readers.set(key, read);
  return () => { if (readers.get(key) === read) readers.delete(key); };
}
export function readMcpState(projectId?: string) {
  return Object.fromEntries([...readers].filter(([key]) => !projectId || key.endsWith(`:${projectId}`)).map(([key, read]) => [key, read()]));
}
export interface McpTerminal {
  projectId: string;
  root: string;
  session: () => string | undefined;
  read: (maxLines: number) => string;
  input: (data: string) => Promise<void>;
}
const terminals = new Map<string, McpTerminal>();
export function registerMcpTerminal(id: string, terminal: McpTerminal) {
  terminals.set(id, terminal);
  return () => { if (terminals.get(id) === terminal) terminals.delete(id); };
}
export const mcpTerminals = () => [...terminals].map(([tabId, terminal]) => ({ tabId, projectId: terminal.projectId, root: terminal.root, sessionId: terminal.session() ?? null }));
export function mcpTerminal(id: string) {
  const terminal = terminals.get(id);
  if (!terminal) throw new Error("Terminal tab is not open. List terminals first.");
  return terminal;
}
const launchers = new Map<string, (root: string, command: string) => void>();
export function registerMcpTerminalLauncher(projectId: string, launch: (root: string, command: string) => void) {
  launchers.set(projectId, launch);
  return () => { if (launchers.get(projectId) === launch) launchers.delete(projectId); };
}
export function mcpLaunchTerminal(projectId: string, root: string, command: string) {
  const launch = launchers.get(projectId);
  if (!launch) throw new Error("Open this project in Octode first, then launch its terminal.");
  launch(root, command);
}

/** Keep usable credential references; redact plaintext from structured settings and Vault items. */
export function redactMcp(value: unknown, allowSecrets: boolean): unknown {
  if (allowSecrets) return value;
  if (Array.isArray(value)) return value.map((item) => redactMcp(item, false));
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const secret = source.secret === true || source.hasSecret === true || source.kind === "password" || source.kind === "login" || source.kind === "privateKey"
    || (typeof source.name === "string" && /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i.test(source.name));
  return Object.fromEntries(Object.entries(source).map(([key, child]) => [key,
    (secret && key === "value") || (/^(password|passphrase|token|apiKey|accessToken|refreshToken)$/i.test(key) && typeof child === "string")
      ? "" : redactMcp(child, false),
  ]));
}
