// @vitest-environment jsdom
import { act, createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import SearchField from "./SearchField";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("clears and refocuses without submitting a parent form and forwards input/ref attributes", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), ref = createRef<HTMLInputElement>(); let submits = 0;
  function Harness() { const [value, setValue] = useState("filter"); return <form onSubmit={event => { event.preventDefault(); submits++; }}>
    <SearchField ref={ref} className="fixture-search" label="Filter items" clearLabel="Clear filter" value={value} onValueChange={setValue} placeholder="Find…"><span>3</span></SearchField>
  </form>; }
  try {
    await act(async () => root.render(<Harness />));
    expect(ref.current).toBe(host.querySelector("input"));
    expect(ref.current?.getAttribute("spellcheck")).toBe("false");
    expect(ref.current?.getAttribute("autocomplete")).toBe("off");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Clear filter"]')!.click());
    expect(ref.current?.value).toBe("");
    expect(document.activeElement).toBe(ref.current);
    expect(host.querySelector("button")).toBeNull();
    expect(submits).toBe(0);
  } finally { await act(async () => root.unmount()); host.remove(); }
});
