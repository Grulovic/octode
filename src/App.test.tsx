import * as fileTreeChanges from "./hooks/useFileTreeChanges";
import type { Editor } from "@tiptap/core";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import {
  apiDocument,
  apiRequest,
  serverDocument,
  serverConnection,
  databaseDocument,
  databaseConnection,
} from "./lib/toolDefaults";
import * as bridge from "./lib/bridge";
import * as recovery from "./lib/recovery";
import * as vaultStorage from "./lib/vaults";
import * as toolsBridge from "./lib/toolsBridge";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
const waitFor = async <T,>(
  read: () => T | null | undefined | false,
): Promise<T> => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = read();
    if (result) return result;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error("Timed out waiting for the interface");
};
const click = async (selector: string) => {
  const element = await waitFor(() =>
    document.querySelector<HTMLButtonElement>(selector),
  );
  await act(async () => {
    element.click();
  });
};
const addApiItem = async (kind: "request" | "folder") => {
  await click('[aria-label="Add request or folder"][role="combobox"]');
  await click(`[role="option"][data-index="${kind === "request" ? 1 : 2}"]`);
};
const type = async (selector: string, value: string) => {
  const rich = selector.includes("[contenteditable]") ? await waitFor(() => document.querySelector<HTMLElement & { editor: Editor }>(selector)) : null;
  if (rich?.getAttribute("contenteditable") === "true") {
    await act(async () => { rich.editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: value ? [{ type: "text", text: value }] : [] }] }); });
    return;
  }
  const input = await waitFor(() =>
    document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector),
  );
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const enterCode = async () => {
  await click('[aria-label="New project"]');
  await waitFor(() => document.querySelector(".tree-root"));
};

beforeEach(async () => {
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  vi.spyOn(recovery, "loadDrafts").mockResolvedValue([]);
  vi.spyOn(window, "confirm").mockReturnValue(false);
  root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root.render(<App />);
  });
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  vi.restoreAllMocks();
});

