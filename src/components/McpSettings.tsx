import { useEffect, useRef, useState } from "react";
import { connectCodex, disconnectCodex, mcpDesktop, mcpStatus, setMcpAccess, testCodex, type McpStatus } from "../lib/mcp";

export default function McpSettings({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const mounted = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (mcpDesktop) {
      let cancelled = false;
      mcpStatus().then((value) => { if (!cancelled) setStatus(value); })
        .catch((reason) => { if (!cancelled) setError(String(reason)); });
      return () => { cancelled = true; mounted.current = false; };
    }
    return () => { mounted.current = false; };
  }, []);

  const run = async (operation: "connect" | "disconnect" | "test" | "refresh") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(operation); setError(""); setMessage("");
    onBusyChange(true);
    try {
      const next = await ({ connect: connectCodex, disconnect: disconnectCodex, test: testCodex, refresh: mcpStatus })[operation]();
      if (!mounted.current) return;
      setStatus(next);
      if (operation === "connect") setMessage("Registered with Codex. Start a new Codex session or reload your client to load Octode's tools.");
      if (operation === "test") setMessage("Connection test passed: Octode started the helper, discovered its tools, and verified the live workspace bridge.");
      if (operation === "disconnect") setMessage("Disconnected. Octode access was revoked for existing connections too.");
    } catch (reason) {
      if (mounted.current) setError(String(reason));
      // A failed CLI removal can still successfully revoke the running server.
      try { const next = await mcpStatus(); if (mounted.current) setStatus(next); } catch { /* Keep the original actionable error. */ }
    } finally {
      inFlight.current = false;
      if (mounted.current) { setPending(""); onBusyChange(false); }
    }
  };

  const connected = !!status?.enabled && !!status.registered;
  const access = async (allowActions: boolean, allowSecrets: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true; setPending("access"); setError(""); setMessage(""); onBusyChange(true);
    try { const next = await setMcpAccess(allowActions, allowSecrets); if (mounted.current) setStatus(next); }
    catch (reason) { if (mounted.current) setError(String(reason)); }
    finally { inFlight.current = false; if (mounted.current) { setPending(""); onBusyChange(false); } }
  };
  const label = !mcpDesktop ? "Desktop app required" : !status ? "Checking setup…"
    : status.otherRegistration ? "Another server uses this name"
    : !status.codexAvailable ? "Codex CLI not found"
    : connected ? "Configured" : status.enabled ? "Server enabled · setup needed" : "Not connected";

  return <section className="settings-mcp" aria-label="MCP integration">
    <h3 className="settings-section">MCP</h3>
    <div className="settings-mcp-heading"><strong>Codex</strong><span className={connected ? "settings-mcp-status is-connected" : "settings-mcp-status"}>{label}</span></div>
    <p className="settings-note">Connect once for all projects, Code and Git, Notes, Vault, API, Database, Servers, SFTP, and shared terminals in this Octode profile.</p>
    <p className="settings-note">Codex can inspect saved data and live workspace drafts. Project files, Notes, responses, and terminal output may contain sensitive contents. Settings and navigation never send requests, run SQL, or execute commands.</p>
    <div className="settings-mcp-access">
      <label><input type="checkbox" checked={!!status?.allowActions} disabled={!mcpDesktop || !status || !!pending} onChange={(event) => void access(event.target.checked, !!status?.allowSecrets)} />Allow actions: edits, requests, SQL, SSH, SFTP, and terminal input</label>
      <label><input type="checkbox" checked={!!status?.allowSecrets} disabled={!mcpDesktop || !status || !!pending} onChange={(event) => void access(!!status?.allowActions, event.target.checked)} />Allow secret disclosure: Vault passwords and marked secret fields</label>
    </div>
    <p className="settings-note">Stored credentials can be used internally without revealing their values. Saves preserve draft and conflict checks; destructive actions require review in Octode.</p>
    <p className="settings-note">Keep Octode running. Connect and Disconnect take effect immediately; Save settings is not required.</p>
    {!mcpDesktop && <p className="settings-note">Open the Octode desktop app to connect Codex. The browser preview cannot register MCP servers.</p>}
    {status && !status.codexAvailable && <p className="settings-note">Install Codex CLI, then refresh. Octode checks your PATH and common installation folders.</p>}
    {status?.otherRegistration && <p className="settings-note">Codex already has a different “{status.serverName}” server. Remove or rename it in Codex, then refresh. Octode will preserve that configuration.</p>}
    {status && status.activeClients > 0 && <p className="settings-note">{status.activeClients} active connection{status.activeClients === 1 ? "" : "s"}</p>}
    <div className="settings-data-actions settings-mcp-actions">
      <button type="button" className="primary-button" disabled={!mcpDesktop || !status?.codexAvailable || status.otherRegistration || !!status.error || !!pending || connected} onClick={() => void run("connect")}>{pending === "connect" ? "Connecting…" : connected ? "Connected to Codex" : "Connect to Codex"}</button>
      <button className="secondary-button" type="button" disabled={!connected || !!pending} onClick={() => void run("test")}>{pending === "test" ? "Testing…" : "Test connection"}</button>
      {(status?.enabled || status?.registered) && <button className="secondary-button" type="button" disabled={!!pending} onClick={() => void run("disconnect")}>{pending === "disconnect" ? "Disconnecting…" : "Disconnect"}</button>}
      <button className="secondary-button" type="button" disabled={!mcpDesktop || !!pending} onClick={() => void run("refresh")}>{pending === "refresh" ? "Refreshing…" : "Refresh"}</button>
    </div>
    {message && <p className="settings-note" role="status">{message}</p>}
    {(error || status?.error) && <p className="settings-mcp-error" role="alert">{error || status?.error}</p>}
  </section>;
}
