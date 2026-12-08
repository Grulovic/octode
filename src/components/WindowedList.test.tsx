// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import WindowedList from "./WindowedList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("bounds large-list DOM, navigates to the last row and resets filters without losing small-list rows", async () => {
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  const scrollHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(300000);
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const scrollTo = vi.fn(function (this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? 0;
    queueMicrotask(() => this.dispatchEvent(new Event("scroll")));
  });
  const oldScroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: scrollTo });
  const items = Array.from({ length: 10000 }, (_, id) => ({ id: String(id) }));
  const render = (values = items, key = "") => <WindowedList items={values} itemKey={item => item.id}
    rowHeight={30} className="fixture-list" resetKey={key}>{item => <button key={item.id}>{item.id}</button>}</WindowedList>;
  try {
    await act(async () => root.render(render()));
    expect(host.querySelectorAll("button").length).toBeGreaterThan(0);
    expect(host.querySelectorAll("button").length).toBeLessThan(50);
    const first = host.querySelector("button")!;
    await act(async () => { first.focus(); first.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    expect(document.activeElement?.textContent).toBe("9999");
    await act(async () => root.render(render(items.slice(0, 3), "filter")));
    expect([...host.querySelectorAll("button")].map(button => button.textContent)).toEqual(["0", "1", "2"]);
    expect(host.querySelector(".fixture-list")?.scrollTop).toBe(0);
  } finally {
    await act(async () => root.unmount()); host.remove();
    height.mockRestore(); width.mockRestore(); scrollHeight.mockRestore();
    if (oldScroll) Object.defineProperty(Element.prototype, "scrollTo", oldScroll);
    else Reflect.deleteProperty(Element.prototype, "scrollTo");
    vi.unstubAllGlobals();
  }
});
