// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import MarkdownPreview from "./MarkdownPreview";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("renders Markdown blocks and inline formatting while keeping HTML and unsafe links inert", async () => {
  const host = document.createElement("div"); const root = createRoot(host);
  try {
    await act(async () => root.render(<MarkdownPreview text={'# Heading\n\n**Bold** &amp; `x < y`\n\n- [x] Done\n- Item\n\n> Quote\n\n```sql\nselect * from notes;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n[Web](https://example.com) [Bad](javascript:alert%281%29)\n\n<script>alert(1)</script>\n\n![bad](javascript:alert%281%29)'} />));
    expect(host.querySelector("h1")?.textContent).toBe("Heading");
    expect(host.querySelector("h1")?.getAttribute("data-source-line")).toBe("1");
    expect(host.querySelector("p")?.getAttribute("data-source-line")).toBe("3");
    expect(host.querySelector("strong")?.textContent).toBe("Bold");
    expect(host.querySelector("code")?.textContent).toBe("x < y");
    expect(host.querySelector("p")?.textContent).toContain("Bold &");
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(host.querySelector("blockquote")?.textContent).toContain("Quote");
    expect(host.querySelector("pre code")?.textContent).toBe("select * from notes;");
    expect(host.querySelectorAll("td")).toHaveLength(2);
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a")?.href).toBe("https://example.com/");
    expect(host.querySelector("script")).toBeNull(); expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("<script>alert(1)</script>");
  } finally { await act(async () => root.unmount()); }
});

it("copies a preview selection with black text and a transparent background", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const selection = window.getSelection()!;
  try {
    await act(async () => root.render(<MarkdownPreview text="**Bold** and `code`" />));
    const paragraph = host.querySelector("p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    selection.removeAllRanges(); selection.addRange(range);
    const setData = vi.fn();
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData } });
    paragraph.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(setData).toHaveBeenCalledWith("text/plain", "Bold and code");
    const html = setData.mock.calls.find(([type]) => type === "text/html")![1];
    const copied = new DOMParser().parseFromString(html, "text/html");
    expect(copied.querySelector("strong")?.textContent).toBe("Bold");
    copied.body.querySelectorAll<HTMLElement>("*").forEach((element) => {
      expect(element.style.color).toBe("rgb(0, 0, 0)");
      expect(element.style.background).toBe("transparent");
    });
    expect(paragraph.querySelector("strong")?.getAttribute("style")).toBeNull();
  } finally {
    selection.removeAllRanges();
    await act(async () => root.unmount()); host.remove();
  }
});
