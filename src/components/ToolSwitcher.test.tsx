// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ToolSwitcher from "./ToolSwitcher";
import { installTerminalShortcut } from "../lib/terminalShortcut";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const choose = vi.fn();
const project = { name: "Harbor", color: "#bd9df2" };
const key = async (value: string, options: KeyboardEventInit = {}, type = "keydown") => {
  await act(async () => { window.dispatchEvent(new KeyboardEvent(type, { key: value, ctrlKey: true, bubbles: true, cancelable: true, ...options })); });
};
const selected = () => document.querySelector('.tool-switcher-item[aria-current="true"]')?.textContent;
beforeEach(async () => {
  choose.mockReset();
  document.body.innerHTML = '<input id="editor"/><div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<ToolSwitcher active current="code" project={project} onSelect={choose} />));
});
afterEach(async () => { await act(async () => root.unmount()); });

it("previews fixed-order destinations without navigating or stealing focus, and commits on Ctrl release", async () => {
  const editor = document.getElementById("editor")!;
  editor.focus();
  await key("Tab");
  expect(selected()).toContain("Terminal");
  expect(document.querySelector(".tool-switcher-project")?.textContent).toBe("Harbor");
  expect(document.activeElement).toBe(editor);
  await key("Tab");
  expect(selected()).toContain("Servers");
  await key("Tab", { shiftKey: true });
  expect(selected()).toContain("Terminal");
  expect(choose).not.toHaveBeenCalled();
  await key("Control", { ctrlKey: false }, "keyup");
  expect(choose).toHaveBeenCalledExactlyOnceWith("terminal");
  expect(document.querySelector(".tool-switcher")).toBeNull();
});

it("intercepts numbers before terminal Ctrl+2 and waits for release", async () => {
  const toggle = vi.fn();
  const launch = vi.fn();
  const uninstall = installTerminalShortcut(window, toggle, launch, () => true);
  try {
    await key("Tab");
    await key("2");
    await key("2");
    expect(toggle).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    await key("8");
    expect(selected()).toContain("Vault");
    expect(choose).not.toHaveBeenCalled();
    await key("Control", { ctrlKey: false }, "keyup");
    expect(choose).toHaveBeenCalledExactlyOnceWith("vault");
    await key("2");
    expect(toggle).toHaveBeenCalledOnce();
  } finally { uninstall(); }
});

it("wraps backward and cancels on Escape or window blur", async () => {
  await key("Tab", { shiftKey: true });
  expect(selected()).toContain("Projects");
  await key("Escape");
  await key("Control", { ctrlKey: false }, "keyup");
  expect(choose).not.toHaveBeenCalled();
  await key("Tab");
  await act(async () => window.dispatchEvent(new Event("blur")));
  await key("Control", { ctrlKey: false }, "keyup");
  expect(choose).not.toHaveBeenCalled();
  expect(document.querySelector(".tool-switcher")).toBeNull();
});

it("keeps global destinations available without a project and skips unavailable tools", async () => {
  await act(async () => root.render(<ToolSwitcher active current="projects" project={null} onSelect={choose} />));
  await key("Tab");
  expect(selected()).toContain("Terminal");
  expect(document.querySelectorAll(".tool-switcher-item:disabled")).toHaveLength(4);
  await key("1");
  expect(selected()).toContain("Terminal");
  await key("Tab");
  expect(selected()).toContain("Stickies");
  await key("Control", { ctrlKey: false }, "keyup");
  expect(choose).toHaveBeenCalledExactlyOnceWith("stickies");
});

it("does not intercept Cmd+Tab, plain Tab, composing input, or shortcuts behind a modal", async () => {
  await key("Tab", { ctrlKey: false, metaKey: true });
  await key("Tab", { ctrlKey: false });
  await key("Tab", { isComposing: true });
  const modal = document.createElement("div");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  await key("Tab");
  expect(document.querySelector(".tool-switcher")).toBeNull();
  expect(choose).not.toHaveBeenCalled();
});

it("allows click selection and removes a parked workspace's listeners", async () => {
  await key("Tab");
  await act(async () => (document.querySelectorAll(".tool-switcher-item")[4] as HTMLButtonElement).click());
  expect(choose).toHaveBeenCalledExactlyOnceWith("api");
  await key("Control", { ctrlKey: false }, "keyup");
  expect(choose).toHaveBeenCalledOnce();
  await act(async () => root.render(<ToolSwitcher active={false} current="api" project={project} onSelect={choose} />));
  await key("Tab");
  expect(document.querySelector(".tool-switcher")).toBeNull();
});