describe("browser sandbox workflows", () => {
  it("navigates backward and forward across projects, pages and live API drafts", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue([
      { ...bridge.previewProject, id: "history-first", name: "First", color: "#bd9df2" },
      { ...bridge.previewProject, id: "history-second", name: "Second", color: "#fb9551" },
    ]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    const button = (name: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
    expect(button("Go back").disabled).toBe(true);
    expect(button("Go forward").disabled).toBe(true);
    await click('.project-card[aria-keyshortcuts="1"]');
    await waitFor(() => document.querySelector(".tree-root"));
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Unsent history draft");
    await click('[aria-label="Back to projects"]');
    await click('.project-card[aria-keyshortcuts="2"]');
    await waitFor(() => document.querySelector(".tree-root"));
    await click('[aria-label="Database"]');
    await waitFor(() => document.querySelector('[aria-label="Database workspace"]'));
    expect(button("Go back").title).toBe("Back to Second / Code");
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".project-nav-tool")?.textContent).toBe("Code");
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".projects-grid")).not.toBeNull();
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".project-nav-tool")?.textContent).toBe("API");
    expect((document.querySelector('[aria-label="Request name"]') as HTMLInputElement).value).toBe("Unsent history draft");
    expect(document.documentElement.style.getPropertyValue("--oc-accent")).toBe("#bd9df2");
    expect(localStorage.getItem("octode-active-project")).toBe("history-first");
    await click('[aria-label="Go forward"]');
    expect(document.querySelector(".projects-grid")).not.toBeNull();
    await click('[aria-label="Go forward"]');
    expect(document.querySelector(".project-nav-tool")?.textContent).toBe("Code");
    expect(document.documentElement.style.getPropertyValue("--oc-accent")).toBe("#fb9551");
    await click('[aria-label="Go forward"]');
    expect(document.querySelector(".project-nav-tool")?.textContent).toBe("Database");
    expect(button("Go forward").disabled).toBe(true);
    await click('[aria-label="Go back"]');
    await click('[aria-label="Servers"]');
    expect(button("Go forward").disabled).toBe(true);
    expect(button("Go back").title).toBe("Back to Second / Code");
  });

  it("includes global pages, settings and terminal visibility without duplicating terminal sessions", async () => {
    await enterCode();
    await click('[aria-label="Local terminal"]');
    const terminal = await waitFor(() => document.querySelector(".local-terminal-session"));
    await click('[aria-label="Notes"]');
    await waitFor(() => document.querySelector(".notes-open"));
    await click('[aria-label="Settings"]');
    await waitFor(() => document.querySelector(".settings-workspace"));
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".notes-open")).not.toBeNull();
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".notes-open")).toBeNull();
    expect(document.querySelector(".local-terminal-session")).toBe(terminal);
    expect((document.querySelector(".workspace-terminal-dock") as HTMLElement).style.display).not.toBe("none");
    await click('[aria-label="Go back"]');
    expect((document.querySelector(".workspace-terminal-dock") as HTMLElement).style.display).toBe("none");
    await click('[aria-label="Go forward"]');
    expect(document.querySelector(".local-terminal-session")).toBe(terminal);
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(1);
    await click('[aria-label="Notes"]');
    await click('[aria-label="Back to projects"]');
    await waitFor(() => document.querySelector(".projects-grid"));
    await click('[aria-label="Go back"]');
    expect(document.querySelector(".notes-open")).not.toBeNull();
  });

  it("follows the active project accent across parked workspaces and resets on Projects", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue([
      { ...bridge.previewProject, id: "accent-purple", name: "Purple project", color: "#bd9df2" },
      { ...bridge.previewProject, id: "accent-orange", name: "Orange project", color: "#fb9551" },
    ]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    const accent = () => document.documentElement.style.getPropertyValue("--oc-accent");
    expect(accent()).toBe("#80cbc4");
    await click('.project-card[aria-keyshortcuts="1"]');
    await waitFor(() => document.querySelector(".tree-root"));
    expect(accent()).toBe("#bd9df2");
    const selection = document.documentElement.style.getPropertyValue("--oc-selection");
    expect(selection).not.toBe("#173138");
    await click('[aria-label="Back to projects"]');
    expect(accent()).toBe("#80cbc4");
    await click('.project-card[aria-keyshortcuts="2"]');
    await waitFor(() => document.querySelector(".tree-root"));
    expect(accent()).toBe("#fb9551");
    await click('[aria-label="Back to projects"]');
    await click('.project-card[aria-keyshortcuts="1"]');
    expect(accent()).toBe("#bd9df2");
    expect(document.documentElement.style.getPropertyValue("--oc-selection")).toBe(selection);
  });

  it("opens visible projects with plain number keys while preserving search and settings typing", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue([bridge.previewProject]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await waitFor(() => document.querySelector(".project-card"));
    expect(document.querySelector(".project-shortcut")?.textContent).toBe("1");
    const key = async (target: EventTarget, value: string, modifiers = {}) => {
      await act(async () => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...modifiers }));
      });
    };
    const search = document.querySelector<HTMLInputElement>('[aria-label="Find a project"]')!;
    search.focus();
    await key(search, "1");
    expect(document.querySelector(".dashboard")).not.toBeNull();
    search.blur();
    await key(window, "9");
    await key(window, "1", { altKey: true });
    await key(window, "1", { repeat: true });
    await key(window, "1", { isComposing: true });
    expect(document.querySelector(".dashboard")).not.toBeNull();
    await key(window, ",", { metaKey: true });
    await waitFor(() => document.querySelector('.settings-workspace'));
    await key(window, "1");
    expect(document.querySelector(".dashboard")).not.toBeNull();
    await click('[aria-label="Workspace home"]');
    await key(window, "1");
    await waitFor(() => document.querySelector(".tree-root"));
    expect(document.querySelector(".dashboard")).toBeNull();
  });

  it("numbers only the first nine projects and follows the filtered display order", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue(Array.from({ length: 10 }, (_, index) => ({
      ...bridge.previewProject, id: `numbered-${index}`, name: `Project ${index + 1}`,
    })));
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await waitFor(() => document.querySelectorAll(".project-card").length === 10);
    expect(Array.from(document.querySelectorAll(".project-shortcut"), (item) => item.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", ""]);
    await type('[aria-label="Find a project"]', "Project 9");
    expect(document.querySelector(".project-shortcut")?.textContent).toBe("1");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })));
    await waitFor(() => document.querySelector(".tree-root"));
    expect(localStorage.getItem("octode-active-project")).toBe("numbered-8");
  });

  it("previews Markdown in Code without replacing the editor or changing its text", async () => {
    await enterCode();
    await click('.file-tree [title="/welcome/README.md"]');
    await type('[aria-label="Edit README.md"]', "# Code preview\n\n**Keep this source**");
    const editor = document.querySelector('[aria-label="Edit README.md"]');
    const toggle = document.querySelector<HTMLButtonElement>('[aria-label="Markdown preview"]')!;
    expect(toggle.previousElementSibling?.getAttribute("aria-label")).toBe("Format PHP in container");
    await act(async () => toggle.click());
    expect(document.querySelector('[aria-label="Markdown formatting"]')).not.toBeNull();
    const preview = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Markdown formatting"] button')).find((button) => button.textContent === "Preview")!;
    await act(async () => preview.click());
    await waitFor(() => document.querySelector('article[aria-label="Markdown preview"] h1'));
    expect(document.querySelector('article h1')?.textContent).toBe("Code preview");
    expect(document.querySelector('article strong')?.textContent).toBe("Keep this source");
    expect(document.querySelector('[aria-label="Edit README.md"]')).toBe(editor);
    expect(editor?.closest<HTMLElement>('.editor-surface')?.style.display).toBe("none");
    await click('[aria-label="Find in file"]');
    expect(document.querySelector('article[aria-label="Markdown preview"]')).toBeNull();
    expect((editor as HTMLTextAreaElement).value).toBe("# Code preview\n\n**Keep this source**");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });
  it("formats selected Code lines with the shared Markdown toolbar and autosaves the edit", async () => {
    await enterCode();
    await click('.file-tree [title="/welcome/README.md"]');
    await type('[aria-label="Edit README.md"]', "Alpha\nBeta");
    const editor = document.querySelector<HTMLTextAreaElement>('[aria-label="Edit README.md"]')!;
    editor.setSelectionRange(0, editor.value.length);
    await click('[aria-label="Markdown preview"]');
    await click('[aria-label="Bullet list"]');
    expect(editor.value).toBe("- Alpha\n- Beta");
    await waitFor(() => document.querySelector('.editor-status-save')?.textContent?.includes("Autosaved"));
    const preview = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Markdown formatting"] button')).find((button) => button.textContent === "Preview")!;
    await act(async () => preview.click());
    await waitFor(() => document.querySelector('article li'));
    expect(Array.from(document.querySelectorAll('article li'), (item) => item.textContent)).toEqual(["Alpha", "Beta"]);
    expect(document.querySelector('[aria-label="Edit README.md"]')).toBe(editor);
  });
  it("Cmd+1 preserves Git and Search within Code and across sections", async () => {
    await enterCode();
    const choose = async (name: string) => {
      const button = [
        ...document.querySelectorAll<HTMLButtonElement>(
          ".explorer-tabs button",
        ),
      ].find((button) => button.textContent?.trim() === name)!;
      await act(async () => button.click());
    };
    const files = async (key = "1") =>
      act(async () =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            code: "Digit1",
            metaKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
    await choose("Git");
    await files();
    expect(
      document
        .querySelector(".explorer-tabs button.active")
        ?.textContent?.trim(),
    ).toBe("Git");
    await choose("Search");
    await files("&");
    expect(
      document
        .querySelector(".explorer-tabs button.active")
        ?.textContent?.trim(),
    ).toBe("Search");
    await choose("Git");
    await click('[aria-label="API"]');
    await files();
    expect(
      document
        .querySelector(".explorer-tabs button.active")
        ?.textContent?.trim(),
    ).toBe("Git");
  });
  it("keeps separate live files, terminal tabs, API drafts and responses for each project", async () => {
    await act(async () => root.unmount());
    const alpha = {
      ...bridge.previewProject,
      id: "project-alpha",
      name: "Alpha",
    };
    const beta = { ...bridge.previewProject, id: "project-beta", name: "Beta" };
    vi.spyOn(bridge, "listProjects").mockResolvedValue([alpha, beta]);
    const layouts = vi.spyOn(bridge, "loadSession");
    const save = vi.spyOn(toolsBridge, "saveTool");
    const send = vi.spyOn(toolsBridge, "nativeTool").mockResolvedValue({
      status: 200,
      statusText: "OK",
      headers: [],
      body: '{"project":"alpha"}',
      bytes: 19,
      elapsedMs: 1,
      truncated: false,
      binary: false,
      contentType: "application/json",
    });
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    const open = async (name: string) => {
      const card = await waitFor(() =>
        [...document.querySelectorAll<HTMLButtonElement>(".project-card")].find(
          (button) => button.querySelector("h3")?.textContent === name,
        ),
      );
      await act(async () => card.click());
      await waitFor(
        () => document.querySelector(".project-nav-name")?.textContent === name,
      );
    };
    await open("Alpha");
    await click('.file-tree [title="/welcome/README.md"]');
    await type('[aria-label="Edit README.md"]', "Alpha file draft");
    const editor = document.querySelector('[aria-label="Edit README.md"]');
    await click('[aria-label="Local terminal"]');
    await waitFor(() => document.querySelector(".preview-terminal"));
    await click('[role="combobox"][aria-label="New terminal"]');
    await click('[role="option"]');
    const alphaSessions = [
      ...document.querySelectorAll(".local-terminal-session"),
    ];
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Alpha request draft");
    await type('[aria-label="Request URL"]', "https://alpha.test/status");
    await click(".request-bar .primary-button");
    const alphaRequest = document.querySelector('[aria-label="Request name"]');
    const alphaResponse = document.querySelector(".response-panel");
    await click('[aria-label="Back to projects"]');
    expect(alphaRequest?.isConnected).toBe(false);
    expect(window.confirm).not.toHaveBeenCalled();
    await open("Beta");
    await waitFor(() => document.querySelector(".tree-root"));
    expect(document.querySelectorAll(".document-tab")).toHaveLength(0);
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
      0,
    );
    await click('[aria-label="Local terminal"]');
    await waitFor(() => document.querySelector(".preview-terminal"));
    const betaSession = document.querySelector(".local-terminal-session");
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Beta request draft");
    const betaRequest = document.querySelector('[aria-label="Request name"]');
    await click('[aria-label="Back to projects"]');
    await open("Alpha");
    expect(document.querySelector('[aria-label="Request name"]')).toBe(
      alphaRequest,
    );
    expect((alphaRequest as HTMLInputElement).value).toBe(
      "Alpha request draft",
    );
    expect(document.querySelector(".response-panel")).toBe(alphaResponse);
    expect(alphaResponse?.textContent).toContain("alpha");
    expect([...document.querySelectorAll(".local-terminal-session")]).toEqual(
      alphaSessions,
    );
    expect(
      document.querySelector(
        '.rail-button[aria-label="API"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    await click('[aria-label="Code"]');
    expect(document.querySelector('[aria-label="Edit README.md"]')).toBe(
      editor,
    );
    expect((editor as HTMLTextAreaElement).value).toBe("Alpha file draft");
    const connectedOnBlur = vi.fn(() => editor?.isConnected);
    editor?.addEventListener("blur", connectedOnBlur, { once: true });
    (editor as HTMLTextAreaElement).focus();
    await act(async () => editor?.dispatchEvent(new KeyboardEvent("keydown", { key: "0", metaKey: true, bubbles: true, cancelable: true })));
    await open("Beta");
    expect(connectedOnBlur.mock.results.map(({ value }) => value)).toEqual([true]);
    expect(document.querySelector('[aria-label="Request name"]')).toBe(
      betaRequest,
    );
    expect((betaRequest as HTMLInputElement).value).toBe("Beta request draft");
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
      1,
    );
    expect(document.querySelector(".local-terminal-session")).toBe(betaSession);
    expect(save).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    expect(layouts).toHaveBeenCalledTimes(2);
  });
  it("cycles selected API field text globally and keeps the React document synchronized without saving", async () => {
    await enterCode();
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "room_name");
    const input = document.querySelector<HTMLInputElement>(
      '[aria-label="Request name"]',
    )!;
    input.focus();
    input.select();
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyU",
          key: "¨",
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(input.value).toBe("roomName");
    expect(document.querySelector(".service-sidebar")?.textContent).toContain(
      "roomName",
    );
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(
      "roomName",
    );
    await click('[aria-label="Code"]');
    await click('[aria-label="API"]');
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request name"]')!
        .value,
    ).toBe("roomName");
    expect(document.querySelector(".service-state")?.textContent).toBe(
      "1 unsaved change",
    );
  });

  it("opens projects directly in Code and returns the four-square navigation to Projects", async () => {
    await enterCode();
    expect(document.querySelector(".tools-grid")).toBeNull();
    expect(document.querySelector(".intro-strip")).toBeNull();
    expect(document.querySelector(".rail-label")).toBeNull();
    expect(
      document.querySelector('[aria-label="Toggle split editor"]'),
    ).toBeNull();
    await click('[aria-label="Workspace home"]');
    await waitFor(() => document.querySelector(".projects-grid"));
    expect(document.querySelector(".dashboard-footer")).toBeNull();
  });
  it("double Cmd+2 opens a dedicated command tab and uses the explicitly saved setting across sections", async () => {
    await enterCode();
    const key = async (key = "2") =>
      act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            metaKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    await key();
    await waitFor(() => document.querySelector(".preview-terminal"));
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
      1,
    );
    await key();
    await waitFor(
      () => document.querySelectorAll(".local-terminal-session").length === 2,
    );
    await waitFor(
      () =>
        document.querySelector(".preview-terminal code")?.textContent ===
        "codex",
    );
    expect(document.querySelector(".terminal-card.selected")?.textContent).toContain("codex / welcome");
    await click('[aria-label="Settings"]');
    await type('[aria-label="Terminal launch command"]', "codex --resume");
    expect(localStorage.getItem("octode-editor-settings")).toBeNull();
    await click('[aria-label="Settings"][role="region"] button[type="submit"]');
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
      2,
    );
    await key("5");
    await key();
    await key();
    await waitFor(
      () => document.querySelectorAll(".local-terminal-session").length === 3,
    );
    await waitFor(() =>
      [...document.querySelectorAll(".preview-terminal code")].some(
        (item) => item.textContent === "codex --resume",
      ),
    );
    expect(document.querySelector(".terminal-card.selected")?.textContent).toContain("codex --resume / welcome");
    expect(
      document
        .querySelector('.main-workspace > .workspace-terminal-dock')
        ?.getAttribute("style"),
    ).toContain("flex");
  });
  it("switches sections only on Ctrl release and preserves terminal sessions", async () => {
    await enterCode();
    const key = async (value: string, type = "keydown", extra: KeyboardEventInit = {}) => {
      await act(async () => { window.dispatchEvent(new KeyboardEvent(type, { key: value, ctrlKey: type === "keydown", bubbles: true, cancelable: true, ...extra })); });
    };
    await key("Tab");
    await key("5");
    expect(document.querySelector('[aria-label="API workspace"]')).toBeNull();
    await key("Control", "keyup");
    await waitFor(() => document.querySelector('[aria-label="API workspace"]'));
    await key("Tab");
    await key("2");
    expect(document.querySelector(".local-terminal-session")).toBeNull();
    await key("Control", "keyup");
    const terminal = await waitFor(() => document.querySelector(".local-terminal-session"));
    await key("Tab");
    await key("7");
    await key("Escape");
    await key("Control", "keyup");
    expect(document.querySelector(".main-workspace.notes-open")).toBeNull();
    expect(document.querySelector(".local-terminal-session")).toBe(terminal);
    await key("Tab");
    await key("7");
    await key("Control", "keyup");
    await waitFor(() => document.querySelector(".main-workspace.notes-open"));
    await key("Tab");
    await key("2");
    await key("Control", "keyup");
    expect(document.querySelector(".local-terminal-session")).toBe(terminal);
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(1);
    await key("Tab");
    await key("0");
    await key("Control", "keyup");
    await waitFor(() => document.querySelector(".projects-grid"));
    expect(document.querySelector(".tool-switcher")).toBeNull();
  });
  it("hides the terminal on page shortcuts and preserves sessions for Cmd+2", async () => {
    await enterCode();
    const key = async (key: string) =>
      act(async () =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            metaKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
    await key("2");
    const first = await waitFor(() =>
      document.querySelector(".local-terminal-session"),
    );
    await click('[role="combobox"][aria-label="New terminal"]');
    await click('[role="option"]');
    const dock = document.querySelector(".main-workspace > .workspace-terminal-dock");
    expect(dock?.querySelector(".workspace-terminal-host")).not.toBeNull();
    expect(document.querySelectorAll(".workspace-terminal-dock")).toHaveLength(1);
    for (const [shortcut, title] of [
      ["3", "Servers"],
      ["4", "Database"],
      ["5", "API"],
    ]) {
      await key(shortcut);
      await waitFor(() =>
        document.querySelector(
          `[aria-label="${title} workspace"]`,
        ),
      );
      expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
        2,
      );
      expect(document.querySelector(".local-terminal-session")).toBe(first);
      expect(document.querySelector(".main-workspace > .workspace-terminal-dock")).toBe(dock);
      expect((dock as HTMLElement).style.display).toBe("none");
      await key("2");
      expect((dock as HTMLElement).style.display).not.toBe("none");
    }
    for (const [shortcut, section] of [["6", "stickies"], ["7", "notes"], ["8", "vault"]]) {
      await key(shortcut);
      await waitFor(() => document.querySelector(`.main-workspace.${section}-open`));
      expect((dock as HTMLElement).style.display).toBe("none");
      await key("2");
      expect((dock as HTMLElement).style.display).not.toBe("none");
      await key(shortcut);
      expect((dock as HTMLElement).style.display).toBe("none");
      await key("2");
      expect(document.querySelector(".local-terminal-session")).toBe(first);
    }
    expect(document.querySelector(".local-terminal-session")).toBe(first);
  });
  it("creates database credentials in place, saves a Vault reference and requires a database name before connecting", async () => {
    const connection = { ...databaseConnection(), name: "Password check", engine: "mysql" as const };
    const originalLoad = toolsBridge.loadTool;
    vi.spyOn(toolsBridge, "loadTool").mockImplementation(async (project, tool, fallback) => tool === "database" ? ({ ...databaseDocument(), connections: [connection] } as any) : originalLoad(project, tool, fallback));
    vi.spyOn(vaultStorage, "projectCredentials").mockResolvedValue([{id:"stored-login",kind:"login",label:"Password check",username:"reader",value:""}]);
    const save = vi.spyOn(toolsBridge, "saveTool").mockImplementation(async (_project, _tool, document) => {
      const result = structuredClone(document) as ReturnType<typeof databaseDocument>;
      result.connections[0].vaultItemId = "stored-login";
      delete result.connections[0].credentialDraft;
      return result as any;
    });
    const native = vi.spyOn(toolsBridge, "nativeTool").mockRejectedValue(new Error("Test connection stopped"));
    await enterCode();
    await click('[aria-label="Database"]');
    await click(".database-connections-list button");
    const connect = document.querySelector<HTMLButtonElement>(".connection-header .primary-button")!;
    const database = [...document.querySelectorAll<HTMLLabelElement>(".service-field")].find((label) => label.firstElementChild?.textContent === "Database")!.querySelector("input")!;
    database.setAttribute("data-testid", "database-name");
    expect(connect.disabled).toBe(true);
    await type('[data-testid="database-name"]', "   "); expect(connect.disabled).toBe(true);
    await type('[data-testid="database-name"]', "app_database"); expect(connect.disabled).toBe(false);
    await click('[aria-label="Vault credential"][role="combobox"]');
    await act(async () => document.querySelector<HTMLButtonElement>('[role="option"]')!.click());
    await type('[aria-label="Credential password"]', "test-password");
    await act(async () => document.querySelector<HTMLFormElement>('[aria-label="Create Vault credential"]')!.dispatchEvent(new Event("submit", {bubbles:true,cancelable:true})));
    await click('[aria-label="Database workspace"] [aria-label="Save changes"]');
    expect((save.mock.calls[0][2] as ReturnType<typeof databaseDocument>).connections[0].credentialDraft?.value).toBe("test-password");
    expect(document.querySelector('[aria-label="Credential password"]')).toBeNull();
    await click(".connection-header .primary-button");
    expect(native).toHaveBeenCalledWith("database_connect", expect.objectContaining({ connection: expect.objectContaining({ vaultItemId:"stored-login" }) }));
  });
  it("duplicates database settings with a new identity while reusing the Vault credential", async () => {
    const connection = {
      ...databaseConnection(),
      name: "Original database",
      engine: "postgres" as const,
      database: "app_db",
      username: "",
      vaultItemId: "stored-login",
      password: {
        id: "",
        value: "",
        secret: true as const,
        hasSecret: false,
      },
    };
    const document = {
      ...databaseDocument(),
      connections: [connection],
      queries: [
        {
          id: "query",
          name: "Saved query",
          connectionId: connection.id,
          sql: "SELECT 1;",
        },
      ],
    };
    vi.spyOn(vaultStorage, "projectCredentials").mockResolvedValue([{id:"stored-login",kind:"login",label:"Reader login",username:"reader",value:""}]);
    const originalLoad = toolsBridge.loadTool;
    vi.spyOn(toolsBridge, "loadTool").mockImplementation(
      async (project, tool, fallback) =>
        tool === "database"
          ? (structuredClone(document) as any)
          : originalLoad(project, tool, fallback),
    );
    const save = vi
      .spyOn(toolsBridge, "saveTool")
      .mockImplementation(async (_project, _tool, value) =>
        structuredClone(value),
      );
    const native = vi.spyOn(toolsBridge, "nativeTool");
    await enterCode();
    await click('[aria-label="Database"]');
    await click(".database-connections-list button");
    const actions = [
      ...window.document.querySelectorAll<HTMLButtonElement>(
        ".connection-header-buttons button:not(.primary-button)",
      ),
    ];
    expect(actions.map((button) => button.title)).toEqual([
      "Duplicate database",
      "Delete database",
    ]);
    expect(actions.every((button) => button.querySelector("svg"))).toBe(true);
    await act(async () => actions[0].click());
    expect(
      window.document.querySelector(".connection-header h2")?.textContent,
    ).toBe("Original database copy");
    expect(
      window.document.querySelectorAll(".database-connections-list button"),
    ).toHaveLength(2);
    expect(window.document.querySelector(".credential-picker")?.textContent).toContain("Reader login");
    expect(save).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
    await type(".service-field input", "Renamed copy");
    await click(
      '[aria-label="Database workspace"] [aria-label="Save changes"]',
    );
    const saved = save.mock.calls[0][2] as ReturnType<typeof databaseDocument>;
    expect(saved.connections[0]).toEqual(connection);
    expect({ ...saved.connections[1], id: connection.id }).toEqual({
      ...connection,
      name: "Renamed copy",
    });
    expect(saved.connections[1].id).not.toBe(connection.id);
    expect(saved.connections[1].vaultItemId).toBe(connection.vaultItemId);
    expect(saved.queries).toEqual(document.queries);
  });
  it("edits a table cell through the grid, reviews it and reloads rows only after Apply", async () => {
    const connection = {
      ...databaseConnection(),
      name: "Writable SQLite",
      file: "/test.sqlite",
      readOnly: false,
    };
    const originalLoad = toolsBridge.loadTool;
    vi.spyOn(toolsBridge, "loadTool").mockImplementation(
      async (project, tool, fallback) =>
        tool === "database"
          ? ({ ...databaseDocument(), connections: [connection] } as any)
          : originalLoad(project, tool, fallback),
    );
    let applied = false;
    const rows = () => ({
      columns: [
        { name: "id", dataType: "INTEGER" },
        { name: "name", dataType: "TEXT" },
      ],
      rows: [
        [
          { kind: "text", value: "9007199254740993" },
          { kind: "text", value: applied ? "after" : "before" },
        ],
      ],
      rowsAffected: 0,
      elapsedMs: 1,
      truncated: false,
    });
    const native = vi
      .spyOn(toolsBridge, "nativeTool")
      .mockImplementation(async (command) => {
        if (command === "database_connect") return "test-session" as any;
        if (command === "database_tables")
          return {
            ...rows(),
            rows: [
              [
                { kind: "text", value: "main" },
                { kind: "text", value: "things" },
              ],
            ],
          } as any;
        if (command === "database_browse" || command === "database_query") return rows() as any;
        if (command === "database_metadata")
          return {
            columns: rows().columns.map((column, index) => ({
              ...column,
              primaryKey: index === 0,
              nullable: index !== 0,
              generated: false,
              defaultValue: null,
            })),
            indexes: { ...rows(), rows: [] },
            foreignKeys: { ...rows(), rows: [] },
            editable: true,
            reason: "",
          } as any;
        if (command === "database_row_plan")
          return {
            statements: [
              {
                sql: "UPDATE things SET name=? WHERE id IS ?",
                parameters: ["after", "9007199254740993"],
                checkSql: null,
                checkParameters: [],
              },
            ],
          } as any;
        if (command === "database_apply_rows") {
          applied = true;
          return 1 as any;
        }
        return undefined as any;
      });
    await enterCode();
    await click('[aria-label="Database"]');
    await click(".database-connections-list button");
    await click(".connection-header .primary-button");
    expect(
      document.querySelector(
        '[aria-label="Database workspace"] .service-toolbar',
      ),
    ).toBeNull();
    await type('[aria-label="Search tables"]', "nonexistent_table");
    expect(
      document.querySelectorAll(".database-table-list .service-list-item"),
    ).toHaveLength(0);
    expect(
      document.querySelector(".database-table-search-empty")?.textContent,
    ).toContain("No matching tables.");
    await type('[aria-label="Search tables"]', "THIN");
    expect(
      document.querySelectorAll(".database-table-list .service-list-item"),
    ).toHaveLength(1);
    expect(
      document.querySelector(".database-table-list .service-list-item")
        ?.textContent,
    ).toContain("things");
    await click('[aria-label="Clear table search"]');
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Search tables"]')
        ?.value,
    ).toBe("");
    expect(document.activeElement).toBe(
      document.querySelector('[aria-label="Search tables"]'),
    );
    expect(
      document.querySelector('[aria-label="Clear table search"]'),
    ).toBeNull();
    await click(".database-table-list .service-list-item");
    await waitFor(() => document.querySelector(".data-grid td"));
    const metadataCalls = () => native.mock.calls.filter(([command]) => command === "database_metadata").length;
    const beforeSort = metadataCalls();
    await click(".data-grid th button");
    await waitFor(() => document.querySelector(".data-grid td"));
    expect(metadataCalls()).toBe(beforeSort);
    const load = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Load rows")!;
    await act(async () => load.click());
    await waitFor(() => metadataCalls() > beforeSort);
    expect(metadataCalls()).toBe(beforeSort + 1);
    await act(async () =>
      document
        .querySelectorAll(".data-grid td")[1]
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    await type('[aria-label="Edit name row 1"]', "after");
    expect(applied).toBe(false);
    expect(
      document.querySelector<HTMLButtonElement>(".data-grid th button")
        ?.disabled,
    ).toBe(true);
    await click('[aria-label="Queue cell change"]');
    expect(document.querySelector('.database-cell-pending')?.textContent).toBe("after");
    expect(applied).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('.database-table-list .service-list-item')?.disabled).toBe(true);
    vi.mocked(window.confirm).mockReturnValue(true);
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Apply changes")!;
    await act(async () => button.click());
    await waitFor(
      () =>
        document.querySelectorAll(".data-grid td")[1]?.textContent === "after",
    );
    expect(applied).toBe(true);
    expect(
      native.mock.calls.filter(
        ([command]) => command === "database_apply_rows",
      ),
    ).toHaveLength(1);
    expect(
      document.querySelector<HTMLButtonElement>(".data-grid th button")
        ?.disabled,
    ).toBe(false);
    await act(async () =>
      document
        .querySelectorAll<HTMLButtonElement>(
          ".database-connection-nav .service-tabs button",
        )[1]
        .click(),
    );
    expect(
      document.querySelector(
        '[aria-label="Database workspace"] .service-toolbar',
      ),
    ).toBeNull();
    expect(document.querySelector('[aria-label="Save query"]')).not.toBeNull();
    const refresh = '[title="Run the SQL that produced these results again"]';
    expect(document.querySelector(refresh)).toBeNull();
    await type('[aria-label="SQL query"]', "SELECT * FROM things");
    await click(".service-content .sftp-toolbar .primary-button");
    await type('[aria-label="SQL query"]', "SELECT name FROM things");
    await click(refresh);
    expect(native.mock.calls.filter(([command]) => command === "database_query")).toEqual([
      ["database_query", { id: "test-session", request: { sql: "SELECT * FROM things", operationId: expect.any(String) } }],
      ["database_query", { id: "test-session", request: { sql: "SELECT * FROM things", operationId: expect.any(String) } }],
    ]);
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="SQL query"]')?.value).toBe("SELECT name FROM things");
    await click('.database-query-list [title="New query"]');
    expect(document.querySelector(refresh)).toBeNull();
    await click('[title="Back to connections"]');
    expect(
      document.querySelector(
        '[aria-label="Database workspace"] .service-toolbar',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[aria-label="Database workspace"] [aria-label="Save changes"]',
      ),
    ).not.toBeNull();
    await click(".connection-header .primary-button");
    expect(
      document.querySelector(
        '[aria-label="Database workspace"] .service-toolbar',
      ),
    ).toBeNull();
  });
  it("keeps database errors in Database when switching to Code", async () => {
    await enterCode();
    await click('[aria-label="Database"]');
    await click(
      '[aria-label="Database workspace"] button[title="New database"]',
    );
    await click(
      '[aria-label="Database workspace"] .connection-header .primary-button',
    );
    await waitFor(() => document.querySelector(".error-banner"));
    const error = document.querySelector(".error-banner")!.textContent;
    await click('[aria-label="Code"]');
    expect(document.querySelector(".error-banner")).toBeNull();
    await click('[aria-label="Database"]');
    expect(document.querySelector(".error-banner")?.textContent).toBe(error);
  });
  it("separates API Requests and History without losing request drafts or responses", async () => {
    const api = vi.spyOn(toolsBridge, "nativeTool").mockResolvedValue({
      status: 200,
      statusText: "OK",
      headers: [],
      body: '{"ok":true}',
      bytes: 11,
      elapsedMs: 12,
      truncated: false,
      contentType: "application/json",
      binary: false,
    });
    const save = vi.spyOn(toolsBridge, "saveTool");
    await enterCode();
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "History tab QA");
    await type('[aria-label="Request URL"]', "https://example.test/history");
    await click(".request-bar .primary-button");
    const responsePane =
      document.querySelector<HTMLElement>(".response-panel")!;
    expect(responsePane.parentElement?.classList.contains("api-main")).toBe(
      true,
    );
    expect(responsePane.style.height).toBe("360px");
    Object.defineProperty(
      responsePane.closest(".service-right")!,
      "clientHeight",
      { value: 900 },
    );
    responsePane.getBoundingClientRect = () =>
      ({ height: Number.parseFloat(responsePane.style.height) }) as DOMRect;
    const divider = document.querySelector(
      '[aria-label="Resize API response"]',
    )!;
    await act(async () => {
      divider.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, clientY: 500, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent("mousemove", { clientY: 420 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(responsePane.style.height).toBe("440px");
    await act(async () =>
      divider.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    );
    expect(responsePane.style.height).toBe("430px");
    await click("#api-history-tab");
    expect(
      document.querySelector<HTMLDivElement>("#api-requests-panel")!.hidden,
    ).toBe(true);
    expect(
      document.querySelector("#api-history-tab")?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(document.querySelector("#api-history-panel")?.textContent).toContain(
      "200 · History tab QA",
    );
    await click("#api-history-panel .service-list-item");
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request name"]')
        ?.value,
    ).toBe("History tab QA");
    expect(document.querySelector(".response-panel")?.textContent).toContain(
      "200",
    );
    await click("#api-requests-tab");
    expect(
      document.querySelector<HTMLDivElement>("#api-history-panel")!.hidden,
    ).toBe(true);
    expect(
      document.querySelector("#api-requests-panel")?.textContent,
    ).toContain("History tab QA");
    await click("#api-history-tab");
    await click('[aria-label="Clear API history"]');
    expect(document.querySelector("#api-history-panel")?.textContent).toContain(
      "No requests sent this session.",
    );
    expect(document.querySelector(".response-panel")?.textContent).toContain(
      "200",
    );
    expect(api).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("edits and inherits environment headers when sending requests", async () => {
    const send = vi.spyOn(toolsBridge, "nativeTool").mockResolvedValue({ status: 200, statusText: "OK", headers: [], body: "ok", bytes: 2, elapsedMs: 1, truncated: false, contentType: "text/plain", binary: false });
    await enterCode();
    await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request URL"]', "https://example.test");
    await click('[aria-label="New environment"]');
    const headers = [...document.querySelectorAll<HTMLElement>(".value-rows")].find((section) => section.querySelector("strong")?.textContent === "Headers")!;
    await act(async () => headers.querySelector<HTMLButtonElement>("button")!.click());
    await type('[aria-label="Headers 1 name"]', "X-Workspace");
    await type('[aria-label="Headers 1 value"]', "octode");
    const back = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Back to request")!;
    await act(async () => back.click());
    await click(".request-bar .primary-button");
    expect(send).toHaveBeenCalledWith("api_send", expect.objectContaining({ request: expect.objectContaining({ headers: [expect.objectContaining({ name: "X-Workspace", value: "octode", enabled: true })] }) }));
    const headersTab = [...document.querySelectorAll<HTMLButtonElement>(".api-request-tabs button")].find((button) => button.textContent?.startsWith("Headers"))!;
    await act(async () => headersTab.click());
    const inherited = document.querySelector<HTMLElement>('[aria-label="Inherited headers"]')!;
    expect(inherited.textContent).toContain("Inherited from New environment");
    expect(inherited.querySelector<HTMLInputElement>('[aria-label="Inherited headers 1 name"]')!.readOnly).toBe(true);
    expect(inherited.querySelector<HTMLInputElement>('[aria-label="Inherited headers 1 value"]')!.readOnly).toBe(true);
    expect(inherited.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
    expect(inherited.querySelector('[aria-label="Locked inherited header"]')).not.toBeNull();
    expect(inherited.querySelector("button")).toBeNull();
    const add = document.querySelector<HTMLButtonElement>(".api-request-body .value-rows button")!;
    await act(async () => add.click());
    await type('[aria-label="Headers 1 name"]', "x-workspace");
    await type('[aria-label="Headers 1 value"]', "request override");
    expect(document.querySelector('[aria-label="Inherited headers"]')).toBeNull();
    await click(".request-bar .primary-button");
    expect(send).toHaveBeenLastCalledWith("api_send", expect.objectContaining({ request: expect.objectContaining({ headers: [expect.objectContaining({ name: "x-workspace", value: "request override" })] }) }));
  });
  it("inherits environment authorization, permits request overrides, and saves the inheritance setting", async () => {
    const send = vi.spyOn(toolsBridge, "nativeTool").mockResolvedValue({ status: 200, statusText: "OK", headers: [], body: "ok", bytes: 2, elapsedMs: 1, truncated: false, contentType: "text/plain", binary: false });
    const save = vi.spyOn(toolsBridge, "saveTool").mockImplementation(async (_project, _tool, value) => structuredClone(value));
    await enterCode(); await click('[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request URL"]', "https://example.test");
    await click('[aria-label="New environment"]');
    const selectField = async (caption: string, value: string) => {
      const select = [...document.querySelectorAll<HTMLSelectElement>("select")].find((item) => item.closest("label")?.querySelector("span")?.textContent === caption)!;
      expect(select).toBeTruthy();
      await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    const textField = (caption: string) => [...document.querySelectorAll<HTMLLabelElement>("label")].find((item) => item.querySelector("span")?.textContent === caption)!.querySelector<HTMLInputElement>("input")!;
    const setTextField = async (caption: string, value: string) => {
      const input = textField(caption);
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await selectField("Environment authentication", "bearer");
    await setTextField("Environment token", "{{token}}");
    const back = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Back to request")!;
    await act(async () => back.click());
    await click(".request-bar .primary-button");
    expect(send).toHaveBeenLastCalledWith("api_send", expect.objectContaining({ request: expect.objectContaining({ auth: "bearer", credential: expect.objectContaining({ value: "{{token}}", secret: true }) }) }));
    const authTab = [...document.querySelectorAll<HTMLButtonElement>(".api-request-tabs button")].find((button) => button.textContent?.startsWith("Auth"))!;
    await act(async () => authTab.click());
    expect(document.querySelector('[aria-label="Inherited authorization"]')?.textContent).toContain("Inherited from New environment");
    expect(textField("Inherited token").readOnly).toBe(true);
    expect(textField("Inherited token").type).toBe("password");
    await selectField("Authentication", "none");
    expect(document.querySelector('[aria-label="Inherited authorization"]')).toBeNull();
    await click(".request-bar .primary-button");
    expect(send).toHaveBeenLastCalledWith("api_send", expect.objectContaining({ request: expect.objectContaining({ auth: "none" }) }));
    await selectField("Authentication", "basic");
    await setTextField("Username", "request-user"); await setTextField("Password", "request-password");
    await click(".request-bar .primary-button");
    expect(send).toHaveBeenLastCalledWith("api_send", expect.objectContaining({ request: expect.objectContaining({ auth: "basic", username: "request-user", credential: expect.objectContaining({ value: "request-password" }) }) }));
    await selectField("Authentication", "inherit");
    await click('[aria-label="API workspace"] .service-toolbar .primary-button');
    expect(save).toHaveBeenLastCalledWith(expect.anything(), "api", expect.objectContaining({ requests: [expect.objectContaining({ auth: "inherit" })], environments: [expect.objectContaining({ auth: "bearer", credential: expect.objectContaining({ value: "{{token}}" }) })] }));
  });
  it("manages API environments above the dropdown without an environment sidebar or request tab", async () => {
    await enterCode();
    await click('[aria-label="API"]');
    const header = document.querySelector(
      '[aria-label="API workspace"] .service-toolbar',
    )!;
    expect(header.textContent).toContain("Import collection");
    expect(header.textContent).toContain("Export collection");
    expect(
      header.querySelector('[aria-label="Active environment"]'),
    ).not.toBeNull();
    expect(
      header.querySelector('[aria-label="New environment"]')?.textContent,
    ).toBe("");
    expect(
      document.querySelector(".service-sidebar")?.textContent,
    ).not.toContain("Import collection");
    expect(document.querySelector(".service-main")?.textContent).not.toContain(
      "Changes require Save.",
    );
    await click('[aria-label="New environment"]');
    expect(
      document.querySelector(".service-sidebar")?.textContent,
    ).not.toContain("Environments");
    expect(
      (
        document.querySelector(
          '[aria-label="Active environment"]',
        ) as HTMLSelectElement
      ).selectedOptions[0].textContent,
    ).toBe("New environment");
    expect(document.querySelector(".service-main")?.textContent).toContain(
      "Environment name",
    );
    const back = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Back to request")!;
    await act(async () => back.click());
    await click('[aria-label="Edit environment"]');
    expect(document.querySelector(".service-main")?.textContent).toContain(
      "Variables",
    );
    vi.mocked(window.confirm).mockReturnValue(true);
    await click('[aria-label="Delete environment"]');
    expect(
      (
        document.querySelector(
          '[aria-label="Active environment"]',
        ) as HTMLSelectElement
      ).value,
    ).toBe("");
    expect(
      document.querySelector('[aria-label="Edit environment"]'),
    ).toBeNull();
  });
  it("shows saved project colors on cards and breadcrumbs and offers ten preset colors and a custom picker", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue([
      { ...bridge.previewProject, color: "#68caff" },
    ]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    expect(
      (
        document.querySelector(".project-card") as HTMLElement
      ).style.getPropertyValue("--project-color"),
    ).toBe("#68caff");
    await click('[aria-label="Edit project Welcome to Octode"]');
    expect(document.querySelectorAll(".project-colors button")).toHaveLength(
      10,
    );
    expect(
      document
        .querySelector('[aria-label="Blue"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(document.querySelector('.project-colors > :last-child input[type=color]')?.getAttribute('aria-label')).toBe('Custom project color');
    await type('[aria-label="Custom project color"]', '#123abc');
    expect((document.querySelector('.project-custom-color') as HTMLElement).style.background).toBe('rgb(18, 58, 188)');
    await click('[aria-label="Close"]');
    await click(".project-card");
    await waitFor(() => document.querySelector(".tree-root"));
    expect(
      (document.querySelector(".project-nav-name") as HTMLElement).style.getPropertyValue("--project-color"),
    ).toBe("#68caff");
  });

  it("removes the Code title row, puts Collapse All first, and middle-click closes a file through autosave", async () => {
    await enterCode();
    expect(document.querySelector(".explorer-heading")).toBeNull();
    expect(
      document
        .querySelector(".file-actions button")
        ?.getAttribute("aria-label"),
    ).toBe("Collapse all folders");
    await click(".tree-root");
    await click('[title="/welcome/README.md"]');
    const tab = await waitFor(() =>
      document.querySelector<HTMLElement>(".document-tab"),
    );
    await type('[aria-label="Edit README.md"]', "Middle-click draft");
    await act(async () =>
      tab.dispatchEvent(
        new MouseEvent("mouseup", {
          button: 1,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await waitFor(() => !document.querySelector(".document-tab"));
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("Middle-click draft");
  });

  it("opens combined search with two clean Shift taps and jumps to a function declaration", async () => {
    await enterCode();
    const tap = async () => {
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Shift", bubbles: true }),
        );
        window.dispatchEvent(
          new KeyboardEvent("keyup", { key: "Shift", bubbles: true }),
        );
      });
    };
    await tap();
    expect(
      document.querySelector('[aria-label="Search everywhere"][role="dialog"]'),
    ).toBeNull();
    await tap();
    await waitFor(() =>
      document.querySelector('[aria-label="Search all sections"]'),
    );
    await type('[aria-label="Search all sections"]', "WelcomeController");
    await waitFor(
      () =>
        document.querySelectorAll('#everywhere-results [role="option"]')
          .length >= 2,
    );
    expect(
      document.querySelector("#everywhere-results")?.textContent,
    ).toContain("class");
    expect(
      document.querySelector("#everywhere-results")?.textContent,
    ).toContain("file");
    await type('[aria-label="Search all sections"]', "index");
    const functionRow = await waitFor(() =>
      [...document.querySelectorAll('#everywhere-results [role="option"]')]
        .find((row) => row.querySelector(".search-result-kind")?.textContent === "function"),
    );
    const searchRows = [...document.querySelectorAll('#everywhere-results [role="option"]')];
    expect(searchRows[0].querySelector(".search-result-kind")?.textContent).toBe("file");
    for (let i = 0; i < searchRows.indexOf(functionRow); i++) {
      await act(async () =>
        document.querySelector('input[role="combobox"]')!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
        ),
      );
    }
    await act(async () =>
      document.querySelector('input[role="combobox"]')!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    const editor = await waitFor(() =>
      document.querySelector<HTMLTextAreaElement>(
        '[aria-label="Edit WelcomeController.php"]',
      ),
    );
    const text = await bridge.readFile(
      bridge.previewProject,
      "/welcome/app/Http/Controllers/WelcomeController.php",
    );
    expect(text.slice(0, editor.selectionStart).split("\n").length).toBe(9);
    expect(
      document.querySelector('[aria-label="Search everywhere"][role="dialog"]'),
    ).toBeNull();
    await click('[aria-label="API"]');
    await tap();
    await tap();
    await waitFor(() =>
      document.querySelector('[aria-label="Search everywhere"][role="dialog"]'),
    );
  });

  it("searches all section lists, opens unvisited tools, and includes live unsaved API names", async () => {
    const previous = await Promise.all([
      toolsBridge.loadTool(bridge.previewProject, "api", apiDocument),
      toolsBridge.loadTool(bridge.previewProject, "servers", serverDocument),
      toolsBridge.loadTool(bridge.previewProject, "database", databaseDocument),
    ]);
    try {
      const api = apiDocument(),
        servers = serverDocument(),
        database = databaseDocument();
      const request = {
        ...apiRequest(),
        name: "SearchQA endpoint",
        folderId: "search-folder",
      };
      api.requests.push(request);
      api.folders.push({ id: "search-folder", name: "SearchQA folder" });
      api.environments.push({
        id: "search-env",
        name: "SearchQA environment",
        variables: [],
      });
      const server = { ...serverConnection(), name: "SearchQA SSH" };
      servers.connections.push(server);
      const connection = { ...databaseConnection(), name: "SearchQA SQLite" };
      database.connections.push(connection);
      database.queries.push({
        id: "search-query",
        name: "SearchQA report",
        sql: "SELECT 42;",
        connectionId: connection.id,
      });
      await toolsBridge.saveTool(bridge.previewProject, "api", api);
      await toolsBridge.saveTool(bridge.previewProject, "servers", servers);
      await toolsBridge.saveTool(bridge.previewProject, "database", database);
      const network = vi.spyOn(toolsBridge, "nativeTool");
      const save = vi.spyOn(toolsBridge, "saveTool");
      await enterCode();
      const openSearch = async (query: string) => {
        await act(async () => {
          for (let i = 0; i < 2; i++) {
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key: "Shift", bubbles: true }),
            );
            window.dispatchEvent(
              new KeyboardEvent("keyup", { key: "Shift", bubbles: true }),
            );
          }
        });
        await type('[aria-label="Search all sections"]', query);
        await waitFor(() =>
          document.querySelector('#everywhere-results [role="option"]'),
        );
      };
      const choose = async () => {
        await click('#everywhere-results [role="option"]');
      };
      await openSearch("SearchQA SSH");
      await choose();
      await waitFor(
        () =>
          document.querySelector('[aria-label="Servers workspace"] h2')
            ?.textContent === server.name,
      );
      await openSearch("SearchQA SQLite");
      await choose();
      await waitFor(
        () =>
          document.querySelector('[aria-label="Database workspace"] h2')
            ?.textContent === connection.name,
      );
      await openSearch("SearchQA report");
      await choose();
      await waitFor(
        () =>
          document.querySelector<HTMLInputElement>('[aria-label="Query name"]')
            ?.value === "SearchQA report",
      );
      expect(
        document.querySelector<HTMLButtonElement>(
          '[aria-label="Database workspace"] .primary-button',
        )?.textContent,
      ).toBe("Connect");
      await openSearch("SearchQA environment");
      await choose();
      await waitFor(() =>
        document
          .querySelector('[aria-label="API workspace"]')
          ?.textContent?.includes("Back to request"),
      );
      await openSearch("SearchQA endpoint");
      await choose();
      await waitFor(
        () =>
          document.querySelector<HTMLInputElement>(
            '[aria-label="Request name"]',
          )?.value === request.name,
      );
      await type('[aria-label="Request name"]', "SearchQA live draft");
      await click('[aria-label="Servers"]');
      await openSearch("SearchQA live draft");
      await choose();
      await waitFor(
        () =>
          document.querySelector<HTMLInputElement>(
            '[aria-label="Request name"]',
          )?.value === "SearchQA live draft",
      );
      expect(
        network.mock.calls.filter(([command]) =>
          /^(ssh_connect|database_connect|database_query|api_send)$/.test(
            command,
          ),
        ),
      ).toEqual([]);
      expect(save).not.toHaveBeenCalled();
    } finally {
      await toolsBridge.saveTool(bridge.previewProject, "api", previous[0]);
      await toolsBridge.saveTool(bridge.previewProject, "servers", previous[1]);
      await toolsBridge.saveTool(
        bridge.previewProject,
        "database",
        previous[2],
      );
    }
  });

  it("restores Code drafts only after choosing Restore", async () => {
    const baseline = await bridge.readFile(
      bridge.previewProject,
      "/welcome/README.md",
    );
    vi.mocked(recovery.loadDrafts).mockResolvedValue([
      {
        path: "/welcome/README.md",
        text: "Recovered unsaved draft",
        saved: baseline,
      },
    ]);
    await enterCode();
    await waitFor(() => document.querySelector(".recovery-banner"));
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe(baseline);
    const restore = [
      ...document.querySelectorAll<HTMLButtonElement>(
        ".recovery-banner button",
      ),
    ].find((button) => button.textContent === "Restore")!;
    await act(async () => restore.click());
    await waitFor(
      () =>
        document.querySelector<HTMLTextAreaElement>(
          '[aria-label="Edit README.md"]',
        )?.value === "Recovered unsaved draft",
    );
    await click('[aria-label="Back to projects"]');
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("Recovered unsaved draft");
  });
  it("keeps multiple terminal tabs and exposes editor settings without changing Code save rules", async () => {
    await enterCode();
    await click('[aria-label="Local terminal"]');
    await waitFor(() => document.querySelector(".preview-terminal"));
    await click('[role="combobox"][aria-label="New terminal"]');
    await click('[role="option"]');
    await waitFor(
      () => document.querySelectorAll(".local-terminal-session").length === 2,
    );
    await click('[aria-label="Hide terminal"]');
    expect(document.querySelectorAll(".local-terminal-session")).toHaveLength(
      2,
    );
    await click('[aria-label="Settings"]');
    await waitFor(() =>
      document.querySelector('[aria-label="Editor font size"]'),
    );
    expect(
      document.querySelector('[aria-label="Settings"][role="region"]')
        ?.textContent,
    ).toContain(
      "Code autosaves. Server, Database, and API settings require Save",
    );
    const savedSettings = localStorage.getItem("octode-editor-settings");
    await type('[aria-label="Editor font size"]', "18");
    expect(localStorage.getItem("octode-editor-settings")).toBe(savedSettings);
    await click('.settings-heading-actions button[type="submit"]');
    expect(
      JSON.parse(localStorage.getItem("octode-editor-settings")!).fontSize,
    ).toBe(18);
    await click('[aria-label="Settings"]');
    await type('[aria-label="Editor font size"]', "19");
    await click('[aria-label="Code"]');
    expect(
      JSON.parse(localStorage.getItem("octode-editor-settings")!).fontSize,
    ).toBe(18);
  });

  it("shows one header breadcrumb with a project dropdown and the current tool", async () => {
    await enterCode();
    const nav = () => {
      const copy = document.querySelector('[aria-label="Project breadcrumb"]')?.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("select").forEach((select) => select.remove());
      return copy;
    };
    expect(nav()?.textContent).toBe("Projects/Welcome to Octode/welcome/Code");
    expect(document.querySelector(".title-context")).toBeNull();
    await click('button[aria-label="Current project"]');
    expect(document.querySelector('[aria-label="Current project options"]')).not.toBeNull();
    await click('[aria-label="Current project options"] [role="option"]');
    expect(document.querySelector(".tools-grid")).toBeNull();
    expect(nav()?.textContent).toBe("Projects/Welcome to Octode/welcome/Code");
    await click('.rail-button[aria-label="Servers"]');
    expect(nav()?.textContent).toBe("Projects/Welcome to Octode/welcome/Servers");
  });
  it("switches all projects from the colored header dropdown, retains editors, and opens Projects from the logo and grid icon", async () => {
    await act(async () => root.unmount());
    const alpha = { ...bridge.previewProject, id: "header-alpha", name: "Alpha", color: "#bd9df2" };
    const beta = { ...bridge.previewProject, id: "header-beta", name: "Beta", color: "#fb9551" };
    vi.spyOn(bridge, "listProjects").mockResolvedValue([alpha, beta]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await click('.project-card[aria-keyshortcuts="1"]');
    await click(".tree-root");
    await click('.file-tree [title="/welcome/README.md"]');
    await type('[aria-label="Edit README.md"]', "Retain this workspace");
    const editor = document.querySelector('[aria-label="Edit README.md"]');
    const switchTo = async (name: string) => {
      await click('button[aria-label="Current project"]');
      const options = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Current project options"] [role="option"]'));
      expect(options.map((option) => option.textContent)).toEqual(["Alpha", "Beta"]);
      expect((options[0].querySelector(".project-switch-option") as HTMLElement).style.getPropertyValue("--project-color")).toBe(alpha.color);
      expect((options[1].querySelector(".project-switch-option") as HTMLElement).style.getPropertyValue("--project-color")).toBe(beta.color);
      await act(async () => options.find((option) => option.textContent === name)!.click());
      await waitFor(() => document.querySelector(".project-nav-name")?.textContent === name);
    };
    await switchTo("Beta");
    expect(document.documentElement.style.getPropertyValue("--oc-accent")).toBe(beta.color);
    await switchTo("Alpha");
    expect(document.querySelector('[aria-label="Edit README.md"]')).toBe(editor);
    expect((editor as HTMLTextAreaElement).value).toBe("Retain this workspace");
    await click('[aria-label="Open projects"]');
    await waitFor(() => document.querySelector(".dashboard"));
    await click('.project-card[aria-keyshortcuts="1"]');
    await act(async () => document.querySelector('[aria-label="Back to projects"] svg')!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await waitFor(() => document.querySelector(".dashboard"));
  });
  it("creates, renames, and deletes an open file while preserving autosaved content", async () => {
    await enterCode();
    await click(".tree-root");
    await click('[aria-label="New file"]');
    await type('[aria-label="File name or destination"]', "workflow-check.php");
    await click('.file-operation-modal button[type="submit"]');
    await waitFor(() =>
      document.querySelector('[aria-label="Edit workflow-check.php"]'),
    );
    await type('[aria-label="Edit workflow-check.php"]', '<?php echo "saved";');
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("workflow-check.php"),
      ),
    );
    await act(async () => file.click());
    await click('[aria-label="Rename or move selected item"]');
    await type('[aria-label="File name or destination"]', "renamed-check.php");
    await click('.file-operation-modal button[type="submit"]');
    await waitFor(() =>
      document.querySelector('[aria-label="Edit renamed-check.php"]'),
    );
    expect(
      await bridge.readFile(
        bridge.previewProject,
        "/welcome/renamed-check.php",
      ),
    ).toBe('<?php echo "saved";');
    await click('[aria-label="Delete selected item"]');
    await click('.file-operation-modal button[type="submit"]');
    await waitFor(
      () => !document.querySelector('[aria-label="Edit renamed-check.php"]'),
    );
    await expect(
      bridge.readFile(bridge.previewProject, "/welcome/renamed-check.php"),
    ).rejects.toThrow();
  });
  it("reloads clean files changed externally without replacing local edits", async () => {
    await enterCode();
    await click(".tree-root");
    const button = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => button.click());
    await waitFor(() =>
      document.querySelector('[aria-label="Edit README.md"]'),
    );
    vi.spyOn(bridge, "inspectFiles").mockResolvedValue([
      {
        path: "/welcome/README.md",
        stamp: "changed",
        content: "External update",
        error: null,
      },
    ]);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(
      () =>
        document.querySelector<HTMLTextAreaElement>(
          '[aria-label="Edit README.md"]',
        )?.value === "External update",
    );
    expect(document.querySelector(".disk-change-banner")).toBeNull();
  });
  it("pauses autosave for a disk conflict and keeps the editor draft", async () => {
    await enterCode();
    await click(".tree-root");
    const button = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => button.click());
    await waitFor(() =>
      document.querySelector('[aria-label="Edit README.md"]'),
    );
    await type('[aria-label="Edit README.md"]', "Local draft must survive");
    const write = vi.spyOn(bridge, "saveFile");
    vi.spyOn(bridge, "inspectFiles").mockResolvedValue([
      {
        path: "/welcome/README.md",
        stamp: "conflict",
        content: "External edit",
        error: null,
      },
    ]);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => document.querySelector(".disk-change-banner"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '[aria-label="Edit README.md"]',
      )?.value,
    ).toBe("Local draft must survive");
    expect(write).not.toHaveBeenCalled();
    await click(".disk-change-banner button");
    await waitFor(() =>
      document.querySelector('[aria-label="Compare external changes"]'),
    );
    expect(document.querySelector(".text-compare")?.textContent).toContain(
      "Local draft must survive",
    );
  });

  it("keeps API drafts when parking a project without saving and restores explicitly saved requests", async () => {
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request URL"]', "https://example.test/users");
    const apiSave = () =>
      document.querySelector<HTMLButtonElement>(
        '[aria-label="API workspace"] .service-toolbar > [aria-label="Save changes"]',
      );
    expect(apiSave()?.disabled).toBe(false);
    expect(
      document.querySelector(
        '.rail-button[aria-label="API"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    await click('.rail-button[aria-label="Servers"]');
    await waitFor(() =>
      document.querySelector('[aria-label="Servers workspace"]'),
    );
    await click('.rail-button[aria-label="API"]');
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/users");
    expect(
      document.querySelector(
        '.rail-button[aria-label="API"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    const save = vi.spyOn(toolsBridge, "saveTool");
    await act(async () => window.dispatchEvent(new Event("blur")));
    expect(save).not.toHaveBeenCalled();
    await click('[aria-label="Back to projects"]');
    expect(window.confirm).not.toHaveBeenCalled();
    await waitFor(() => document.querySelector(".projects-grid"));
    expect(save).not.toHaveBeenCalled();
    await click('[aria-label="New project"]');
    await waitFor(() => document.querySelector('[aria-label="API workspace"]'));
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/users");
    await click(
      '[aria-label="API workspace"] .service-toolbar > [aria-label="Save changes"]',
    );
    expect(save).toHaveBeenCalledOnce();
    expect(
      document.querySelector(
        '.rail-button[aria-label="API"] .rail-unsaved-dot',
      ),
    ).toBeNull();
    await click('[aria-label="Back to projects"]');
    await waitFor(() => document.querySelector(".projects-grid"));
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="API"]');
    await waitFor(() =>
      document.querySelector('[aria-label="API workspace"] .http-method'),
    );
    await click('[aria-label="API workspace"] .service-list-item');
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/users");
  });

  it("duplicates and confirms deleting API requests directly in the sidebar without saving or sending", async () => {
    const save = vi.spyOn(toolsBridge, "saveTool");
    const send = vi.spyOn(toolsBridge, "nativeTool");
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Sidebar request QA");
    await type('[aria-label="Request URL"]', "https://example.test/duplicate");
    const before = document.querySelectorAll(".api-request-row").length;
    await click('[aria-label="Duplicate request Sidebar request QA"]');
    expect(document.querySelectorAll(".api-request-row")).toHaveLength(
      before + 1,
    );
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request name"]')
        ?.value,
    ).toBe("Sidebar request QA copy");
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/duplicate");
    await type('[aria-label="Request URL"]', "https://example.test/copy-only");
    await click('[aria-label="Delete request Sidebar request QA copy"]');
    expect(window.confirm).toHaveBeenCalled();
    expect(document.querySelectorAll(".api-request-row")).toHaveLength(
      before + 1,
    );
    vi.mocked(window.confirm).mockReturnValue(true);
    await click('[aria-label="Delete request Sidebar request QA copy"]');
    expect(document.querySelectorAll(".api-request-row")).toHaveLength(before);
    const original = [
      ...document.querySelectorAll<HTMLButtonElement>(
        ".api-request-row .service-list-item",
      ),
    ].find((item) => item.textContent?.includes("Sidebar request QA"))!;
    await act(async () => original.click());
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/duplicate");
    expect(save).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("searches API requests across collapsed folders and clears without modifying saved requests", async () => {
    const requests = [
      {
        ...apiRequest(),
        id: "rooms",
        name: "List rooms",
        url: "https://example.test/rooms",
        folderId: "backend",
      },
      {
        ...apiRequest(),
        id: "create",
        name: "Create booking",
        method: "POST",
        url: "https://example.test/bookings",
        folderId: "backend",
      },
      {
        ...apiRequest(),
        id: "ping",
        name: "Ping",
        url: "https://example.test/health",
      },
    ];
    const originalLoad = toolsBridge.loadTool;
    vi.spyOn(toolsBridge, "loadTool").mockImplementation(
      async (project, tool, fallback) =>
        tool === "api"
          ? ({
              ...apiDocument(),
              folders: [{ id: "backend", name: "Backend" }],
              requests,
            } as any)
          : originalLoad(project, tool, fallback),
    );
    const save = vi.spyOn(toolsBridge, "saveTool");
    await enterCode();
    await click('[aria-label="API"]');
    await click('[aria-label="Collapse folder Backend"]');
    await type('[aria-label="Search requests"]', "ROOMS");
    expect(document.querySelectorAll(".api-route-row")).toHaveLength(1);
    expect(document.querySelector(".api-route-row")?.textContent).toContain(
      "List rooms",
    );
    await type('[aria-label="Search requests"]', "post");
    expect(document.querySelectorAll(".api-route-row")).toHaveLength(1);
    expect(document.querySelector(".api-route-row")?.textContent).toContain(
      "Create booking",
    );
    await type('[aria-label="Search requests"]', "/health");
    expect(document.querySelector(".api-route-row")?.textContent).toContain(
      "Ping",
    );
    await type('[aria-label="Search requests"]', "Backend");
    expect(document.querySelectorAll(".api-route-row")).toHaveLength(2);
    await type('[aria-label="Search requests"]', "no-match");
    expect(document.querySelectorAll(".api-route-row")).toHaveLength(0);
    expect(
      document.querySelector(".api-request-search-empty")?.textContent,
    ).toContain("No matching requests.");
    await click('[aria-label="Clear request search"]');
    expect(document.activeElement).toBe(
      document.querySelector('[aria-label="Search requests"]'),
    );
    expect(
      document.querySelector(
        '[aria-label="Request folder Backend"] .api-route-row',
      ),
    ).toBeNull();
    expect(document.querySelectorAll(".api-route-row")).toHaveLength(1);
    expect(
      document.querySelector('[aria-label="Clear request search"]'),
    ).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
  it("reviews unsaved changes and marks edited requests and collapsed folders until saved", async () => {
    const request = {
      ...apiRequest(),
      name: "List rooms",
      folderId: "backend",
    };
    const originalLoad = toolsBridge.loadTool;
    vi.spyOn(toolsBridge, "loadTool").mockImplementation(
      async (project, tool, fallback) =>
        tool === "api"
          ? ({
              ...apiDocument(),
              folders: [{ id: "backend", name: "Backend" }],
              requests: [request],
            } as any)
          : originalLoad(project, tool, fallback),
    );
    const save = vi
      .spyOn(toolsBridge, "saveTool")
      .mockImplementation(async (_p, _t, document) =>
        structuredClone(document),
      );
    await enterCode();
    await click('[aria-label="API"]');
    await click('[aria-label="Request folder Backend"] .service-list-item');
    await type('[aria-label="Request URL"]', "https://example.test/rooms");
    expect(
      document.querySelector('[aria-label="Unsaved request List rooms"]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[aria-label="Unsaved changes in folder Backend"]',
      ),
    ).not.toBeNull();
    await click('[aria-label="Collapse folder Backend"]');
    expect(
      document.querySelector('[aria-label="Unsaved request List rooms"]'),
    ).toBeNull();
    expect(
      document.querySelector(
        '[aria-label="Unsaved changes in folder Backend"]',
      ),
    ).not.toBeNull();
    await click('[title="Review unsaved changes"]');
    const review = document.querySelector(
      '[role="dialog"][aria-label="Unsaved changes"]',
    )!;
    expect(review.textContent).toContain("Requests › List rooms › Url changed");
    expect(save).not.toHaveBeenCalled();
    const button = [...review.querySelectorAll("button")].find(
      (button) => button.textContent === "Save changes",
    )!;
    await act(async () => button.click());
    expect(save).toHaveBeenCalledOnce();
    expect(
      document.querySelector(
        '[aria-label="Unsaved changes in folder Backend"]',
      ),
    ).toBeNull();
    await click('[aria-label="Expand folder Backend"]');
    expect(
      document.querySelector('[aria-label="Unsaved request List rooms"]'),
    ).toBeNull();
  });
  it("adds API items into the highlighted folder and collapses every nested folder", async () => {
    const save = vi.spyOn(toolsBridge, "saveTool");
    await enterCode();
    await click('[aria-label="API"]');
    const nameFolder = async (name: string) => {
      await type('[aria-label="Folder name"]', name);
      await act(async () => document.querySelector<HTMLInputElement>('[aria-label="Folder name"]')!.blur());
    };
    await addApiItem("folder");
    await nameFolder("Parent QA");
    await click('[aria-label="Request folder Parent QA"] .folder-name-button');
    await addApiItem("folder");
    await nameFolder("Child QA");
    await click('[aria-label="Request folder Child QA"] .folder-name-button');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Nested QA");
    expect(document.querySelector('[aria-label="Request folder Child QA"]')?.textContent).toContain("Nested QA");
    await click('[aria-label="API workspace"] [aria-label="Collapse all folders"]');
    expect(document.querySelector('[aria-label="Request folder Child QA"]')).toBeNull();
    await click('[aria-label="Expand folder Parent QA"]');
    expect(document.querySelector('[aria-label="Expand folder Child QA"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Request folder Child QA"] .api-request-row')).toBeNull();
    await click('[aria-label="Expand folder Child QA"]');
    expect(document.querySelector('[aria-label="Request folder Child QA"]')?.textContent).toContain("Nested QA");
    await act(async () => document.querySelector<HTMLElement>(".api-request-list")!.click());
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Root QA");
    expect(document.querySelector('[aria-label="Request folder Unfiled"] .api-request-row')?.textContent).toContain("Root QA");
    expect(save).not.toHaveBeenCalled();
  });
  it("collapses API folders, hides the Unfiled heading, and keeps collapsed folders as drop targets", async () => {
    await enterCode();
    await click('[aria-label="API"]');
    await addApiItem("folder");
    await type('[aria-label="Folder name"]', "Backend");
    await act(async () =>
      document
        .querySelector<HTMLInputElement>('[aria-label="Folder name"]')!
        .blur(),
    );
    await addApiItem("request");
    await type('[aria-label="Request name"]', "List rooms");
    const folder = () =>
      document.querySelector('[aria-label="Request folder Backend"]')!;
    const unfiled = document.querySelector(
      '[aria-label="Request folder Unfiled"]',
    )!;
    expect(unfiled.textContent).not.toContain("Unfiled");
    expect(document.querySelector('[aria-label="Folder name"]')).toBeNull();
    await click('[aria-label="Edit folder Backend"]');
    await type('[aria-label="Folder name"]', "Cancelled name");
    await act(async () =>
      document
        .querySelector<HTMLInputElement>('[aria-label="Folder name"]')!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        ),
    );
    expect(document.querySelector('[aria-label="Folder name"]')).toBeNull();
    expect(folder().querySelector(".folder-name-button")?.textContent).toBe(
      "Backend",
    );
    await click('[aria-label="Request folder Backend"] .folder-name-button');
    expect(folder().querySelector(".api-route-row")).toBeNull();
    const source = [...unfiled.querySelectorAll(".api-route-row")].find((row) =>
      row.textContent?.includes("List rooms"),
    )!;
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const drag = async (element: Element, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: transfer });
      await act(async () => element.dispatchEvent(event));
    };
    await drag(source, "dragstart");
    await drag(folder(), "drop");
    expect(unfiled.textContent).not.toContain("List rooms");
    expect(folder().querySelector(".api-route-row")).toBeNull();
    await click('[aria-label="Expand folder Backend"]');
    expect(folder().textContent).toContain("List rooms");
    await drag(folder().querySelector(".api-route-row")!, "dragstart");
    await drag(document.querySelector(".api-request-heading")!, "drop");
    expect(unfiled.textContent).toContain("List rooms");
    expect(folder().querySelector(".api-route-row")).toBeNull();
  });

  it("moves API requests between sidebar folders and Unfiled by dragging, requiring explicit Save", async () => {
    const save = vi.spyOn(toolsBridge, "saveTool");
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Drag request QA");
    await type('[aria-label="Request URL"]', "https://example.test/drag");
    await addApiItem("folder");
    await type('[aria-label="Folder name"]', "Endpoints");
    await act(async () =>
      document
        .querySelector<HTMLInputElement>('[aria-label="Folder name"]')!
        .blur(),
    );
    expect(
      document.querySelector(".request-name-row")?.querySelector("label")
        ?.textContent,
    ).toBe("Request name");
    expect(document.querySelector(".service-main")?.textContent).not.toContain(
      "Folder",
    );
    const folder = () =>
      document.querySelector<HTMLElement>(
        '[aria-label="Request folder Endpoints"]',
      )!;
    const unfiled = () =>
      document.querySelector<HTMLElement>(
        '[aria-label="Request folder Unfiled"]',
      )!;
    const source = () =>
      document
        .querySelector('[aria-label="Duplicate request Drag request QA"]')!
        .parentElement!.querySelector<HTMLButtonElement>(".service-list-item")!;
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const drag = async (element: Element, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: transfer });
      await act(async () => {
        element.dispatchEvent(event);
      });
      return event;
    };
    await drag(folder(), "drop");
    expect(unfiled().textContent).toContain("Drag request QA");
    await drag(source(), "dragstart");
    expect((await drag(folder(), "dragover")).defaultPrevented).toBe(true);
    expect(folder().classList.contains("request-folder-drop")).toBe(true);
    await drag(folder(), "drop");
    expect(folder().textContent).toContain("Drag request QA");
    expect(unfiled().textContent).not.toContain("Drag request QA");
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("https://example.test/drag");
    await drag(source(), "dragstart");
    await drag(unfiled(), "dragover");
    await drag(unfiled(), "drop");
    expect(unfiled().textContent).toContain("Drag request QA");
    expect(folder().textContent).not.toContain("Drag request QA");
    await drag(source(), "dragstart");
    await drag(folder(), "drop");
    expect(save).not.toHaveBeenCalled();
    await click(
      '[aria-label="API workspace"] .service-toolbar > [aria-label="Save changes"]',
    );
    const saved = save.mock.calls.at(
      -1,
    )![2] as import("./toolTypes").ApiDocument;
    const destination = saved.folders.find(
      (item) => item.name === "Endpoints",
    )!;
    expect(
      saved.requests.find((item) => item.name === "Drag request QA")?.folderId,
    ).toBe(destination.id);
  });

  it("moves API rows with pointer dragging and colors URL variables without losing editable text", async () => {
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="API"]');
    await addApiItem("request");
    await type('[aria-label="Request name"]', "Pointer QA");
    await type('[aria-label="Request URL"]', "{{url}}/users/{{id}}?plain=yes");
    expect(
      [...document.querySelectorAll(".request-variable")].map(
        (item) => item.textContent,
      ),
    ).toEqual(["{{url}}", "{{id}}"]);
    await addApiItem("folder");
    await type('[aria-label="Folder name"]', "Pointer destination");
    await act(async () =>
      document
        .querySelector<HTMLInputElement>('[aria-label="Folder name"]')!
        .blur(),
    );
    const folder = document.querySelector<HTMLElement>(
      '[aria-label="Request folder Pointer destination"]',
    )!;
    const row = document.querySelector(
      '[aria-label="Duplicate request Pointer QA"]',
    )!.parentElement!;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => folder,
    });
    const pointer = async (type: string, x: number, y: number) =>
      act(async () => {
        const event = new MouseEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          button: 0,
        });
        Object.defineProperty(event, "pointerId", { value: 1 });
        row.dispatchEvent(event);
      });
    await pointer("pointerdown", 20, 20);
    await pointer("pointermove", 80, 80);
    expect(folder.classList.contains("request-folder-drop")).toBe(true);
    await pointer("pointerup", 80, 80);
    expect(folder.textContent).toContain("Pointer QA");
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Request URL"]')
        ?.value,
    ).toBe("{{url}}/users/{{id}}?plain=yes");
    expect(
      document.querySelector(".service-content > .danger-action"),
    ).toBeNull();
    expect(
      document.querySelector(
        '.request-name-row [aria-label="Delete selected request"]',
      ),
    ).not.toBeNull();
    Reflect.deleteProperty(document, "elementFromPoint");
  });
  it("duplicates server profiles from their connection header", async () => {
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="Servers"]');
    await click('[aria-label="Servers workspace"] button[title="New server"]');
    await type('input[aria-label="Host"]', "example.test");
    await click('[aria-label="Duplicate server New server"]');
    expect(
      document.querySelector('[aria-label="Delete server New server copy"]'),
    ).not.toBeNull();
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Host"]')?.value,
    ).toBe("example.test");
  });

  it("opens real connection forms for Servers and Database with explicit Save", async () => {
    await click('[aria-label="New project"]');
    await click('.rail-button[aria-label="Servers"]');
    await click('[aria-label="Servers workspace"] button[title="New server"]');
    await waitFor(() => document.querySelector(".server-fingerprint-hint"));
    expect(
      document.querySelector(
        '[aria-label="Servers workspace"] .service-toolbar',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[aria-label="Servers workspace"] .service-toolbar [aria-label="Save changes"]',
      ),
    ).not.toBeNull();
    expect(document.querySelector(".rail-label")).toBeNull();
    expect(document.querySelector(".server-fingerprint-hint")?.textContent).toContain(
      "recorded automatically",
    );
    expect(
      document.querySelector<HTMLButtonElement>(
        '[aria-label="Servers workspace"] [aria-label="Save changes"]',
      )?.disabled,
    ).toBe(false);
    await click('.rail-button[aria-label="Database"]');
    await click(
      '[aria-label="Database workspace"] button[title="New database"]',
    );
    await waitFor(() =>
      document.querySelector(
        '[aria-label="Database workspace"] input[type="checkbox"]',
      ),
    );
    expect(
      document.querySelector<HTMLInputElement>(
        '[aria-label="Database workspace"] input[type="checkbox"]',
      )?.checked,
    ).toBe(true);
    expect(
      document.querySelector('[aria-label="Database workspace"]')?.textContent,
    ).toContain("SQLite database file");
    expect(
      document.querySelector(
        '.rail-button[aria-label="Servers"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '.rail-button[aria-label="Database"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    await click(
      '[aria-label="Database workspace"] [aria-label="Save changes"]',
    );
    expect(
      document.querySelector(
        '.rail-button[aria-label="Database"] .rail-unsaved-dot',
      ),
    ).toBeNull();
    expect(
      document.querySelector(
        '.rail-button[aria-label="Servers"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    await click('.rail-button[aria-label="Servers"]');
    await click('[aria-label="Servers workspace"] [aria-label="Save changes"]');
    expect(
      document.querySelector(
        '.rail-button[aria-label="Servers"] .rail-unsaved-dot',
      ),
    ).toBeNull();
    await click('[aria-label="Back to projects"]');
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("returns to Projects in the same window after flushing Code edits", async () => {
    const openWindow = vi.spyOn(window, "open");
    await enterCode();
    await click(".tree-root");
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => {
      file.click();
    });
    await type("textarea", "# Saved before Projects\n");
    await click('[aria-label="Back to projects"]');
    expect(document.querySelector(".section-label")?.textContent).toContain(
      "Projects",
    );
    expect(document.querySelector(".hero-heading")).toBeNull();
    expect(document.querySelector(".new-project-card")).toBeNull();
    expect(
      document.querySelectorAll('[aria-label="New project"]'),
    ).toHaveLength(1);
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("# Saved before Projects\n");
    expect(openWindow).not.toHaveBeenCalled();
  });
  it("autosaves Code when switching tools and closes saved tabs without a prompt", async () => {
    await enterCode();
    await click(".tree-root");
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => {
      file.click();
    });
    await type("textarea", "# Browser-sandbox edit\n");
    expect(document.querySelector(".dirty-dot")).not.toBeNull();
    await click('[aria-label="API"]');
    await waitFor(() => !document.querySelector(".dirty-dot"));
    await click('[aria-label="Code"]');
    expect(document.querySelector("textarea")?.value).toBe(
      "# Browser-sandbox edit\n",
    );
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("# Browser-sandbox edit\n");
    expect(document.querySelector('[aria-label="Save file"]')).toBeNull();
    await click('[aria-label="Close README.md"]');
    expect(window.confirm).not.toHaveBeenCalled();
    expect(document.querySelector(".dirty-dot")).toBeNull();
  });
  it("automatically saves after typing without clicking Save", async () => {
    await enterCode();
    await click(".tree-root");
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => {
      file.click();
    });
    await type("textarea", "# Autosaved after typing\n");
    expect(
      document.querySelector(
        '.rail-button[aria-label="Code"] .rail-unsaved-dot',
      ),
    ).not.toBeNull();
    await waitFor(() => !document.querySelector(".dirty-dot"));
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("# Autosaved after typing\n");
    expect(document.body.textContent).toContain("Autosaved");
    expect(
      document.querySelector(
        '.rail-button[aria-label="Code"] .rail-unsaved-dot',
      ),
    ).toBeNull();
  });
  it("flushes pending edits before closing a Code tab", async () => {
    await enterCode();
    await click(".tree-root");
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => {
      file.click();
    });
    await type("textarea", "# Save before tab closes\n");
    await click('[aria-label="Close README.md"]');
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("# Save before tab closes\n");
    expect(window.confirm).not.toHaveBeenCalled();
    expect(document.querySelector("textarea")).toBeNull();
  });
  it("keeps a failed autosave buffer open and supports explicit retry", async () => {
    const save = vi
      .spyOn(bridge, "saveFile")
      .mockRejectedValueOnce(new Error("Changed on disk"));
    await enterCode();
    await click(".tree-root");
    const file = await waitFor(() =>
      [...document.querySelectorAll<HTMLButtonElement>(".tree-row")].find(
        (button) => button.textContent?.includes("README.md"),
      ),
    );
    await act(async () => {
      file.click();
    });
    const original = await bridge.readFile(
      bridge.previewProject,
      "/welcome/README.md",
    );
    await type("textarea", "# Keep this buffer\n");
    await waitFor(() =>
      document.querySelector('[aria-label="Retry autosave"]'),
    );
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe(original);
    await click('[aria-label="Close README.md"]');
    expect(window.confirm).toHaveBeenCalled();
    expect(document.querySelector("textarea")?.value).toBe(
      "# Keep this buffer\n",
    );
    await click('[aria-label="Retry autosave"]');
    await waitFor(() => !document.querySelector(".dirty-dot"));
    expect(save).toHaveBeenCalledTimes(2);
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("# Keep this buffer\n");
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
  it("keeps Find in file separate from Search Everywhere for its button and Cmd+F", async () => {
    await enterCode();
    await click(".tree-root");
    await click('[title="/welcome/README.md"]');
    await click('button[aria-label="Find in file"]');
    await type('input[aria-label="Find in file"]', "Octode");
    expect(
      document.querySelector('[aria-label="Search everywhere"][role="dialog"]'),
    ).toBeNull();
    await click('[aria-label="Close find"]');
    await act(async () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await waitFor(() =>
      document.querySelector('input[aria-label="Find in file"]'),
    );
    expect(
      document.querySelector('[aria-label="Search everywhere"][role="dialog"]'),
    ).toBeNull();
  });

  it("Cmd+W autosaves and closes the active Code tab while keeping the project open", async () => {
    await enterCode();
    await click(".tree-root");
    await click('[title="/welcome/README.md"]');
    await type('[aria-label="Edit README.md"]', "Close tab saved draft");
    const key = () =>
      new KeyboardEvent("keydown", {
        key: "w",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
    const event = key();
    await act(async () => {
      window.dispatchEvent(event);
    });
    await waitFor(() => !document.querySelector(".document-tab"));
    expect(event.defaultPrevented).toBe(true);
    expect(
      await bridge.readFile(bridge.previewProject, "/welcome/README.md"),
    ).toBe("Close tab saved draft");
    const emptyClose = key();
    await act(async () => {
      window.dispatchEvent(emptyClose);
    });
    expect(emptyClose.defaultPrevented).toBe(true);
    expect(document.querySelector(".tree-root")).not.toBeNull();
    expect(
      document.querySelector('[aria-label="Project breadcrumb"]'),
    ).not.toBeNull();
  });

  it("opens file context actions and copies, moves, duplicates, renames and copies paths without losing drafts", async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      const project = bridge.previewProject;
      const folder = await bridge.fileAction(project, {
        action: "create-folder",
        path: "/welcome",
        name: `context-${crypto.randomUUID()}`,
      });
      const destination = await bridge.fileAction(project, {
        action: "create-folder",
        path: folder,
        name: "destination",
      });
      const movedFolder = await bridge.fileAction(project, {
        action: "create-folder",
        path: folder,
        name: "moved",
      });
      const source = await bridge.fileAction(project, {
        action: "create-file",
        path: folder,
        name: "one.ts",
      });
      await bridge.saveFile(project, source, "initial content", "");
      await enterCode();
      await click(".tree-root");
      await click(`[title="${folder}"]`);
      await click(`[title="${source}"]`);
      await type('[aria-label="Edit one.ts"]', "new unsaved code");
      const context = async (selector: string) => {
        const item = await waitFor(() =>
          document.querySelector<HTMLElement>(selector),
        );
        await act(async () => {
          item.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: 100,
              clientY: 200,
            }),
          );
        });
        await waitFor(() => document.querySelector('[role="menu"]'));
      };
      const action = async (label: string) => {
        const button = [
          ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
        ].find((item) => item.textContent === label)!;
        expect(button).toBeTruthy();
        expect(button.disabled).toBe(false);
        await act(async () => button.click());
      };
      await context(`.file-tree [title="${source}"]`);
      expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(11);
      expect(document.activeElement?.textContent).toBe("Pin File");
      await act(async () =>
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expect(document.activeElement?.textContent).toBe("New File");
      await action("New Folder");
      expect(document.querySelector(".file-operation-modal header strong")?.textContent).toBe("New Folder");
      expect(document.querySelector(".file-operation-modal > p")?.textContent).toBe(folder);
      await type('[aria-label="File name or destination"]', "new-sibling-folder");
      await click('.file-operation-modal button[type="submit"]');
      await waitFor(() => !document.querySelector(".file-operation-modal"));
      expect((await bridge.listDirectory(project, folder)).some((entry) => entry.name === "new-sibling-folder" && entry.directory)).toBe(true);
      await context(`.file-tree [title="${source}"]`);
      await action("New File");
      expect(document.querySelector(".file-operation-modal header strong")?.textContent).toBe("New File");
      expect(document.querySelector(".file-operation-modal > p")?.textContent).toBe(folder);
      expect(document.querySelector('[role="menu"]')).toBeNull();
      await type('[aria-label="File name or destination"]', "new-sibling.ts");
      await click('.file-operation-modal button[type="submit"]');
      await waitFor(() => document.querySelector('[aria-label="Edit new-sibling.ts"]'));
      expect(await bridge.readFile(project, `${folder}/new-sibling.ts`)).toBe("");
      await context(`.file-tree [title="${source}"]`);
      await action("Copy");
      await context(`.file-tree [title="${destination}"]`);
      await action("Paste");
      const copied = `${destination}/one.ts`;
      await waitFor(() =>
        document.querySelector(`.document-tab [title="${copied}"]`),
      );
      expect(await bridge.readFile(project, source)).toBe("new unsaved code");
      expect(await bridge.readFile(project, copied)).toBe("new unsaved code");
      await context(`.document-tab [title="${copied}"]`);
      await action("Cut");
      await context(`.file-tree [title="${movedFolder}"]`);
      await action("Paste");
      const moved = `${movedFolder}/one.ts`;
      await waitFor(() =>
        document.querySelector(`.document-tab [title="${moved}"]`),
      );
      await expect(bridge.readFile(project, copied)).rejects.toThrow(
        "unavailable",
      );
      expect(await bridge.readFile(project, moved)).toBe("new unsaved code");
      await context(`.document-tab [title="${moved}"]`);
      await action("Duplicate");
      const duplicate = `${movedFolder}/one copy.ts`;
      await waitFor(() =>
        document.querySelector(`.document-tab [title="${duplicate}"]`),
      );
      expect(await bridge.readFile(project, duplicate)).toBe(
        "new unsaved code",
      );
      await context(`.document-tab [title="${duplicate}"]`);
      await action("Copy Path");
      expect(writeText).toHaveBeenCalledWith(duplicate);
      await context(`.document-tab [title="${duplicate}"]`);
      await action("Rename");
      await type('[aria-label="File name or destination"]', "renamed.ts");
      await click('[aria-label="File operation"] button[type="submit"]');
      const renamed = `${movedFolder}/renamed.ts`;
      await waitFor(() =>
        document.querySelector(`.document-tab [title="${renamed}"]`),
      );
      expect(await bridge.readFile(project, renamed)).toBe("new unsaved code");
      await context(`.document-tab [title="${renamed}"]`);
      await action("Delete File");
      expect(document.querySelector(".file-operation-modal header strong")?.textContent).toBe("Delete File");
      expect(await bridge.readFile(project, renamed)).toBe("new unsaved code");
      await click('[aria-label="Cancel file operation"]');
      expect(await bridge.readFile(project, renamed)).toBe("new unsaved code");
      await context(`.document-tab [title="${renamed}"]`);
      await action("Delete File");
      await click('.file-operation-modal button[type="submit"]');
      await waitFor(() => !document.querySelector(`.document-tab [title="${renamed}"]`));
      await expect(bridge.readFile(project, renamed)).rejects.toThrow("unavailable");
      expect(document.querySelector('[role="alert"]')).toBeNull();
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("reveals the open tab in the file list after Collapse All", async () => {
    await enterCode();
    await click('[title="/welcome/app"]');
    await click('[title="/welcome/app/Http"]');
    await click('[title="/welcome/app/Http/Controllers"]');
    await click(
      '[title="/welcome/app/Http/Controllers/WelcomeController.php"]',
    );
    await click('[aria-label="Collapse all folders"]');
    expect(
      document.querySelector(
        '.file-tree [title="/welcome/app/Http/Controllers/WelcomeController.php"]',
      ),
    ).toBeNull();
    const actions = [...document.querySelectorAll(".file-actions button")];
    expect(actions[1].getAttribute("aria-label")).toBe("Reveal active file");
    await click('[aria-label="Reveal active file"]');
    const row = await waitFor(() =>
      document.querySelector(
        '.file-tree [title="/welcome/app/Http/Controllers/WelcomeController.php"]',
      ),
    );
    expect(row.classList.contains("selected")).toBe(true);
    expect(
      document
        .querySelector('[title="/welcome/app/Http/Controllers"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(document.querySelectorAll(".document-tab")).toHaveLength(1);
  });

  it("saves dragged project folders in navigation order without remounting a parked editor", async () => {
    await act(async () => root.unmount());
    const folders = ["/welcome", "/welcome/app", "/welcome/routes"];
    let project = { ...bridge.previewProject, roots: folders };
    vi.spyOn(bridge, "listProjects").mockImplementation(async () => [project]);
    const save = vi.spyOn(bridge, "invoke").mockImplementation(async (command, args) => {
      if (command !== "update_project") throw new Error(`Unexpected command ${command}`);
      project = { ...project, roots: args?.roots as string[] };
      return project as never;
    });
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await click(".project-card");
    await click('.file-tree [title="/welcome/README.md"]');
    const editor = await waitFor(() => document.querySelector('[aria-label="Edit README.md"]'));
    await click('[aria-label="Back to projects"]');
    await click('[aria-label="Edit project Welcome to Octode"]');

    const row = document.querySelector('[data-project-root="/welcome/app"]')!;
    const hitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => row });
    try {
      await act(async () => {
        document.querySelector('[aria-label="Reorder /welcome/routes"]')!.dispatchEvent(
          new MouseEvent("pointerdown", { button: 0, clientY: 20, bubbles: true }),
        );
        window.dispatchEvent(new MouseEvent("pointermove", { clientY: -10 }));
        window.dispatchEvent(new MouseEvent("pointerup", { clientY: -10 }));
      });
    } finally {
      if (hitTest) Object.defineProperty(document, "elementFromPoint", hitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
    const reordered = [folders[0], folders[2], folders[1]];
    expect(Array.from(document.querySelectorAll<HTMLElement>("[data-project-root]"), (item) => item.dataset.projectRoot)).toEqual(reordered);
    await click('.project-modal button[data-save-shortcut]');
    await waitFor(() => !document.querySelector(".project-modal"));
    expect(save).toHaveBeenCalledWith("update_project", expect.objectContaining({ roots: reordered }));

    await click(".project-card");
    const selector = await waitFor(() => document.querySelector<HTMLSelectElement>('select[aria-label="Current project folder"]'));
    expect(Array.from(selector.options, (option) => option.value)).toEqual(reordered);
    expect(selector.value).toBe("/welcome");
    expect(document.querySelector('[aria-label="Edit README.md"]')).toBe(editor);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", metaKey: true, cancelable: true })));
    expect(selector.value).toBe("/welcome/routes");
  });

  it("cycles folders with Cmd+1 in the current Code tab", async () => {
    await act(async () => root.unmount());
    vi.spyOn(bridge, "listProjects").mockResolvedValue([{
      ...bridge.previewProject,
      roots: ["/welcome/app", "/welcome"],
    }]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await click(".project-card");
    const selector = await waitFor(() => {
      const element = document.querySelector<HTMLSelectElement>('select[aria-label="Current project folder"]');
      return element && !element.disabled && element;
    });
    const key = async (value = "1", modifiers = {}) => act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: value, metaKey: true, bubbles: true, cancelable: true, ...modifiers }));
    });
    await key("5");
    await key();
    expect(selector.value).toBe("/welcome/app");
    await key();
    expect(selector.value).toBe("/welcome");
    expect(document.querySelector(".file-tree .tree-root")?.getAttribute("title")).toBe("/welcome");
    await key("1", { repeat: true });
    expect(selector.value).toBe("/welcome");
    await key();
    expect(selector.value).toBe("/welcome/app");
    await key("2");
    await waitFor(() => document.querySelector(".preview-terminal"));
    const terminalInput = document.createElement("textarea");
    document.querySelector(".terminal-panel")!.append(terminalInput);
    terminalInput.focus();
    await key();
    expect(document.querySelector(".workspace-terminal-dock")?.getAttribute("style")).toContain("none");
    expect(document.activeElement).not.toBe(terminalInput);
    expect(selector.value).toBe("/welcome/app");
    await key();
    expect(selector.value).toBe("/welcome");
    await key();
    expect(selector.value).toBe("/welcome/app");
    terminalInput.remove();
    await click('[title="Search project (Cmd/Ctrl+Shift+F)"]');
    await key();
    expect(selector.value).toBe("/welcome");
    expect(document.querySelector(".explorer-tabs button.active")?.textContent).toContain("Search");
    await key("1", { metaKey: false, ctrlKey: true });
    expect(selector.value).toBe("/welcome/app");
  });

  it("uses the folder dropdown to scope the file list and follows file-tab selections across roots", async () => {
    await act(async () => root.unmount());
    const project = {
      ...bridge.previewProject,
      roots: ["/welcome/app", "/welcome"],
    };
    vi.spyOn(bridge, "listProjects").mockResolvedValue([project]);
    root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<App />));
    await click(".project-card");
    const selector = await waitFor(() =>
      document.querySelector<HTMLSelectElement>(
        '[aria-label="Current project folder"]',
      ),
    );
    const chooseFolder = async (path: string) =>
      act(async () => {
        selector.value = path;
        selector.dispatchEvent(new Event("change", { bubbles: true }));
      });
    const headerFolder = document.querySelector<HTMLSelectElement>('select[aria-label="Current project folder"]')!;
    expect(headerFolder.value).toBe("/welcome/app");
    expect(document.querySelector('[aria-label="Current project branch"]')).toBeNull();
    expect(selector.value).toBe("/welcome/app");
    await act(async () => {
      headerFolder.value = "/welcome";
      headerFolder.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(selector.value).toBe("/welcome");
    await chooseFolder("/welcome/app");
    expect(headerFolder.value).toBe("/welcome/app");
    expect(document.querySelector(".explorer .root-select")).toBeNull();
    expect(document.querySelectorAll('button[aria-label="Current project folder"]')).toHaveLength(1);
    expect(document.querySelector(".file-tree .folder-branch-pill")).toBeNull();
    expect(document.querySelectorAll(".file-tree .tree-root")).toHaveLength(1);
    expect(
      document.querySelector(".file-tree .tree-root")?.getAttribute("title"),
    ).toBe("/welcome/app");
    await chooseFolder("/welcome");
    await click(".tree-root");
    await click('.file-tree [title="/welcome/README.md"]');
    await chooseFolder("/welcome/app");
    expect(selector.value).toBe("/welcome/app");
    await click('.document-tab [title="/welcome/README.md"]');
    expect(selector.value).toBe("/welcome");
    const key = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "p",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    await act(async () => {
      key();
    });
    await type('[aria-label="Search project files"]', "WelcomeController.php");
    await click('.quick-open-results [role="option"]');
    await waitFor(() => selector.value === "/welcome/app");
    expect(headerFolder.value).toBe("/welcome/app");
    expect(document.querySelectorAll(".file-tree .tree-root")).toHaveLength(1);
    expect(
      document.querySelector(".file-tree .tree-root")?.getAttribute("title"),
    ).toBe("/welcome/app");
    expect(document.querySelector(".file-actions > span")).toBeNull();
  });

  it("quick-opens a file without expanding its parent folders", async () => {
    await enterCode();
    await act(async () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "p",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await type('[aria-label="Search project files"]', "controller");
    const option = await waitFor(() =>
      document.querySelector<HTMLButtonElement>(
        '.quick-open-results [role="option"]',
      ),
    );
    expect(option.textContent).toContain("WelcomeController.php");
    await act(async () => {
      option.click();
    });
    const editor = await waitFor(() =>
      document.querySelector<HTMLTextAreaElement>("textarea"),
    );
    expect(editor.value).toContain("final class WelcomeController");
    expect(
      document.querySelector('[aria-label="Quick open file"][role="dialog"]'),
    ).toBeNull();
  });
  it("searches saved project text and jumps to the matching line", async () => {
    await enterCode();
    const search = await waitFor(() =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          ".explorer-tabs button",
        ),
      ].find((button) => button.textContent?.includes("Search")),
    );
    await act(async () => {
      search.click();
    });
    await type('[aria-label="Search text in project"]', "RETURN");
    const result = await waitFor(() =>
      document.querySelector<HTMLButtonElement>(".search-results button"),
    );
    expect(result.closest(".search-file-group")?.querySelector("h3")?.textContent).toContain("WelcomeController.php");
    await act(async () => {
      result.click();
    });
    const editor = await waitFor(() =>
      document.querySelector<HTMLTextAreaElement>("textarea"),
    );
    await waitFor(() => editor.selectionStart > 0);
    expect(editor.value.slice(editor.selectionStart)).toMatch(/^\s*return/);
    await click('[aria-label="Match case"]');
    await waitFor(
      () =>
        document.querySelector(".search-summary")?.textContent ===
        "0 matching lines",
    );
    expect(document.querySelectorAll(".search-results button")).toHaveLength(0);
  });
});

it("Cmd+2 opens the shared terminal over the Settings page", async () => {
  await enterCode();
  await click('[aria-label="Settings"]');
  expect(document.querySelector('[aria-label="Settings"][role="region"]')).not.toBeNull();
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", {key:"2",metaKey:true,bubbles:true,cancelable:true})));
  await waitFor(() => document.querySelector(".local-terminal-session"));
  expect(document.querySelector<HTMLElement>(".workspace-terminal-dock")?.style.display).toBe("flex");
  expect(document.querySelector('[aria-label="Settings"][role="region"]')).not.toBeNull();
});

it("opens global notes with Cmd+6 from Projects and preserves saved notes and drafts across sections", async () => {
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "7", metaKey: true, bubbles: true, cancelable: true })));
  await waitFor(() => document.querySelector('[aria-label="Global notes"]'));
  const newNote = [...document.querySelectorAll<HTMLButtonElement>(".notes-sidebar button")].find((button) => button.textContent?.includes("New note"))!;
  await act(async () => newNote.click());
  await type('[aria-label="Note title"]', "Global scratch");
  await type(".notes-editor textarea", "first line\nsecond line");
  expect(localStorage.getItem("octode-global-notes")).toBeNull();
  await click(".notes-main .primary-button");
  expect(JSON.parse(localStorage.getItem("octode-global-notes")!)[0].text).toBe("first line\nsecond line");
  await click('[aria-label="Workspace home"]');
  await enterCode();
  await click('[aria-label="Notes"]');
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.value).toBe("Global scratch");
  await type(".notes-editor textarea", "unsaved draft");
  await click('[aria-label="API"]');
  await click('[aria-label="Notes"]');
  expect(document.querySelector<HTMLTextAreaElement>(".notes-editor textarea")?.value).toBe("unsaved draft");
  expect(JSON.parse(localStorage.getItem("octode-global-notes")!)[0].text).toBe("first line\nsecond line");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true })));
  expect(JSON.parse(localStorage.getItem("octode-global-notes")!)[0].text).toBe("unsaved draft");
  const editorSettings = localStorage.getItem("octode-editor-settings");
  await click('[aria-label="Word wrap"]');
  expect(document.querySelector('[aria-label="Word wrap"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector<HTMLTextAreaElement>(".notes-editor textarea")?.style.whiteSpace).toBe("pre-wrap");
  expect(localStorage.getItem("octode-editor-settings")).toBe(editorSettings);
  await click('[aria-label="Find in note"]');
  await waitFor(() => document.querySelector('.notes-editor [aria-label="Find in file"]'));
});

