// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const backup = vi.hoisted(() => ({ export: vi.fn(), import: vi.fn() }));
vi.mock("../lib/appData", async (original) => ({ ...await original<typeof import("../lib/appData")>(), exportAppData: backup.export, importAppData: backup.import }));
import SettingsModal from "./SettingsModal";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let beforeReplace: ReturnType<typeof vi.fn<() => Promise<void>>>;
const raw = JSON.stringify({ format: "octode-app-data", version: 1, projects: [], notes: [{ id: "fixture", title: "Fixture", text: "dummy" }], preferences: {} });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === text)!;
const click = async (text: string) => act(async () => button(text).click());
const selectBackup = async () => {
  const input = document.querySelector<HTMLInputElement>('[aria-label="App data file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [{ name: "fixture-backup.json", size: raw.length, text: async () => raw }] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
};
beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  backup.export.mockResolvedValue("/tmp/fixture-backup.json"); backup.import.mockResolvedValue(0);
  beforeReplace = vi.fn().mockResolvedValue(undefined);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<SettingsModal beforeReplace={beforeReplace} />));
});
afterEach(async () => act(async () => root.unmount()));
it("includes passwords by default and permits excluding them", async () => {
  await click("Export app data");
  expect(backup.export).toHaveBeenLastCalledWith(true);
  const checkbox = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.closest("label")?.textContent?.includes("Include saved passwords and secrets"))!;
  await act(async () => checkbox.click());
  await click("Export app data");
  expect(backup.export).toHaveBeenLastCalledWith(false);
});
it("reviews a backup without applying it, allows cancellation, and merges only explicitly", async () => {
  await selectBackup();
  expect(document.querySelector('[aria-label="Review app data import"]')?.textContent).toContain("fixture-backup.json");
  expect(backup.import).not.toHaveBeenCalled();
  await click("Cancel import");
  expect(backup.import).not.toHaveBeenCalled();
  await selectBackup();
  await click("Import and merge");
  expect(backup.import).toHaveBeenCalledWith(raw, "merge");
  expect(beforeReplace).not.toHaveBeenCalled();
});
it("requires replacement checks and retains the review when unsaved work blocks replacement", async () => {
  await selectBackup();
  await act(async () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Import mode"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-index="1"]')!.click());
  beforeReplace.mockRejectedValueOnce(new Error("Save unsaved Notes first"));
  await click("Import and replace");
  expect(beforeReplace).toHaveBeenCalledOnce();
  expect(backup.import).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Save unsaved Notes first");
  expect(button("Import and replace")).toBeDefined();
  await click("Import and replace");
  expect(backup.import).toHaveBeenCalledWith(raw, "replace");
});

it("keeps command edits local until Save and supports adding, editing, and deleting", async () => {
  const { loadSettings } = await import("../lib/settings");
  const type = async (label: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await click("Add command");
  await type("Command 1 name", "Dev");
  await type("Command 1 text", "npm run dev");
  expect(loadSettings().terminalCommands).toEqual([]);
  await click("Save");
  expect(loadSettings().terminalCommands).toMatchObject([{ name: "Dev", command: "npm run dev" }]);
  await type("Command 1 text", "npm run test");
  expect(loadSettings().terminalCommands[0].command).toBe("npm run dev");
  await click("Save");
  expect(loadSettings().terminalCommands[0].command).toBe("npm run test");
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Delete command 1"]')!.click());
  expect(loadSettings().terminalCommands).toHaveLength(1);
  await click("Save");
  expect(loadSettings().terminalCommands).toEqual([]);
});

it("reorders commands with the left handle and keeps the order local until Save", async () => {
  const { loadSettings, saveSettings } = await import("../lib/settings");
  saveSettings({ ...loadSettings(), terminalCommands: [
    { id: "z", name: "Zebra", command: "echo z" },
    { id: "a", name: null, command: "echo a" },
    { id: "b", name: "Beta", command: "echo b" },
  ] });
  await act(async () => root.render(<SettingsModal key="ordered" beforeReplace={beforeReplace} />));
  const handle = () => document.querySelector<HTMLButtonElement>('[aria-label="Reorder command 1"]')!;
  const order = () => [...document.querySelectorAll<HTMLInputElement>('.settings-command-list input[aria-label$=" text"]')].map((input) => input.value);
  expect(document.querySelector('[aria-label="Sort commands alphabetically"]')).toBeNull();
  handle().setPointerCapture = vi.fn();
  const target = document.querySelector<HTMLElement>('[data-command-id="b"]')!;
  const original = document.elementFromPoint;
  document.elementFromPoint = vi.fn().mockReturnValue(target);
  const pointer = (type: string) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: 50, clientY: 100 });
    Object.defineProperty(event, "pointerId", { value: 1 });
    return event;
  };
  try {
    await act(async () => handle().dispatchEvent(pointer("pointerdown")));
    await act(async () => handle().dispatchEvent(pointer("pointermove")));
    expect(target.classList.contains("is-drop-target")).toBe(true);
    expect(order()).toEqual(["echo z", "echo a", "echo b"]);
    await act(async () => handle().dispatchEvent(pointer("pointerup")));
    expect(order()).toEqual(["echo a", "echo b", "echo z"]);
    expect(loadSettings().terminalCommands.map(item => item.id)).toEqual(["z", "a", "b"]);
    await click("Save");
    expect(loadSettings().terminalCommands.map(item => item.id)).toEqual(["a", "b", "z"]);
    await act(async () => handle().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(order()).toEqual(["echo b", "echo a", "echo z"]);
    expect(loadSettings().terminalCommands.map(item => item.id)).toEqual(["a", "b", "z"]);
  } finally { document.elementFromPoint = original; }
});

