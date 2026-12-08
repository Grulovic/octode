// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useEventCallback } from "./useEventCallback";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("keeps memoized children stable while event callbacks observe the latest committed values", async () => {
  let renders = 0, result = "";
  const Child = memo(function Child({ onClick }: { onClick: () => void }) { renders++; return <button onClick={onClick}>Run</button>; });
  function Harness({ value }: { value: string }) { const onClick = useEventCallback(() => { result = value; }); return <Child onClick={onClick} />; }
  const host = document.createElement("div"), root = createRoot(host);
  try {
    await act(async () => root.render(<Harness value="first" />));
    await act(async () => root.render(<Harness value="latest" />));
    expect(renders).toBe(1);
    await act(async () => host.querySelector("button")!.click());
    expect(result).toBe("latest");
  } finally { await act(async () => root.unmount()); }
});