it("opens a home-folder terminal from global Notes without a project and keeps it when switching to Projects", async () => {
  await click('[aria-label="Notes"]');
  await waitFor(() => !document.querySelector<HTMLButtonElement>('[aria-label="Local terminal"]')?.disabled);
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", metaKey: true, bubbles: true, cancelable: true })));
  await waitFor(() => document.querySelector(".preview-terminal"));
  const session = document.querySelector(".local-terminal-session");
  expect(document.querySelector('.terminal-card button[title="/home"]')).not.toBeNull();
  expect(document.querySelector<HTMLElement>(".workspace-terminal-dock")?.style.display).toBe("flex");
  await click('[aria-label="Workspace home"]');
  expect(document.querySelector(".dashboard")).not.toBeNull();
  expect(document.querySelector(".local-terminal-session")).toBe(session);
  await click('[aria-label="Notes"]');
  expect(document.querySelector(".local-terminal-session")).toBe(session);
  await click('[aria-label="Hide terminal"]');
  await click('[aria-label="Local terminal"]');
  expect(document.querySelector(".local-terminal-session")).toBe(session);
});

it("nests API folders, preserves descendants on deletion, filters ancestor paths and prevents cyclic moves", async () => {
  const request = { ...apiRequest(), name: "Nested request", folderId: "child" };
  const original = toolsBridge.loadTool;
  vi.spyOn(toolsBridge, "loadTool").mockImplementation(async (project, tool, fallback) => tool === "api" ? {
    ...apiDocument(), folders: [{ id: "parent", name: "Parent" }, { id: "child", name: "Child", parentId: "parent" }, { id: "other", name: "Other" }], requests: [request],
  } as any : original(project, tool, fallback));
  await enterCode(); await click('[aria-label="API"]');
  const group = (name: string) => document.querySelector<HTMLElement>(`[aria-label="Request folder ${name}"]`)!;
  await waitFor(() => group("Child"));
  expect(group("Child").style.marginLeft).toBe("14px");
  await click('[aria-label="Collapse folder Parent"]'); expect(group("Child")).toBeNull();
  await type('[aria-label="Search requests"]', "Nested request");
  expect(group("Parent")).not.toBeNull(); expect(group("Child").textContent).toContain("Nested request");
  await click('[aria-label="Clear request search"]');
  await click('[aria-label="Expand folder Parent"]');
  const drag = async (element: Element, type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { setData: vi.fn(), effectAllowed: "", dropEffect: "" } });
    await act(async () => element.dispatchEvent(event));
  };
  await drag(group("Parent").querySelector(".folder-heading")!, "dragstart");
  await drag(group("Child"), "drop");
  expect(group("Parent").style.marginLeft).toBe("0px"); expect(group("Child").style.marginLeft).toBe("14px");
  await drag(group("Child").querySelector(".folder-heading")!, "dragstart"); await drag(group("Other"), "drop");
  expect(group("Child").style.marginLeft).toBe("14px");
  await click('[aria-label="Collapse folder Other"]'); expect(group("Child")).toBeNull();
  await click('[aria-label="Expand folder Other"]');
  await act(async () => group("Other").querySelector<HTMLButtonElement>('.folder-delete')!.click());
  expect(group("Other")).toBeNull(); expect(group("Child").style.marginLeft).toBe("0px");
  expect(group("Child").textContent).toContain("Nested request");
  await click('[aria-label="New subfolder in Child"]');
  await type('[aria-label="Folder name"]', "Grandchild");
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="Folder name"]')!.blur());
  expect(group("Grandchild").style.marginLeft).toBe("14px");
});

