// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GitCommitFiles from "./GitCommitFiles";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const select = vi.fn();
beforeEach(async () => {
  select.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<GitCommitFiles paths={["README.md", "src/app.ts", "src/lib/helper.ts", "tests/app.test.ts"]} selected={1} disabled={false} onSelect={select} />));
});
afterEach(async () => { await act(async () => root.unmount()); });
it("groups changed files into expandable folders without losing their original diff index", async () => {
  const src = document.querySelector<HTMLButtonElement>('.git-commit-folder-row[title="src"]')!;
  expect(document.querySelector('.git-commit-file-row[title="src/app.ts"]')?.getAttribute("aria-selected")).toBe("true");
  await act(async () => src.click());
  expect(document.querySelector('[title="src/app.ts"]')).toBeNull();
  expect(document.querySelector('[title="README.md"]')).not.toBeNull();
  expect(select).not.toHaveBeenCalled();
  await act(async () => src.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[title="src/lib/helper.ts"]')!.click());
  expect(select).toHaveBeenCalledExactlyOnceWith(2);
});
it("supports keyboard expansion and movement through visible files", async () => {
  const src = document.querySelector<HTMLButtonElement>('.git-commit-folder-row[title="src"]')!;
  src.focus();
  await act(async () => src.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  expect(src.getAttribute("aria-expanded")).toBe("false");
  await act(async () => src.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  expect(src.getAttribute("aria-expanded")).toBe("true");
  await act(async () => src.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  expect(document.activeElement).not.toBe(src);
  expect(select).not.toHaveBeenCalled();
});
