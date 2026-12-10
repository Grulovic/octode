// @vitest-environment jsdom
import { act, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StickyRichText from "./StickyRichText";
import type { StickyItem } from "../lib/stickies";
import { stickyDocument, stickyPlainText } from "../lib/stickyRichText";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root, host: HTMLDivElement, saved: StickyItem;
const fresh = (): StickyItem => ({ id: "task", text: "Existing <plain> text", depth: 0, tagId: "todo" });
function Harness({ initial = fresh() }: { initial?: StickyItem }) {
  const [item, setItem] = useState(initial);
  saved = item;
  return <StickyRichText item={item} onChange={patch => setItem(old => ({ ...old, ...patch }))} onNewItem={() => {}} onIndent={() => {}}/>;
}
const editor = () => (host.querySelector('[contenteditable]') as HTMLElement & { editor: Editor }).editor;
const button = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

it("keeps old text literal, formats directly and preserves Undo through parent updates", async () => {
  await act(async () => root.render(<Harness/>));
  expect(host.querySelector('[contenteditable]')?.textContent).toBe("Existing <plain> text");
  expect(saved.content).toBeUndefined();
  await act(async () => { editor().commands.selectAll(); button("Bold").click(); });
  expect(host.querySelector("strong")?.textContent).toBe("Existing <plain> text");
  expect(saved.text).toBe("Existing <plain> text");
  expect(saved.content).toBeDefined();
  await act(async () => button("Undo").click());
  expect(host.querySelector("strong")).toBeNull();
  await act(async () => button("Redo").click());
  expect(host.querySelector("strong")).not.toBeNull();
});

it("edits table cells, adds rows and columns, and restores the full document from saved JSON", async () => {
  await act(async () => root.render(<Harness initial={{ ...fresh(), text: "" }}/>));
  await act(async () => button("Insert table").click());
  expect(host.querySelectorAll("tr")).toHaveLength(3);
  expect(host.querySelectorAll("th")).toHaveLength(2);
  await act(async () => { editor().commands.insertContent("Name"); });
  expect(saved.text).toContain("Name");
  await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === "+ Row")!.click());
  expect(host.querySelectorAll("tr")).toHaveLength(4);
  await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === "+ Column")!.click());
  expect(host.querySelectorAll("tr:first-child th")).toHaveLength(3);
  const snapshot = JSON.parse(JSON.stringify(saved)) as StickyItem;
  await act(async () => root.render(<Harness key="reload" initial={snapshot}/>));
  expect(host.querySelectorAll("tr")).toHaveLength(4);
  expect(host.querySelector("table")?.textContent).toContain("Name");
  expect(saved).toEqual(snapshot);
});

it("rejects oversized edits and filters pasted HTML and unsafe links through the editor schema", async () => {
  await act(async () => root.render(<Harness/>));
  await act(async () => { editor().commands.setContent('<p>Safe<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a></p>'); });
  expect(host.querySelector("script,img")).toBeNull();
  expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
  const previous = saved.text;
  await act(async () => { editor().commands.insertContent("x".repeat(10001)); });
  expect(saved.text).toBe(previous);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("full");
});

it("uses an external plain-text update in preference to stale formatting", () => {
  const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Before", marks: [{ type: "bold" }] }] }] };
  expect(stickyPlainText(content)).toBe("Before");
  const document = stickyDocument({ text: "After", content });
  expect(stickyPlainText(document)).toBe("After");
  expect(JSON.stringify(document)).not.toContain('"bold"');
});

it("reopens native JSON with sorted keys under StrictMode without replacing the document or losing new edits", async () => {
  const content = { content: [{ content: [{ marks: [{ type: "bold" }], text: "Saved", type: "text" }], type: "paragraph" }], type: "doc" };
  await act(async () => root.render(<StrictMode><Harness initial={{ ...fresh(), text: "Saved", content }}/></StrictMode>));
  expect(host.querySelector("strong")?.textContent).toBe("Saved");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); editor().commands.insertContent("New "); });
  expect(saved.text).toContain("New ");
  await act(async () => button("Undo").click());
  expect(saved.text).toBe("Saved");
});

it("remembers long-item expansion without changing content or losing editor undo", async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 0, 220, 500)] as unknown as DOMRectList);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(500);
  await act(async () => root.render(<Harness/>));
  const toggle = () => host.querySelector<HTMLButtonElement>(".sticky-expand")!;
  const document = host.querySelector<HTMLElement>(".sticky-rich-document")!;
  expect(toggle().textContent).toContain("Show more");
  expect(document.getAttribute("contenteditable")).toBe("false");
  expect(saved).toEqual(fresh());
  await act(async () => toggle().click());
  const retained = editor();
  await act(async () => { retained.commands.insertContent("New "); });
  const edited = saved.text;
  await act(async () => toggle().click());
  expect(saved.text).toBe(edited);
  await act(async () => toggle().click());
  expect(editor()).toBe(retained);
  await act(async () => { editor().commands.undo(); });
  expect(saved.text).toBe(fresh().text);
  await act(async () => root.render(<Harness key="reopened"/>));
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  await act(async () => toggle().click());
  await act(async () => root.render(<Harness key="collapsed-again"/>));
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
});