it("moves API folders using mouse dragging, including into collapsed parents, and rejects descendant targets", async () => {
  const original = toolsBridge.loadTool;
  vi.spyOn(toolsBridge, "loadTool").mockImplementation(async (project, tool, fallback) => tool === "api" ? {
    ...apiDocument(), folders: [{ id: "one", name: "First" }, { id: "two", name: "Second" }, { id: "child", name: "Child", parentId: "one" }], requests: [],
  } as any : original(project, tool, fallback));
  await enterCode(); await click('[aria-label="API"]');
  const group = (name: string) => document.querySelector<HTMLElement>(`[aria-label="Request folder ${name}"]`)!;
  await waitFor(() => group("Child"));
  const previous = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  let target: Element | null = null;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
  const drag = async (from: string, to: Element) => {
    target = to;
    await act(async () => group(from).querySelector('.folder-name-button')!.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true, clientX: 20, clientY: 20 })));
    await act(async () => window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 })));
    await act(async () => window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 100, clientY: 100 })));
  };
  try {
    await click('[aria-label="Collapse folder Second"]');
    await drag("First", group("Second"));
    expect(group("First").style.marginLeft).toBe("14px");
    expect(group("Child").style.marginLeft).toBe("28px");
    await drag("Second", group("Child"));
    expect(group("Second").style.marginLeft).toBe("0px");
    expect(group("First").style.marginLeft).toBe("14px");
    await drag("First", document.querySelector('.api-request-heading')!);
    expect(group("First").style.marginLeft).toBe("0px");
    expect(group("Child").style.marginLeft).toBe("14px");
  } finally { if (previous) Object.defineProperty(document, "elementFromPoint", previous); else Reflect.deleteProperty(document, "elementFromPoint"); }
});

