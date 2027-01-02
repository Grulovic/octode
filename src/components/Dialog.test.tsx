// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Dialog from "./Dialog";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
const onClose = vi.fn();
beforeEach(() => {
  onClose.mockClear();
  document.body.innerHTML = '<button id="opener">Open</button><div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => { await act(async () => root.unmount()); });
const render = (node: React.ReactNode) => act(async () => root.render(node));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const key = (target: Element, name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  return act(async () => { target.dispatchEvent(event); });
};

it("frames every dialog as title row, body, then footer", async () => {
  await render(<Dialog title="New file" detail="src/lib" onClose={onClose} footer={<button>Create</button>}><p>Body</p></Dialog>);
  expect(dialog().getAttribute("aria-label")).toBe("New file");
  expect([...dialog().children].map((item) => item.className)).toEqual(["dialog-header", "dialog-body", "dialog-footer"]);
  expect(dialog().querySelector("h2")?.textContent).toBe("New file");
  expect(dialog().querySelector(".dialog-detail")?.textContent).toBe("src/lib");
  await act(async () => dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(onClose).toHaveBeenCalledOnce();
});

it("closes with Escape unless it is busy, composing, or the key was already used inside", async () => {
  await render(<Dialog title="Edit" onClose={onClose}><input onKeyDown={(event) => { if (event.altKey) event.preventDefault(); }} /></Dialog>);
  const input = dialog().querySelector("input")!;
  await key(input, "Escape", { altKey: true });
  await key(input, "Escape", { isComposing: true });
  expect(onClose).not.toHaveBeenCalled();
  await key(input, "Escape");
  expect(onClose).toHaveBeenCalledOnce();
  await render(<Dialog title="Edit" busy onClose={onClose}><input /></Dialog>);
  await key(dialog().querySelector("input")!, "Escape");
  expect(onClose).toHaveBeenCalledOnce();
  expect(dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.disabled).toBe(true);
});

it("takes focus, keeps Tab inside, and returns focus when it closes", async () => {
  const opener = document.getElementById("opener")!;
  opener.focus();
  await render(<Dialog title="Edit" onClose={onClose} footer={<button id="last">Save</button>}><p>Text only</p></Dialog>);
  expect(dialog().contains(document.activeElement)).toBe(true);
  const close = dialog().querySelector<HTMLElement>('[aria-label="Close"]')!, last = document.getElementById("last")!;
  last.focus();
  await key(last, "Tab");
  expect(document.activeElement).toBe(close);
  await key(close, "Tab", { shiftKey: true });
  expect(document.activeElement).toBe(last);
  await render(null);
  expect(document.activeElement).toBe(opener);
});

it("keeps a field's autofocus and submits as a form", async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  await render(<Dialog title="New" onClose={onClose} onSubmit={onSubmit} footer={<button type="submit">Create</button>}><input id="name" autoFocus /></Dialog>);
  expect(document.activeElement?.id).toBe("name");
  expect(dialog().tagName).toBe("FORM");
  await act(async () => dialog().querySelector<HTMLButtonElement>('[type="submit"]')!.click());
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

it("closes on a backdrop press only where that is allowed", async () => {
  const press = () => act(async () => { document.querySelector(".modal-layer")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await render(<Dialog title="Edit" onClose={onClose}>Text</Dialog>);
  await press();
  expect(onClose).not.toHaveBeenCalled();
  await render(<Dialog title="Edit" backdropCloses onClose={onClose}>Text</Dialog>);
  await act(async () => { dialog().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(onClose).not.toHaveBeenCalled();
  await press();
  expect(onClose).toHaveBeenCalledOnce();
});
