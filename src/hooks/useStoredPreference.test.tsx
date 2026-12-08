// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useStoredPreference } from "./useStoredPreference";
import { waitForPendingToolSaves } from "../lib/toolSaves";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const valid = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
it("writes outside replayed React updaters, handles storage failure and isolates scope changes", async () => {
  localStorage.clear(); let state!: ReturnType<typeof useStoredPreference<number>>;
  function Harness({ scope }: { scope: string }) { state = useStoredPreference(scope, 1, valid); return null; }
  const root = createRoot(document.createElement("div"));
  const write = vi.spyOn(Storage.prototype, "setItem");
  try {
    await act(async () => root.render(<StrictMode><Harness scope="first" /></StrictMode>));
    await act(async () => state[1](value => value + 1));
    expect(write).toHaveBeenCalledTimes(1); expect(state[0]).toBe(2);
    const oldSetter = state[1];
    await act(async () => root.render(<StrictMode><Harness scope="second" /></StrictMode>));
    expect(state[0]).toBe(1);
    await act(async () => oldSetter(99));
    expect(state[0]).toBe(1); expect(localStorage.getItem("second")).toBeNull();
    write.mockImplementation(() => { throw new Error("quota"); });
    await act(async () => state[1](7));
    expect(state[0]).toBe(7);
  } finally { await act(async () => root.unmount()); write.mockRestore(); localStorage.clear(); }
});
it("debounces panel writes, flushes the correct key on scope change/unmount and rejects malformed values", async () => {
  vi.useFakeTimers(); localStorage.clear(); localStorage.setItem("a", '"bad"');
  let state!: ReturnType<typeof useStoredPreference<number>>;
  function Harness({ scope }: { scope: string }) { state = useStoredPreference(scope, 300, valid, 120); return null; }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Harness scope="a" />)); expect(state[0]).toBe(300);
    await act(async () => { state[1](350); state[1](400); });
    expect(localStorage.getItem("a")).toBe('"bad"');
    await act(async () => root.render(<Harness scope="b" />));
    expect(localStorage.getItem("a")).toBe("400"); expect(state[0]).toBe(300);
    await act(async () => state[1](450));
    await waitForPendingToolSaves();
    expect(localStorage.getItem("b")).toBe("450");
    await act(async () => state[1](500));
    await act(async () => root.unmount());
    expect(localStorage.getItem("b")).toBe("500");
  } finally { vi.useRealTimers(); localStorage.clear(); }
});