it("Cmd+S saves only the active explicit-save section, including Notes over a dirty tool", async () => {
  const save = vi.spyOn(toolsBridge, "saveTool");
  const pressSave = async (ctrl = false) => act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: !ctrl, ctrlKey: ctrl, bubbles: true, cancelable: true }));
  });
  await enterCode();
  await click('[aria-label="Servers"]');
  await click('[aria-label="Server Settings"]');
  await click('[aria-label="Servers workspace"] button[title="New server"]');
  await type('input[aria-label="Host"]', "save-shortcut.invalid");
  await click('[aria-label="API"]');
  await addApiItem("request");
  await pressSave();
  expect(save.mock.calls.map((call) => call[1])).toEqual(["api"]);
  await click('[aria-label="Database"]');
  await click('[aria-label="Database workspace"] button[title="New database"]');
  await pressSave(true);
  expect(save.mock.calls.map((call) => call[1])).toEqual(["api", "database"]);
  await click('[aria-label="Servers"]');
  await click('[aria-label="Notes"]');
  const newNote = [...document.querySelectorAll<HTMLButtonElement>(".notes-sidebar button")].find((button) => button.textContent?.includes("New note"))!;
  await act(async () => newNote.click());
  await type('[aria-label="Note title"]', "Shortcut QA");
  await type(".notes-editor textarea", "saved only by shortcut");
  await pressSave();
  expect(JSON.parse(localStorage.getItem("octode-global-notes")!)[0].text).toBe("saved only by shortcut");
  expect(save.mock.calls.map((call) => call[1])).toEqual(["api", "database"]);
  await click('[aria-label="Servers"]');
  await pressSave();
  expect(save.mock.calls.map((call) => call[1])).toEqual(["api", "database", "servers"]);
});


