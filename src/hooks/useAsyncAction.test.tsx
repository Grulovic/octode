// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useAsyncAction } from "./useAsyncAction";
import { useLatestRequest } from "./useLatestRequest";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("excludes same-tick duplicate actions, releases locks after settlement failures and ignores unmounted results", async () => {
  let actions!: ReturnType<typeof useAsyncAction>, reads!: ReturnType<typeof useLatestRequest>;
  const busy = vi.fn(), error = vi.fn(); let finish!: () => void;
  function Harness() { actions = useAsyncAction({ onBusy: busy }); reads = useLatestRequest(); return null; }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Harness />));
  const job = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  let pending!: Promise<void>;
  await act(async () => { pending = actions.run(job, { settled: async () => { throw new Error("refresh failed"); }, error }); await actions.run(job); });
  expect(job).toHaveBeenCalledOnce();
  await act(async () => { finish(); await pending; });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: "refresh failed" }));
  expect(busy.mock.calls).toEqual([[true], [false]]);
  const first = reads.begin(), second = reads.begin();
  expect(first()).toBe(false); expect(second()).toBe(true);
  reads.invalidate(); expect(second()).toBe(false);
  const late = reads.begin();
  await act(async () => { pending = actions.run(job, { error }); });
  await act(async () => root.unmount());
  expect(late()).toBe(false);
  busy.mockClear();
  finish(); await pending;
  expect(busy).not.toHaveBeenCalled();
});
