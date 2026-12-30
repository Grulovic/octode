// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import TerminalPanel from "./TerminalPanel";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
async function chooseFolder(host: HTMLElement, label: string, name: string) {
  await act(async () => host.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`)!.click());
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((item) => item.textContent === name)!;
  expect(option).toBeTruthy();
  await act(async () => option.click());
}

it("middle-click closes only its terminal and respects cancellation", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await act(async () =>
      root.render(
        <TerminalPanel
          project={{ id: "p", name: "P", roots: ["/project"], updatedAt: 0 }}
          initialRoot="/project"
          visible
          onError={() => {}}
          onHide={() => {}}
        />,
      ),
    );
    await chooseFolder(host, "New terminal", "project");
    const tabs = () =>
      host.querySelectorAll<HTMLElement>(".terminal-card");
    expect(tabs()).toHaveLength(2);
    await act(async () =>
      tabs()[0].querySelector(".terminal-card-header")!.dispatchEvent(
        new MouseEvent("auxclick", {
          button: 1,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(tabs()).toHaveLength(2);
    confirm.mockReturnValue(true);
    await act(async () =>
      tabs()[0].querySelector(".terminal-card-header")!.dispatchEvent(
        new MouseEvent("mouseup", {
          button: 1,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(tabs()).toHaveLength(1);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(tabs()[0].classList.contains("selected")).toBe(true);
    expect(
      host.querySelector('[aria-label="Resize local terminal"]'),
    ).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    confirm.mockRestore();
  }
});
it("Cmd+W closes the focused terminal tab only after confirmation", async () => {
  const { installCloseTabShortcut } = await import("../lib/closeTab");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const time = vi.spyOn(performance, "now").mockReturnValue(2_000_000);
  const stop = installCloseTabShortcut();
  try {
    await act(async () =>
      root.render(
        <TerminalPanel
          project={{ id: "p", name: "P", roots: ["/project"], updatedAt: 0 }}
          initialRoot="/project"
          visible
          onError={() => {}}
          onHide={() => {}}
        />,
      ),
    );
    host
      .querySelector<HTMLButtonElement>(".terminal-card-title")!
      .focus();
    const close = async () =>
      act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "w",
            metaKey: true,
            cancelable: true,
          }),
        );
      });
    await close();
    expect(host.querySelectorAll(".terminal-card")).toHaveLength(1);
    expect(confirm).toHaveBeenCalledOnce();
    confirm.mockReturnValue(true);
    time.mockReturnValue(2_001_000);
    await close();
    expect(host.querySelectorAll(".terminal-card")).toHaveLength(0);
    expect(host.querySelector(".terminal-panel")).not.toBeNull();
  } finally {
    stop();
    await act(async () => root.unmount());
    host.remove();
    confirm.mockRestore();
    time.mockRestore();
  }
});

it("launches in a fresh tab once per request beyond six sessions and rejects unavailable roots", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host),
    onError = vi.fn(),
    handled = vi.fn();
  const project = {
    id: "launch",
    name: "Launch",
    roots: ["/api", "/frontend"],
    updatedAt: 0,
  };
  const render = (id: number, path = "/frontend") =>
    root.render(
      <TerminalPanel
        project={project}
        initialRoot="/api"
        visible
        onHide={() => {}}
        onError={onError}
        launchRequest={{ id, root: path, command: "codex --resume" }}
        onLaunchHandled={handled}
      />,
    );
  const tabs = () => host.querySelectorAll(".terminal-card");
  try {
    await act(async () => render(1));
    expect(tabs()).toHaveLength(2);
    expect(tabs()[0].querySelector(".terminal-tab-label")?.textContent).toBe("api 1");
    expect(tabs()[1].classList.contains("selected")).toBe(true);
    expect(tabs()[1].querySelector("button")?.title).toBe("/frontend");
    expect(handled).toHaveBeenCalledExactlyOnceWith(1);
    await act(async () => render(1));
    expect(tabs()).toHaveLength(2);
    await act(async () => render(2, "/unregistered"));
    expect(tabs()).toHaveLength(2);
    expect(onError).toHaveBeenLastCalledWith(
      expect.stringContaining("available project folder"),
    );
    for (let id = 3; id <= 6; id++) await act(async () => render(id));
    expect(tabs()).toHaveLength(6);
    await act(async () => render(7));
    expect(tabs()).toHaveLength(7);
    expect(tabs()[6].classList.contains("selected")).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
    expect(handled).toHaveBeenLastCalledWith(7);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("Cmd/Ctrl+T opens plain tabs beyond six sessions only in the focused visible terminal", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const outside = document.createElement("input");
  document.body.append(outside);
  const root = createRoot(host),
    onError = vi.fn();
  const project = {
    id: "shortcut",
    name: "Shortcut",
    roots: ["/api", "/frontend"],
    updatedAt: 0,
  };
  const render = (visible = true) =>
    root.render(
      <TerminalPanel
        project={project}
        initialRoot="/api"
        visible={visible}
        onError={onError}
        onHide={() => {}}
      />,
    );
  const tabs = () => host.querySelectorAll(".terminal-card");
  const focus = () =>
    host
      .querySelector<HTMLButtonElement>(".terminal-card-title")!
      .focus();
  const key = async (extra: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "t",
      metaKey: true,
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    await act(async () => window.dispatchEvent(event));
    return event;
  };
  try {
    await act(async () => render());
    outside.focus();
    expect((await key()).defaultPrevented).toBe(false);
    expect(tabs()).toHaveLength(1);
    focus();
    expect((await key()).defaultPrevented).toBe(true);
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1].querySelector("button")?.title).toBe("/api");
    expect(tabs()[1].classList.contains("selected")).toBe(true);
    await key({ repeat: true });
    await key({ shiftKey: true });
    expect(tabs()).toHaveLength(2);
    await key({ metaKey: false, ctrlKey: true });
    expect(tabs()).toHaveLength(3);
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    await key();
    expect(tabs()).toHaveLength(3);
    modal.remove();
    await act(async () => render(false));
    await key();
    expect(tabs()).toHaveLength(3);
    await act(async () => render());
    focus();
    for (let i = 0; i < 4; i++) await key();
    expect(tabs()).toHaveLength(7);
    expect(onError).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Launch command:");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    outside.remove();
  }
});

it("Cmd+T creates the first session from an empty pane without needing an existing tab to focus", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const outside = document.createElement("input");
  document.body.append(outside);
  const root = createRoot(host),
    confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const project = {
    id: "empty",
    name: "Empty",
    roots: ["/project"],
    updatedAt: 0,
  };
  const render = (visible = true) =>
    root.render(
      <TerminalPanel
        project={project}
        initialRoot="/project"
        visible={visible}
        onError={() => {}}
        onHide={() => {}}
      />,
    );
  const count = () =>
    host.querySelectorAll(".terminal-card").length;
  const key = async () => {
    const event = new KeyboardEvent("keydown", {
      key: "t",
      metaKey: true,
      cancelable: true,
    });
    await act(async () => window.dispatchEvent(event));
    return event;
  };
  try {
    await act(async () => render());
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Close terminal 1"]')!
        .click(),
    );
    expect(count()).toBe(0);
    expect(document.activeElement).toBe(host.querySelector(".terminal-panel"));
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.append(modal);
    expect((await key()).defaultPrevented).toBe(false);
    expect(count()).toBe(0);
    modal.remove();
    await act(async () => render(false));
    expect((await key()).defaultPrevented).toBe(false);
    expect(count()).toBe(0);
    await act(async () => render());
    outside.focus();
    expect((await key()).defaultPrevented).toBe(true);
    expect(count()).toBe(1);
    expect(
      host
        .querySelector(".terminal-card")
        ?.classList.contains("selected"),
    ).toBe(true);
  } finally {
    await act(async () => root.unmount());
    confirm.mockRestore();
    host.remove();
    outside.remove();
  }
});

it("AI star offers folders and launches the current configured command on selection", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const key = "octode-editor-settings", previous = localStorage.getItem(key);
  try {
    localStorage.setItem(key, JSON.stringify({ version: 1, terminalCommand: "codex --resume" }));
    await act(async () => root.render(<TerminalPanel project={{ id: "ai", name: "AI", roots: ["/api", "/frontend"], updatedAt: 0 }} initialRoot="/api" visible onError={() => {}} onHide={() => {}} />));
    const tabs = () => host.querySelectorAll(".terminal-card");
    const star = host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="New AI terminal"]')!;
    await act(async () => star.click()); expect(tabs()).toHaveLength(1);
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((item) => item.textContent === "frontend")!;
    await act(async () => option.click());
    expect(tabs()).toHaveLength(2); expect(tabs()[1].classList.contains("selected")).toBe(true);
    expect(tabs()[1].querySelector("button")?.title).toBe("/frontend");
    expect(host.textContent).toContain("codex --resume");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    localStorage.setItem(key, JSON.stringify({ version: 1, terminalCommand: "claude" }));
    await chooseFolder(host, "New AI terminal", "api");
    expect(tabs()).toHaveLength(3); expect(host.textContent).toContain("claude");
    for (let count = 0; count < 4; count++) await chooseFolder(host, "New AI terminal", "api");
    expect(tabs()).toHaveLength(7); expect(star.disabled).toBe(false);
  } finally {
    if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
    await act(async () => root.unmount()); host.remove();
  }
});

it("renames a terminal without replacing the session and cancels an edit with Escape", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TerminalPanel project={{ id: "p", name: "P", roots: ["/project"], updatedAt: 0 }} initialRoot="/project" visible onError={() => {}} onHide={() => {}} />));
    const session = host.querySelector(".local-terminal-session");
    const label = () => host.querySelector(".terminal-tab-label");
    const rename = async (name: string, key: string) => {
      await act(async () => label()!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      const input = host.querySelector<HTMLInputElement>(".terminal-tab-rename")!;
      expect(document.activeElement).toBe(input);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    };
    await rename(" Dev server ", "Enter");
    expect(label()?.textContent).toBe("Dev server");
    await rename("Discard this edit", "Escape");
    expect(label()?.textContent).toBe("Dev server");
    await rename("", "Enter");
    expect(label()?.textContent).toBe("project 1");
    expect(host.querySelector(".local-terminal-session")).toBe(session);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("plus launches in the chosen folder and Cmd+T always follows the active Code folder", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const project = { id: "folders", name: "Folders", roots: ["/api", "/frontend"], updatedAt: 0 };
  const render = (folder: string) => root.render(<TerminalPanel project={project} initialRoot={folder} visible onError={() => {}} onHide={() => {}} />);
  const tabs = () => host.querySelectorAll(".terminal-card");
  const shortcut = async () => {
    host.querySelector<HTMLButtonElement>(".terminal-card-title")!.focus();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", metaKey: true, cancelable: true, bubbles: true })));
  };
  try {
    await act(async () => render("/api"));
    const plus = host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="New terminal"]')!;
    await act(async () => plus.click()); expect(tabs()).toHaveLength(1);
    await act(async () => plus.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(tabs()).toHaveLength(1); expect(document.querySelector('[role="listbox"]')).toBeNull();
    await chooseFolder(host, "New terminal", "frontend");
    expect(tabs()[1].querySelector("button")?.title).toBe("/frontend");
    await shortcut(); expect(tabs()[2].querySelector("button")?.title).toBe("/api");
    await act(async () => render("/frontend"));
    await shortcut(); expect(tabs()[3].querySelector("button")?.title).toBe("/frontend");
    expect(tabs()[0].querySelector("button")?.title).toBe("/api");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("uses command text as the dropdown title when its optional name is blank", async () => {
  const { saveSettings, loadSettings } = await import("../lib/settings");
  localStorage.clear();
  saveSettings({ ...loadSettings(), terminalCommands: [{ id: "pwd", name: null, command: "pwd" }, { id: "dev", name: "Dev server", command: "npm run dev" }] });
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  try {
    await act(async () => root.render(<TerminalPanel project={{ id: "p", name: "P", roots: ["/project"], updatedAt: 0 }} initialRoot="/project" visible onError={() => {}} onHide={() => {}} />));
    await act(async () => host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Run saved command"]')!.click());
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["pwd", "Dev servernpm run dev"]);
    expect(options[0].querySelector("small")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear();
  }
});

it("launches saved commands in named new terminals using the active Code folder, even with no sessions", async () => {
  const { saveSettings, loadSettings } = await import("../lib/settings");
  localStorage.clear();
  saveSettings({ ...loadSettings(), terminalCommands: [{ id: "pwd", name: null, command: "pwd" }, { id: "dev", name: "Dev server", command: "npm run dev" }] });
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const project = { id: "p", name: "P", roots: ["/api", "/frontend"], updatedAt: 0 };
  const render = (folder: string) => root.render(<TerminalPanel project={project} initialRoot={folder} visible onError={() => {}} onHide={() => {}} />);
  const tabs = () => [...host.querySelectorAll<HTMLElement>(".terminal-card")];
  const chooseCommand = async (label: string, folder?: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Run saved command in new terminal"]')!.click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["api", "frontend", "pwd", "Dev servernpm run dev"]);
    expect(options[1].querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(document.querySelector('[role="listbox"] [role="separator"]')?.nextElementSibling).toBe(options[2]);
    if (folder) {
      const count = tabs().length;
      await act(async () => options.find((option) => option.textContent === folder)!.click());
      expect(document.querySelector('[role="listbox"]')).not.toBeNull();
      expect(tabs()).toHaveLength(count);
      expect(options.find((option) => option.textContent === folder)!.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
      expect(document.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(1);
    }
    await act(async () => options.find((option) => option.textContent === label)!.click());
  };
  try {
    await act(async () => render("/api"));
    await act(async () => render("/frontend"));
    await chooseCommand("Dev servernpm run dev");
    expect(tabs()).toHaveLength(2);
    expect(tabs()[0].querySelector(".terminal-tab-label")?.textContent).toBe("api 1");
    expect(tabs()[1].classList.contains("selected")).toBe(true);
    expect(tabs()[1].querySelector(".terminal-tab-label")?.textContent).toBe("Dev server / frontend");
    expect(tabs()[1].querySelector("button")?.title).toBe("Dev server / frontend\n/frontend");
    expect(host.querySelectorAll(".local-terminal-session")[1].textContent).toContain("npm run dev");
    for (const number of [1, 2]) await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="Close terminal ${number}"]`)!.click());
    expect(tabs()).toHaveLength(0);
    await chooseCommand("pwd");
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].querySelector(".terminal-tab-label")?.textContent).toBe("pwd / frontend");
    expect(host.querySelector(".local-terminal-session")?.textContent).toContain("pwd");
    await chooseCommand("pwd", "api");
    expect(tabs()[1].querySelector(".terminal-tab-label")?.textContent).toBe("pwd / api");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    await chooseCommand("pwd");
    expect(tabs()[2].querySelector(".terminal-tab-label")?.textContent).toBe("pwd / frontend");
  } finally {
    confirm.mockRestore();
    await act(async () => root.unmount());
    host.remove(); localStorage.clear();
  }
});

