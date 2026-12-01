import { useEffect, useRef, useState } from "react";
import { desktop, invoke } from "../lib/bridge";
import { runMcpOperation, type McpRequest } from "../lib/mcpOperations";
import type { WorkspaceRuntime } from "../lib/workspaceRegistry";
import type { Project } from "../types";

export default function McpBridge({ runtime, onOpenProject }: { runtime: WorkspaceRuntime; onOpenProject: (project: Project) => void }) {
  const latest = useRef({ runtime, onOpenProject }); latest.current = { runtime, onOpenProject };
  const [activity, setActivity] = useState("");
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    let dispose: (() => void) | undefined;
    let queue = Promise.resolve();
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const unlisten = await listen<{ id: string }>("octode-mcp-request", (event) => {
        queue = queue.then(async () => {
          if (stopped) return;
          const id = event.payload.id;
          try {
            const request = await invoke<McpRequest>("mcp_claim_request", { id });
            if (stopped) throw new Error("Octode workspace closed before execution");
            setActivity(request.action);
            const result = await runMcpOperation(request, latest.current.runtime, latest.current.onOpenProject);
            await invoke("mcp_complete_request", { id, result, error: null });
          } catch (reason) {
            await invoke("mcp_complete_request", { id, result: null, error: String(reason) }).catch(() => {});
          } finally { if (!stopped) setActivity(""); }
        }).catch(() => {});
      });
      if (stopped) unlisten(); else dispose = unlisten;
    }).catch(() => {});
    return () => { stopped = true; dispose?.(); };
  }, []);
  return activity ? <div className="mcp-activity" role="status">Codex · {activity.replaceAll("_", " ")}</div> : null;
}