it("Replace import refuses unsaved Notes and parked API drafts before applying the backup", async () => {
  const appData = await import("./lib/appData");
  const apply = vi.spyOn(appData, "importAppData").mockResolvedValue(0);
  await enterCode();
  await click('[aria-label="API"]');
  await addApiItem("request");
  await click('[aria-label="Notes"]');
  const newNote = [...document.querySelectorAll<HTMLButtonElement>(".notes-sidebar button")].find((button) => button.textContent?.includes("New note"))!;
  await act(async () => newNote.click());
  await type('[aria-label="Note title"]', "Unsaved replacement guard");
  await click('[aria-label="Settings"]');
  const raw = JSON.stringify({ format: "octode-app-data", version: 1, projects: [], notes: [], preferences: {} });
  const input = await waitFor(() => document.querySelector<HTMLInputElement>('[aria-label="App data file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [{ name: "replacement.json", size: raw.length, text: async () => raw }] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await click('[role="combobox"][aria-label="Import mode"]');
  await click('[role="option"][data-index="1"]');
  const replace = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Import and replace")!;
  await act(async () => replace.click());
  expect(apply).not.toHaveBeenCalled();
  expect(document.querySelector('.settings-modal [role="alert"]')?.textContent).toContain("Save or discard unsaved Stickies, Notes");
  await click('[aria-label="Notes"]');
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.value).toBe("Unsaved replacement guard");
  await click('.notes-main .primary-button');
  await click('[aria-label="Code"]');
  await click('[aria-label="Settings"]');
  // The reviewed import stays local when navigating away and back.
  const nextReplace = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Import and replace")!;
  await act(async () => nextReplace.click());
  expect(apply).not.toHaveBeenCalled(); // API stays dirty even while Code is visible.
});

it("sorts API requests and folders by mouse drag and automatically persists the order", async () => {
  const a = { ...apiRequest(), name: "First request", folderId: "one" }, b = { ...apiRequest(), name: "Second request", folderId: "one" };
  const original = toolsBridge.loadTool;
  vi.spyOn(toolsBridge, "loadTool").mockImplementation(async (project, tool, fallback) => tool === "api" ? {
    ...apiDocument(), folders: [{ id: "one", name: "First" }, { id: "two", name: "Second" }], requests: [a, b],
  } as any : original(project, tool, fallback));
  const writer = vi.spyOn(toolsBridge, "saveTool");
  await enterCode(); await click('[aria-label="API"]');
  await waitFor(() => document.querySelector(`[data-request-id="${a.id}"]`));
  const previous = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  let target: Element | null = null;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
  const drag = async (source: Element, destination: Element) => {
    target = destination;
    await act(async () => source.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, clientX: 1, clientY: 1 })));
    await act(async () => window.dispatchEvent(new MouseEvent("mousemove", { clientX: 100, clientY: 39 })));
    await act(async () => window.dispatchEvent(new MouseEvent("mouseup", { clientX: 100, clientY: 39 })));
  };
  try {
    await drag(document.querySelector(`[data-request-id="${a.id}"]`)!, document.querySelector(`[data-request-id="${b.id}"]`)!);
    expect([...document.querySelectorAll('[data-request-folder="one"] .api-request-name')].map((item) => item.firstChild?.textContent)).toEqual(["Second request", "First request"]);
    const lastSaved = () => writer.mock.calls.filter((call) => call[1] === "api").at(-1)?.[2] as ReturnType<typeof apiDocument>;
    expect(lastSaved().requests.map((item) => item.id)).toEqual([b.id, a.id]);
    const first = document.querySelector('[data-request-folder="one"] > .folder-heading')!;
    const second = document.querySelector('[data-request-folder="two"] > .folder-heading')!;
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 40, height: 40 } as DOMRect);
    await drag(first, second);
    expect(lastSaved().folders.map((item) => item.id)).toEqual(["two", "one"]);
    expect([...document.querySelectorAll('.request-folder:not(.root-requests)')].map((item) => item.getAttribute("data-request-folder"))).toEqual(["two", "one"]);
  } finally { if (previous) Object.defineProperty(document, "elementFromPoint", previous); else Reflect.deleteProperty(document, "elementFromPoint"); }
});