it("keeps terminal numbers attached to their sessions after dragging and closing tabs", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const original = document.elementFromPoint;
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    await act(async () => root.render(<TerminalPanel project={{ id: "p", name: "P", roots: ["/project"], updatedAt: 0 }} initialRoot="/project" visible onError={() => {}} onHide={() => {}} />));
    await chooseFolder(host, "New terminal", "project");
    const tabs = () => [...host.querySelectorAll<HTMLElement>(".terminal-card")];
    const labels = () => tabs().map((tab) => tab.querySelector(".terminal-tab-label")!.textContent!.trim());
    const [first, second] = tabs();
    const session = first.querySelector(".local-terminal-session");
    document.elementFromPoint = () => second;
    second.getBoundingClientRect = () => new DOMRect(0, 0, 500, 300);
    const title = first.querySelector("button")!;
    title.setPointerCapture = vi.fn();
    const pointer = (type: string, x: number, y: number) =>
      title.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
    await act(async () => pointer("pointerdown", 0, 0));
    await act(async () => pointer("pointermove", 250, 299));
    expect(host.querySelector(".terminal-dock-preview")).not.toBeNull();
    await act(async () => pointer("pointerup", 250, 299));
    expect(host.querySelector("[aria-orientation=horizontal]")).not.toBeNull();
    expect(first.querySelector(".local-terminal-session")).toBe(session);
    const press = async (el: Element, name: string) => act(async () =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click());
    await press(first, "Minimize terminal");
    expect(first.style.display).toBe("none");
    await press(host, "Expand terminal");
    await press(first, "Maximize terminal");
    expect(second.style.display).toBe("none");
    expect(host.querySelector(".terminal-card-shelf .terminal-tab-label")?.textContent).toBe("project 2");
    await act(async () => host.querySelector<HTMLButtonElement>(".terminal-card-shelf .terminal-card-title")!.click());
    expect(first.style.display).toBe("none");
    expect(second.style.display).not.toBe("none");
    await press(second, "Restore layout");
    expect(second.classList.contains("selected")).toBe(true);
    expect(first.style.display).not.toBe("none");
    expect(host.querySelector("[aria-orientation=horizontal]")).not.toBeNull();
    expect(second.style.display).not.toBe("none");
    expect(first.querySelector(".local-terminal-session")).toBe(session);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close terminal 1"]')!.click());
    expect(labels()).toEqual(["project 2"]);
    await chooseFolder(host, "New terminal", "project");
    expect(labels()).toEqual(["project 2", "project 3"]);
  } finally {
    document.elementFromPoint = original;
    confirm.mockRestore();
    await act(async () => root.unmount()); host.remove();
  }
});
