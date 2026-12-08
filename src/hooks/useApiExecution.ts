import { callTool } from "../lib/nativeCommands";
import { useEffect, useRef, useState } from "react";
import { requestWithEnvironment } from "../lib/apiAuthorization";
import { boundedHistory } from "../lib/apiCollections";
import type { ApiEnvironment, ApiRequest, ApiResponse } from "../toolTypes";
import { useAsyncAction } from "./useAsyncAction";
import { useLatestRequest } from "./useLatestRequest";
import { useEventCallback } from "./useEventCallback";
interface HistoryEntry { id: string; requestId: string; name: string; method: string; url: string; time: string; response: ApiResponse }
export function useApiExecution(projectId: string, current: ApiRequest | undefined, environment: ApiEnvironment | undefined) {
  const [responses, setResponses] = useState<Record<string, ApiResponse>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [requestError, setRequestError] = useState("");
  const operation = useRef<string | null>(null);
  const requests = useLatestRequest();
  const actions = useAsyncAction({ onBusy: setRunning });
  useEffect(() => {
    setResponses({}); setHistory([]); setRequestError("");
    return () => {
      requests.invalidate();
      if (operation.current) void callTool("cancel_operation", { operationId: operation.current }).catch(() => {});
    };
  }, [projectId, requests.invalidate]);
  const send = useEventCallback(async () => {
    if (!current) return;
    let acceptsError = () => true;
    await actions.run(async () => {
      const operationId = crypto.randomUUID(), isCurrent = requests.begin();
      acceptsError = isCurrent;
      operation.current = operationId;
      try {
        const value = await callTool("api_send", { projectId, operationId,
          request: requestWithEnvironment(current, environment), environment: environment?.variables ?? [] });
        if (!isCurrent()) return;
        setHistory(previous => boundedHistory([{ id: crypto.randomUUID(), requestId: current.id, name: current.name,
          method: current.method, url: current.url, time: new Date().toLocaleTimeString(), response: value }, ...previous]));
        setResponses(previous => Object.fromEntries([...Object.entries(previous).filter(([key]) => key !== current.id).slice(-3), [current.id, value]]));
      } finally { if (operation.current === operationId) operation.current = null; }
    }, { start: () => setRequestError(""), error: error => { if (acceptsError()) setRequestError(String(error)); } });
  });
  const cancel = useEventCallback(async () => {
    if (operation.current) await callTool("cancel_operation", { operationId: operation.current });
  });
  return { responses, setResponses, history, setHistory, running, requestError, setRequestError, send, cancel };
}
