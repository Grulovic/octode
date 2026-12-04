// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), write: vi.fn(), focus: vi.fn() }));
vi.mock("../lib/bridge", () => ({ desktop: true }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  Channel: class {
    onmessage: unknown;
  },
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: any;
    constructor(options: any) { this.options = options; }
    registerLinkProvider() { return { dispose() {} }; }
    rows = 24;
    cols = 80;
    loadAddon() {}
    open() {}
    focus() { mocks.focus(); }
    dispose() {}
    writeln() {}
    write(data: Uint8Array, done: () => void) { mocks.write(data, done); }
    data?: (value: string) => void;
    onData(callback: (value: string) => void) {
      this.data = callback;
      return { dispose() {} };
    }
    paste(value: string) {
      this.data?.(value);
    }
    onResize() {
      return { dispose() {} };
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
import LocalTerminal from "./LocalTerminal";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let resolveSession: (id: string) => void;
let rejectSession: (error: Error) => void;
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  mocks.write.mockReset();
  mocks.focus.mockReset();
  mocks.invoke.mockReset().mockImplementation((command: string) =>
    command === "terminal_create"
      ? new Promise<string>((resolve, reject) => {
          resolveSession = resolve;
          rejectSession = reject;
        })
      : Promise.resolve(),
  );
});
afterEach(() => vi.unstubAllGlobals());
it("sends the command only after its new PTY is ready and never again on visibility or command changes", async () => {
  const host = document.createElement("div"),
    root = createRoot(host),
    error = vi.fn();
  const project = { id: "p", name: "P", roots: ["/api"], updatedAt: 0 };
  const render = (visible: boolean, command = "codex") =>
    root.render(
      <LocalTerminal
        project={project}
        root="/api"
        visible={visible}
        startupCommand={command}
        onError={error}
      />,
    );
  try {
    await act(async () => render(true));
    expect(mocks.invoke.mock.calls.map(([command]) => command)).toEqual([
      "terminal_create",
    ]);
    await act(async () => resolveSession("new-session"));
    expect(mocks.invoke).toHaveBeenCalledWith("terminal_write", {
      id: "new-session",
      data: "codex\r",
    });
    await act(async () => render(false));
    await act(async () => render(true, "different command"));
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === "terminal_write",
      ),
    ).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
it("closes a late-created session without launching if its tab was already unmounted", async () => {
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <LocalTerminal
        project={{ id: "p", name: "P", roots: ["/api"], updatedAt: 0 }}
        root="/api"
        visible
        startupCommand="codex"
        onError={() => {}}
      />,
    ),
  );
  await act(async () => root.unmount());
  await act(async () => resolveSession("late"));
  expect(mocks.invoke).toHaveBeenCalledWith("terminal_close", { id: "late" });
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "terminal_write"),
  ).toBe(false);
});
it("reports shell creation failure without writing the launch command", async () => {
  const root = createRoot(document.createElement("div")),
    error = vi.fn();
  try {
    await act(async () =>
      root.render(
        <LocalTerminal
          project={{ id: "p", name: "P", roots: ["/api"], updatedAt: 0 }}
          root="/api"
          visible
          startupCommand="codex"
          onError={error}
        />,
      ),
    );
    await act(async () => rejectSession(new Error("Shell unavailable")));
    expect(error).toHaveBeenCalledWith("Error: Shell unavailable");
    expect(
      mocks.invoke.mock.calls.some(([command]) => command === "terminal_write"),
    ).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("drops a file path into the live PTY as a quoted paste without Enter", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host),
    onError = vi.fn();
  try {
    await act(async () =>
      root.render(
        <LocalTerminal
          project={{
            id: "drop",
            name: "Drop",
            roots: ["/project"],
            updatedAt: 0,
          }}
          root="/project"
          visible
          onError={onError}
        />,
      ),
    );
    await act(async () => resolveSession("drop-session"));
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        types: ["application/x-octode-paths"],
        getData: () => JSON.stringify(["/project/a b.php"]),
      },
    });
    await act(async () =>
      host.querySelector(".terminal-mount")!.dispatchEvent(event),
    );
    expect(mocks.invoke).toHaveBeenCalledWith("terminal_write", {
      id: "drop-session",
      data: "'/project/a b.php' ",
    });
    expect(onError).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("starts a home terminal without a project ID while keeping project requests scoped", async () => {
  const { HOME_TERMINAL_ID } = await import("../lib/terminalHome");
  const host = document.createElement("div"), root = createRoot(host);
  try {
    await act(async () => root.render(<LocalTerminal project={{ id: HOME_TERMINAL_ID, name: "Home", roots: ["/home/user"], updatedAt: 0 }} root="/home/user" visible onError={vi.fn()} />));
    expect(mocks.invoke).toHaveBeenCalledWith("terminal_create", expect.objectContaining({ request: expect.objectContaining({ projectId: null, root: "/home/user" }) }));
    await act(async () => resolveSession("home-session"));
  } finally { await act(async () => root.unmount()); }
});

it("runs saved commands in the existing session, rejects commands before connection and after exit", async () => {
  const host = document.createElement("div"), root = createRoot(host), error = vi.fn();
  const ref = { current: null as import("./LocalTerminal").TerminalHandle | null };
  try {
    await act(async () => root.render(<LocalTerminal ref={ref} project={{ id: "p", name: "P", roots: ["/api"], updatedAt: 0 }} root="/api" visible onError={error} />));
    await act(async () => ref.current!.runCommand("pwd"));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("connected terminal"));
    expect(mocks.invoke.mock.calls.filter(([name]) => name === "terminal_write")).toHaveLength(0);
    await act(async () => resolveSession("existing-shell"));
    await act(async () => { ref.current!.runCommand("pwd"); ref.current!.runCommand("echo done"); });
    expect(mocks.invoke.mock.calls.filter(([name]) => name === "terminal_create")).toHaveLength(1);
    expect(mocks.invoke.mock.calls.filter(([name]) => name === "terminal_write").map(([, args]) => args)).toEqual([
      { id: "existing-shell", data: "\x15pwd\r" }, { id: "existing-shell", data: "\x15echo done\r" },
    ]);
    await act(async () => ref.current!.runCommand("pwd\nexit"));
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining("single-line"));
    const create = mocks.invoke.mock.calls.find(([name]) => name === "terminal_create")!;
    await act(async () => create[1].output.onmessage(new Uint8Array([1, ...new TextEncoder().encode("exited")]).buffer));
    await act(async () => ref.current!.runCommand("pwd"));
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining("connected terminal"));
    expect(mocks.invoke.mock.calls.filter(([name]) => name === "terminal_write")).toHaveLength(2);
  } finally { await act(async () => root.unmount()); }
});

