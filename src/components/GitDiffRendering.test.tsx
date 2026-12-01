// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("../lib/bridge", () => ({ desktop: true }));
vi.mock("./EditorPane", () => ({ default: (props: any) => <div data-patch-model={props.modelPath} data-readonly={props.readOnly}>{props.document.text.length} characters</div> }));
vi.mock("./CodeDiff", () => ({ default: (props: any) => <div data-large-hunk data-before-start={props.beforeStart} data-after-start={props.afterStart}>{props.before.length}/{props.after.length}</div> }));
vi.mock("../editor/runtime", () => ({ monaco: { editor: {
  colorize: async () => "", tokenize: (source: string) => source.split("\n").map(() => [{ offset: 0, type: "" }]),
} } }));
import GitRawDiff from "./GitRawDiff";
import GitDiffHunk from "./GitDiffHunk";
import DeferredGitDiffHunk from "./DeferredGitDiffHunk";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("keeps small patches inline and uses isolated virtualized editor models for large patches", async () => {
  const host = document.createElement("div"), root = createRoot(host);
  const source = Array.from({ length: 10_000 }, (_, i) => `+line ${i}`).join("\n");
  try {
    await act(async () => root.render(<GitRawDiff source={"--- file\n-removed\n+added"} />));
    expect(host.querySelectorAll(".git-diff > span")).toHaveLength(3);
    await act(async () => root.render(<><GitRawDiff source={source} /><GitRawDiff source={source} /></>));
    const editors = host.querySelectorAll("[data-patch-model]");
    expect(editors).toHaveLength(2);
    expect(editors[0].getAttribute("data-patch-model")).not.toBe(editors[1].getAttribute("data-patch-model"));
    expect(editors[0].getAttribute("data-readonly")).toBe("true");
    expect(host.querySelectorAll(".git-diff > span")).toHaveLength(0);
    expect(host.textContent).toContain(`${source.length} characters`);
  } finally { await act(async () => root.unmount()); }
});

it("uses the existing diff editor for large hunks with original file line numbers", async () => {
  const host = document.createElement("div"), root = createRoot(host);
  const source = "@@ -42,1000 +75,1000 @@\n" + Array.from({ length: 1000 }, (_, i) => ` line ${i}`).join("\n");
  try {
    await act(async () => root.render(<GitDiffHunk source={source} path="file.ts" />));
    expect(host.querySelectorAll("tbody tr")).toHaveLength(0);
    expect(host.querySelector("[data-large-hunk]")?.getAttribute("data-before-start")).toBe("42");
    expect(host.querySelector("[data-large-hunk]")?.getAttribute("data-after-start")).toBe("75");
  } finally { await act(async () => root.unmount()); }
});

it("releases offscreen hunk rendering and disconnects observers on close", async () => {
  let intersection!: IntersectionObserverCallback;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { intersection = callback; }
    observe() {} disconnect = disconnect;
  });
  const host = document.createElement("div"), root = createRoot(host);
  try {
    await act(async () => root.render(<DeferredGitDiffHunk source={"@@ -1 +1 @@\n-before\n+after"} path="file.txt" />));
    expect(host.querySelector("table")).toBeNull();
    await act(async () => intersection([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(host.querySelector("table")).not.toBeNull();
    await act(async () => intersection([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(host.querySelector("table")).toBeNull();
    await act(async () => root.unmount());
    expect(disconnect).toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