it("navigates out of Settings by rail and shortcuts while retaining unsaved preferences", async () => {
  await enterCode();
  const open = async () => {
    await click('.rail [aria-label="Settings"]');
    await waitFor(() => document.querySelector('.settings-workspace'));
  };
  const press = async (key: string) => act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true }));
  });
  const settingsPage = () => document.querySelector<HTMLElement>('.settings-workspace')!;
  await open();
  expect(settingsPage().getAttribute("role")).toBe("region");
  expect(document.querySelector('[aria-label="Close settings"]')).toBeNull();
  expect(document.querySelector('.rail [aria-label="Settings"]')?.classList.contains("active")).toBe(true);
  expect(document.querySelector('.rail [aria-label="Code"]')?.classList.contains("active")).toBe(false);
  expect(document.querySelector<HTMLElement>('.code-container')?.style.display).toBe("none");
  await type('[aria-label="Editor font size"]', "19");
  await press("1");
  expect(settingsPage().style.display).toBe("none");
  expect(document.querySelector('.rail [aria-label="Code"]')?.classList.contains("active")).toBe(true);
  expect(localStorage.getItem("octode-editor-settings")).toBeNull();
  await open();
  expect(document.querySelector<HTMLInputElement>('[aria-label="Editor font size"]')?.value).toBe("19");
  await click('.rail [aria-label="API"]');
  expect(settingsPage().style.display).toBe("none");
  expect(document.querySelector('.rail [aria-label="API"]')?.classList.contains("active")).toBe(true);
  await open();
  await press("7");
  expect(settingsPage().style.display).toBe("none");
  expect(document.querySelector('.rail [aria-label="Notes"]')?.classList.contains("active")).toBe(true);
  await open();
  await press("s");
  expect(settingsPage().style.display).not.toBe("none");
  expect(JSON.parse(localStorage.getItem("octode-editor-settings")!).fontSize).toBe(19);
});