it("acknowledges raw output only after xterm consumes it, without counting the frame tag", async () => {
  const host = document.createElement("div"), root = createRoot(host);
  try {
    await act(async () => root.render(<LocalTerminal project={{ id: "p", name: "P", roots: ["/api"], updatedAt: 0 }} root="/api" visible onError={() => {}} />));
    await act(async () => resolveSession("raw-session"));
    const create = mocks.invoke.mock.calls.find(([command]) => command === "terminal_create")!;
    const frame = new Uint8Array([0, 0xe2, 0x82, 0xac, 0, 255]).buffer;
    await act(async () => create[1].output.onmessage(frame));
    const [bytes, consumed] = mocks.write.mock.calls[0];
    expect(bytes.buffer).toBe(frame);
    expect([...bytes]).toEqual([0xe2, 0x82, 0xac, 0, 255]);
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "terminal_ack")).toHaveLength(0);
    await act(async () => consumed());
    expect(mocks.invoke).toHaveBeenCalledWith("terminal_ack", { id: "raw-session", bytes: 5 });
  } finally { await act(async () => root.unmount()); }
});

it("does not steal focus when a hidden terminal finishes starting", async () => {
  const root = createRoot(document.createElement("div"));
  const render = (visible: boolean) => root.render(<LocalTerminal
    project={{ id: "p", name: "P", roots: ["/api"], updatedAt: 0 }}
    root="/api" visible={visible} onError={() => {}} />);
  try {
    await act(async () => render(true));
    await act(async () => render(false));
    await act(async () => resolveSession("hidden-shell"));
    expect(mocks.focus).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