it("keeps the theme local until Save and restores Dark with Reset defaults", async () => {
  const { loadSettings } = await import("../lib/settings");
  const theme = () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Theme"]')!;
  expect(theme().textContent).toContain("Dark");
  await act(async () => theme().click());
  await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-index="1"]')!.click());
  expect(theme().textContent).toContain("Light");
  expect(loadSettings().theme).toBe("dark");
  await click("Save");
  expect(loadSettings().theme).toBe("light");
  await click("Reset defaults");
  expect(theme().textContent).toContain("Dark");
  expect(loadSettings().theme).toBe("light");
  await click("Save");
  expect(loadSettings().theme).toBe("dark");
});

it("switches settings sections without saving or losing preference drafts", async () => {
  const { loadSettings } = await import("../lib/settings");
  const panel = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label} preferences"]`)!;
  expect(panel("Appearance").hidden).toBe(false);
  expect(panel("Editor").hidden).toBe(true);
  await click("Editor");
  expect(panel("Appearance").hidden).toBe(true);
  expect(panel("Editor").hidden).toBe(false);
  const input = document.querySelector<HTMLInputElement>('[aria-label="Editor font size"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "18");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Terminal");
  await click("App data");
  expect(panel("App data").hidden).toBe(false);
  expect(backup.export).not.toHaveBeenCalled();
  expect(backup.import).not.toHaveBeenCalled();
  expect(loadSettings().fontSize).toBe(13);
  await click("Editor");
  expect(input.value).toBe("18");
  expect(document.querySelector('[aria-current="page"]')?.textContent).toBe("Editor");
  await click("Save");
  expect(loadSettings().fontSize).toBe(18);
});

it("shows unsaved settings in the header and highlights Save only when there is something to save", async () => {
  const status = () => document.querySelector(".settings-workspace .service-state")?.textContent;
  const save = () => document.querySelector<HTMLButtonElement>(".settings-workspace [data-save-shortcut]")!;
  expect(status()).toBe("Saved");
  expect(save().disabled).toBe(true);
  expect(save().className).toBe("secondary-button");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Theme"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-index="1"]')!.click());
  expect(status()).toBe("1 unsaved change");
  expect(save().className).toBe("primary-button");
  await click("Save");
  expect(status()).toBe("Saved");
  await click("Reset defaults");
  expect(status()).toBe("1 unsaved change");
});