it("opens Stickies and Vault with Cmd/Ctrl+6/8 in rail order from home, projects and Settings", async () => {
  expect(Array.from(document.querySelectorAll('.rail-bottom > button')).slice(0, 3).map(button => button.getAttribute("aria-label"))).toEqual(["Stickies", "Notes", "Vault"]);
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }]) {
    await click('[aria-label="Notes"]');
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "6", ...modifiers, bubbles: true, cancelable: true })));
    await waitFor(() => document.querySelector('.stickies-workspace'));
    expect(document.querySelector('.stickies-workspace')).not.toBeNull();
    expect(document.querySelector('.rail [aria-label="Stickies"]')?.classList.contains("active")).toBe(true);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "8", ...modifiers, bubbles: true, cancelable: true })));
    expect(document.querySelector('.main-workspace')?.classList.contains("vault-open")).toBe(true);
    expect(document.querySelector('.rail [aria-label="Vault"]')?.classList.contains("active")).toBe(true);
  }
  await enterCode();
  await click('.rail [aria-label="Settings"]');
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "6", metaKey: true, bubbles: true, cancelable: true })));
  expect(document.querySelector('.main-workspace')?.classList.contains("stickies-open")).toBe(true);
  expect(document.querySelector('.rail [aria-label="Stickies"]')?.classList.contains("active")).toBe(true);
  await click('.rail [aria-label="Settings"]');
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "8", metaKey: true, bubbles: true, cancelable: true })));
  expect(document.querySelector('.main-workspace')?.classList.contains("vault-open")).toBe(true);
});

it("switches Stickies to a persistent compact list while retaining edits, tags, ordering and board widths", async () => {
  await click('[aria-label="Stickies"]');
  await click('[aria-label="Add sticky note"]');
  await type('.sticky-heading input', 'First');
  await type('.sticky-row [contenteditable]', 'Keep my task');
  const editor = document.querySelector('.sticky-row [contenteditable]');
  await click('.stickies-actions button[aria-pressed]');
  expect(document.querySelector('.stickies-list-view')).not.toBeNull();
  expect(document.querySelector('.sticky-row [contenteditable]')).toBe(editor);
  await click('.sticky-tag');
  await click('[role="option"][data-index="1"]');
  await click('[aria-label="Add sticky note"]');
  await type('.sticky-card:last-child .sticky-heading input', 'Second');
  await act(async () => document.querySelector('[aria-label="Move Second"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
  expect(Array.from(document.querySelectorAll('.stickies-list-tabs [role="tab"] > span:nth-child(2)')).map(tab => tab.textContent)).toEqual(['Second', 'First']);
  expect(document.querySelectorAll('.sticky-card:not([hidden])')).toHaveLength(1);
  await click('.stickies-list-tabs [role="tab"]:last-child');
  expect(document.querySelector<HTMLElement>('.sticky-card:not([hidden]) [contenteditable]')?.textContent).toBe('Keep my task');
  await act(async () => document.querySelector('[aria-label="Resize First"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  await click('[aria-label="Notes"]');
  await click('[aria-label="Stickies"]');
  expect(document.querySelector('.stickies-list-view')).not.toBeNull();
  expect(localStorage.getItem('octode-stickies-list-width')).toBe('820');
  await click('.stickies-actions button[aria-pressed]');
  expect(document.querySelector('.stickies-list-view')).toBeNull();
  expect(document.querySelector<HTMLElement>('.sticky-card:last-child [contenteditable]')?.textContent).toBe('Keep my task');
  expect(document.querySelector('.sticky-card:last-child .sticky-tag')?.textContent).toContain('Testing');
  expect((document.querySelector('.sticky-card:last-child') as HTMLElement).style.getPropertyValue('--sticky-width')).toBe('370px');
});

it("keeps Stickies global, autosaves lists, supports nesting and hides closed items", async () => {
  await click('[aria-label="Stickies"]');
  await click('[aria-label="Add sticky note"]');
  await type('.sticky-heading input', 'Release checklist');
  await type('.sticky-row [contenteditable]', 'Ship it');
  await click('.sticky-add-item');
  const rows = document.querySelectorAll('.sticky-row');
  await act(async () => rows[1].querySelector('[contenteditable]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
  expect((rows[1].querySelector('.sticky-item-main') as HTMLElement).style.paddingLeft).toBe('18px');
  await click('.sticky-row .sticky-tag');
  await click('[role="option"][data-index="3"]');
  // A closed parent stays visible as context for its open child.
  expect(document.querySelectorAll('.sticky-row')).toHaveLength(2);
  await click('.sticky-row:nth-child(2) .sticky-tag');
  await click('[role="option"][data-index="3"]');
  expect(document.querySelectorAll('.sticky-row')).toHaveLength(0);
  await click('.sticky-footer input');
  expect(document.querySelectorAll('.sticky-row')).toHaveLength(2);
  await click('[aria-label="Edit sticky tags"]');
  await click('.stickies-tags-dialog > button');
  await type('.stickies-tag-editor:last-of-type input:not([type=color])', 'Blocked');
  await click('[aria-label="Close tag editor"]');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
  const saved = JSON.parse(localStorage.getItem('octode-preview-stickies')!);
  expect(saved.notes[0].title).toBe('Release checklist');
  expect(saved.notes[0].items[1].depth).toBe(1);
  expect(saved.tags.at(-1).name).toBe('Blocked');
  await click('[aria-label="Notes"]');
  await click('[aria-label="Stickies"]');
  expect(document.querySelector('.sticky-heading h3')!.textContent).toBe('Release checklist');
  await act(async () => document.querySelector('[aria-label="Resize Release checklist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect((document.querySelector('.sticky-card') as HTMLElement).style.getPropertyValue('--sticky-width')).toBe('390px');
  await click('[aria-label="Edit note"]');
  expect(document.querySelector('.sticky-colors')).not.toBeNull();
  await click('[aria-label="Finish editing note"]');
  expect(document.querySelector('.sticky-colors')).toBeNull();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
  expect(JSON.parse(localStorage.getItem('octode-preview-stickies')!).notes[0].width).toBe(390);
  await click('[aria-label="Notes"]');
  await click('[aria-label="Stickies"]');
  expect((document.querySelector('.sticky-card') as HTMLElement).style.getPropertyValue('--sticky-width')).toBe('390px');
  for (let i = 0; i < 3; i++) await act(async () => document.querySelector('[aria-label="Resize Release checklist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  expect((document.querySelector('.sticky-card') as HTMLElement).style.getPropertyValue('--sticky-width')).toBe('370px');
});


it("remembers pinned tab order, keeps dragging inside groups and drops missing pins on reopen", async () => {
  const paths = ["/welcome/a.ts", "/welcome/b.ts", "/welcome/c.ts", "/welcome/missing.ts"];
  vi.spyOn(bridge, "readFile").mockImplementation(async (_project, path) => {
    if (path === paths[3]) throw new Error("File is unavailable");
    return "// fixture";
  });
  vi.spyOn(bridge, "loadSession").mockResolvedValue({ version: 1, tool: "code", openFiles: paths, pinnedFiles: [paths[3]], activeFile: paths[0], activeRoot: "/welcome", terminalVisible: false });
  const save = vi.spyOn(bridge, "saveSession").mockResolvedValue();
  await enterCode();
  const order = () => Array.from(document.querySelectorAll<HTMLElement>(".document-tab")).map(tab => tab.dataset.reorderTab);
  await waitFor(() => order().length === 3);
  const pin = async (path: string) => {
    await act(async () => document.querySelector(`.document-tab [title="${path}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    expect(document.querySelector('[role="menuitem"]')?.textContent).toBe("Pin File");
    await act(async () => (document.querySelector('[role="menuitem"]') as HTMLButtonElement).click());
  };
  await pin(paths[1]);
  await pin(paths[2]);
  expect(order()).toEqual([paths[1], paths[2], paths[0]]);
  const drag = async (source: string, target: string) => {
    const from = document.querySelector<HTMLElement>(`[data-reorder-tab="${source}"]`)!;
    const to = document.querySelector<HTMLElement>(`[data-reorder-tab="${target}"]`)!;
    const point = vi.spyOn(document, "elementFromPoint").mockReturnValue(to);
    await act(async () => {
      from.querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 10, bubbles: true }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: -10, bubbles: true }));
      window.dispatchEvent(new MouseEvent("mouseup", { clientX: -10, bubbles: true }));
    });
    point.mockRestore();
  };
  // jsdom has no hit testing; provide the same API the native WebView uses.
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null });
  await drag(paths[2], paths[1]);
  expect(order()).toEqual([paths[2], paths[1], paths[0]]);
  await drag(paths[0], paths[2]);
  expect(order()).toEqual([paths[2], paths[1], paths[0]]);
  await waitFor(() => save.mock.calls.at(-1)?.[1].pinnedFiles?.join() === [paths[2], paths[1]].join());
  const saved = save.mock.calls.at(-1)![1];
  await act(async () => root.unmount());
  vi.mocked(bridge.loadSession).mockResolvedValue(saved);
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<App />));
  await enterCode();
  await waitFor(() => document.querySelectorAll(".document-tab.pinned").length === 2);
  expect(order()).toEqual([paths[2], paths[1], paths[0]]);
  await click('[aria-label="Unpin c.ts"]');
  expect(order()).toEqual([paths[1], paths[2], paths[0]]);
  expect(document.querySelector('[aria-label="Close c.ts"]')).not.toBeNull();
});


it("does not rerender the file tree on further typing in an already-dirty file", async () => {
  const tree = vi.spyOn(fileTreeChanges, "useFileTreeChanges");
  await enterCode();
  await click('.file-tree button[title$="README.md"]');
  await type("textarea", "# First dirty version\n");
  const rendered = tree.mock.calls.length;
  await type("textarea", "# More typing in the same dirty file\n");
  expect(tree.mock.calls.length).toBe(rendered);
  expect(document.querySelector<HTMLTextAreaElement>("textarea")?.value).toContain("More typing");
});
