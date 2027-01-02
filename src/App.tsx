import Modal from "./components/Modal";
import ProjectRootList from "./components/ProjectRootList";
import CloneRepositoryDialog from "./components/CloneRepositoryDialog";
import { useEventCallback } from "./hooks/useEventCallback";
import { StickiesProvider, useStickiesStatus } from "./components/StickiesProvider";
import CustomSelect from "./components/CustomSelect";
import ToolSwitcher from "./components/ToolSwitcher";
import { ArrowLeft } from "./components/DesignIcons";
import McpBridge from "./components/McpBridge";
import { registerMcpState } from "./lib/mcpState";
import { VaultProvider, useVaultStatus } from "./components/VaultProvider";
import WindowLayoutControls from "./components/WindowLayoutControls";
import { homeTerminalProject } from "./lib/terminalHome";
import { NotesProvider, useNotesStatus } from "./components/NotesProvider";
import { LockKeyhole, FileText, StickyNote } from "lucide-react";
import {
  createWorkspaceRuntime,
  type WorkspaceRuntime,
} from "./lib/workspaceRegistry";
import { installTerminalShortcut } from "./lib/terminalShortcut";
import { installSaveShortcut } from "./lib/saveShortcut";
import { installSelectAllShortcut } from "./lib/selectAll";
import { installCloseTabShortcut } from "./lib/closeTab";
import { installDoubleShift } from "./lib/doubleShift";
import type { SearchEntry } from "./lib/searchEverywhere";
import { installCaseShortcut } from "./lib/textCase";
import { prepareRestart } from "./lib/restart";
import { waitForPendingToolSaves } from "./lib/toolSaves";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, RotateCcw, ArrowDownUp, ArrowRight, Code2, Database, Folder, FolderOpen, GitBranch, Grid2X2, Keyboard, Plus, Pencil, Settings2, Search, Server, TerminalSquare, X, ChevronDown } from "./components/DesignIcons";
import {
  createProject,
  desktop,
  invoke,
  listProjects,
  previewProject,
} from "./lib/bridge";
import { applyProjectAccent } from "./theme/projectAccent";
import { projectColors, projectColor } from "./lib/projectColors";
import {
  useProjectTerminal,
  TerminalDock,
  WorkspaceTerminalContext,
} from "./components/WorkspaceTerminal";
import { useRootBranches } from "./hooks/useRootBranches";
import { filename, filterProjects } from "./lib/workspace";
import type { Project, Tool } from "./types";
import { useWorkspaceSession } from "./hooks/useWorkspaceSession";
import { usePageHistory, type PageLocation } from "./hooks/usePageHistory";

const NotesWorkspace = lazy(() => import("./components/NotesWorkspace"));
const StickiesWorkspace = lazy(() => import("./components/StickiesWorkspace"));
const VaultWorkspace = lazy(() => import("./components/VaultWorkspace"));
const SearchEverywhere = lazy(() => import("./components/SearchEverywhere"));
const SettingsModal = lazy(() => import("./components/SettingsModal"));
const ApiWorkspace = lazy(() => import("./components/ApiWorkspace"));
const ServersWorkspace = lazy(() => import("./components/ServersWorkspace"));
const DatabaseWorkspace = lazy(() => import("./components/DatabaseWorkspace"));
const CodeWorkspace = lazy(() => import("./components/CodeWorkspace"));
const tools = [
  {
    id: "code",
    title: "Code",
    subtitle: "A clear space to build.",
    description: "Your files, editor, Git, and local terminal.",
    icon: Code2,
    color: "mint",
    number: 1,
  },
  {
    id: "servers",
    title: "Servers",
    subtitle: "A little closer to remote.",
    description: "SSH connections and file transfers.",
    icon: Server,
    color: "blue",
    number: 3,
  },
  {
    id: "database",
    title: "Database",
    subtitle: "Make sense of your data.",
    description: "Tables, queries, and database connections.",
    icon: Database,
    color: "amber",
    number: 4,
  },
  {
    id: "api",
    title: "API",
    subtitle: "From request to response.",
    description: "Your endpoints, headers, and environments.",
    icon: ArrowDownUp,
    color: "purple",
    number: 5,
  },
] as const;
const modifier = navigator.platform.toLowerCase().includes("mac")
  ? "⌘"
  : "Ctrl";

function ProjectFolders({ project, visible }: { project: Project; visible: boolean }) {
  const branches = useRootBranches(project, visible, 0);
  return <div className="project-folder-chips">{project.roots.map((root) => <span key={root} title={root}><Folder size={11}/>{filename(root)}{branches[root] && <small>{branches[root]}</small>}</span>)}</div>;
}

function sameProjectRoots(previous: string[], next: string[]) {
  return previous.length === next.length && previous.every((root) => next.includes(root));
}

export default function App() {
  useEffect(installCaseShortcut, []);
  useEffect(installCloseTabShortcut, []);
  useEffect(installSelectAllShortcut, []);
  useEffect(installSaveShortcut, []);
  const surface = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState(() => [
    {
      key: "dashboard",
      project: null as Project | null,
      host: document.createElement("div"),
      initialRoot: undefined as string | undefined,
    },
  ]);
  const [activeKey, setActiveKey] = useState("dashboard");
  const history = usePageHistory();
  const pageRestorers = useRef(new Map<string, (location: PageLocation) => void>());
  const registerPageRestorer = useCallback((key: string, restore: (location: PageLocation) => void) => {
    pageRestorers.current.set(key, restore);
    return () => { pageRestorers.current.delete(key); };
  }, []);
  const travel = (direction: -1 | 1) => {
    const location = history.step(direction);
    if (!location) return;
    window.dispatchEvent(new Event("octode-dismiss-popovers"));
    pageRestorers.current.get(location.workspace)?.(location);
    setActiveKey(location.workspace);
  };
  useEffect(() => { history.prune(slots.map((slot) => slot.key)); }, [slots, history.prune]);
  const runtime = useMemo(createWorkspaceRuntime, []);
  const open = useCallback((project: Project, initialRoot?: string) => {
    setSlots((previous) =>
      previous.some((slot) => slot.key === project.id)
        ? previous
        : [
            ...previous,
            { key: project.id, project, initialRoot, host: document.createElement("div") },
          ],
    );
    setActiveKey(project.id);
  }, []);
  const projects = useCallback(() => setActiveKey("dashboard"), []);
  const activeColor = slots.find((slot) => slot.key === activeKey)?.project?.color;
  useLayoutEffect(() => {
    applyProjectAccent(activeColor);
    return () => applyProjectAccent();
  }, [activeColor]);
  const projectChanged = useCallback((next: Project) => {
    setSlots((previous) =>
      previous.flatMap((slot) => {
        if (slot.key !== next.id) return [slot];
        // Folder membership changes reset the workspace. Reordering preserves it.
        if (slot.project && !sameProjectRoots(slot.project.roots, next.roots))
          return [];
        return [{ ...slot, project: next }];
      }),
    );
  }, []);
  const projectRemoved = useCallback(
    (id: string) =>
      setSlots((previous) => previous.filter((slot) => slot.key !== id)),
    [],
  );

  useEffect(() => {
    const imported = (event: Event) => {
      if ((event as CustomEvent).detail?.mode !== "replace") return;
      history.reset();
      setActiveKey("dashboard");
      setSlots((previous) => previous.filter((slot) => slot.key === "dashboard"));
    };
    window.addEventListener("octode-app-data-imported", imported);
    return () => window.removeEventListener("octode-app-data-imported", imported);
  }, []);
  useLayoutEffect(() => {
    const host = slots.find((slot) => slot.key === activeKey)?.host;
    // Detaching a portal host preserves React instances, editor models and PTYs.
    if (!host || !surface.current || surface.current.firstChild === host) return;
    // Monaco routes typing through its cached focus state. Blur while the
    // outgoing editor is still connected so it receives the blur event.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && surface.current.contains(focused))
      focused.blur();
    surface.current.replaceChildren(host);
  }, [activeKey, slots]);
  return (
    <NotesProvider runtime={runtime}><VaultProvider runtime={runtime}><StickiesProvider runtime={runtime}>
      <McpBridge runtime={runtime} onOpenProject={open} />
      <div className="workspace-surface" ref={surface} />
      {slots.map((slot) =>
        createPortal(
          <WorkspaceApp
            initialProject={slot.project}
            initialRoot={slot.initialRoot}
            active={slot.key === activeKey}
            onOpenProject={open}
            onProjects={projects}
            onProjectChanged={projectChanged}
            onProjectRemoved={projectRemoved}
            runtime={runtime}
            parkedProjectIds={slots.filter((slot) => slot.project).map((slot) => slot.key)}
            pageHistory={{ back: history.back, forward: history.forward, travel, record: history.record, register: registerPageRestorer }}
          />,
          slot.host,
          slot.key,
        ),
      )}
    </StickiesProvider></VaultProvider></NotesProvider>
  );
}
function WorkspaceApp({
  pageHistory,
  parkedProjectIds,
  initialProject,
  initialRoot,
  active,
  onOpenProject,
  onProjects,
  onProjectChanged,
  onProjectRemoved,
  runtime,
}: {
  pageHistory: {
    back?: PageLocation;
    forward?: PageLocation;
    travel: (direction: -1 | 1) => void;
    record: (location: PageLocation) => void;
    register: (key: string, restore: (location: PageLocation) => void) => () => void;
  };
  parkedProjectIds: string[];
  initialProject: Project | null;
  initialRoot?: string;
  active: boolean;
  onOpenProject: (project: Project, initialRoot?: string) => void;
  onProjects: () => void;
  onProjectChanged: (project: Project) => void;
  onProjectRemoved: (id: string) => void;
  runtime: WorkspaceRuntime;
}) {
  const stickies = useStickiesStatus();
  const notes = useNotesStatus();
  const vault = useVaultStatus();
  const [projects, setProjects] = useState<Project[]>([]);
  // Session and editor lifecycles depend on membership. Folder menus use the saved order.
  const projectRoots = JSON.stringify(initialProject && [...initialProject.roots].sort());
  const project = useMemo(
    () => initialProject,
    [initialProject?.id, projectRoots],
  );
  const [everywhere, setEverywhere] = useState(false);
  const [searchTarget, setSearchTarget] = useState<SearchEntry>();
  useEffect(() => {
    setEverywhere(false);
    setSearchTarget(undefined);
    if (!active || !project) return;
    return installDoubleShift(
      window,
      () => {
        window.dispatchEvent(new Event("octode-dismiss-popovers"));
        setEverywhere(true);
      },
      () => !!document.querySelector('[aria-modal="true"]'),
    );
  }, [project, active]);
  const [tool, setTool] = useState<Tool>("home");
  const [codeVisited, setCodeVisited] = useState(false);
  const [breadcrumbHost, setBreadcrumbHost] = useState<HTMLSpanElement | null>(null);
  const [codeFilesRequest, setCodeFilesRequest] = useState({ revision: 0, cycleFolder: false });
  const [visited, setVisited] = useState({
    api: false,
    servers: false,
    database: false,
  });
  const [unsaved, setUnsaved] = useState({
    code: false,
    api: false,
    servers: false,
    database: false,
  });
  const updateUnsaved = useCallback(
    (section: keyof typeof unsaved, value: boolean) => {
      setUnsaved((previous) =>
        previous[section] === value
          ? previous
          : { ...previous, [section]: value },
      );
    },
    [],
  );
  const manualDirty = useRef({ api: false, servers: false, database: false });
  const apiDirty = useCallback(
    (value: boolean) => {
      manualDirty.current.api = value;
      updateUnsaved("api", value);
    },
    [updateUnsaved],
  );
  const serversDirty = useCallback(
    (value: boolean) => {
      manualDirty.current.servers = value;
      updateUnsaved("servers", value);
    },
    [updateUnsaved],
  );
  const databaseDirty = useCallback(
    (value: boolean) => {
      manualDirty.current.database = value;
      updateUnsaved("database", value);
    },
    [updateUnsaved],
  );
  const [query, setQuery] = useState("");
  const visibleProjects = filterProjects(projects, query);
  const [creating, setCreating] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [clonedRoot, setClonedRoot] = useState<string>();
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [settingsVisited, setSettingsVisited] = useState(false);
  const openSettings = () => {
    notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
    setSettingsVisited(true);
    setSettings(true);
  };
  useEffect(() => {
    if (notes.visible || stickies.visible || vault.visible) setSettings(false);
  }, [notes.visible, stickies.visible, vault.visible]);
  const [palette, setPalette] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [name, setName] = useState("");
  const [roots, setRoots] = useState<string[]>([]);
  const savedRoots = projects.find((item) => item.id === editingProject)?.roots;
  const [error, setError] = useState("");
  const [toolErrors, setToolErrors] = useState<Record<string, string>>({});
  const codeError = useCallback(
    (message: string) =>
      setToolErrors((previous) => ({ ...previous, code: message })),
    [],
  );
  const serverError = useCallback(
    (message: string) =>
      setToolErrors((previous) => ({ ...previous, servers: message })),
    [],
  );
  const databaseError = useCallback(
    (message: string) =>
      setToolErrors((previous) => ({ ...previous, database: message })),
    [],
  );
  const apiError = useCallback(
    (message: string) =>
      setToolErrors((previous) => ({ ...previous, api: message })),
    [],
  );
  const [color, setColor] = useState<string>(projectColors[0][1]);
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const restartPending = useRef(false);
  const [shortcuts, setShortcuts] = useState(false);
  const dirty = useRef(false);
  const codeAutosave = useRef<(() => Promise<boolean>) | null>(null);
  const onAutosaveReady = useCallback(
    (flush: (() => Promise<boolean>) | null) => {
      codeAutosave.current = flush;
    },
    [],
  );
  const {
    session,
    update: updateSession,
    flush: flushSession,
  } = useWorkspaceSession(project, setError);
  const [homeTerminal, setHomeTerminal] = useState<Project | null>(null);
  useEffect(() => {
    if (project) return;
    let gone = false;
    void homeTerminalProject().then((value) => {
      if (!gone) setHomeTerminal(value);
    }).catch((reason) => { if (!gone) setError(`Could not open home terminal: ${String(reason)}`); });
    return () => { gone = true; };
  }, [project]);
  const terminalProject = initialProject ?? homeTerminal;
  const terminal = useProjectTerminal(
    terminalProject,
    tool,
    session?.activeRoot ?? terminalProject?.roots[0] ?? "",
    active,
  );
  useEffect(() => {
    if (!project) return;
    return runtime.register(project.id, {
      saveCode: async () =>
        codeAutosave.current ? codeAutosave.current() : !dirty.current,
      flushLayout: flushSession,
      hasUnsavedSettings: () =>
        Object.values(manualDirty.current).some(Boolean),
      hasUnsavedCode: () => dirty.current,
    });
  }, [project, flushSession, runtime]);
  const mcpWorkspace = useRef({ project, active, tool, session });
  mcpWorkspace.current = { project, active, tool, session };
  useEffect(() => registerMcpState(`workspace:${project?.id ?? "home"}`, () => mcpWorkspace.current), [project?.id]);
  useEffect(() => {
    if (active)
      void listProjects()
        .then(setProjects)
        .catch((reason) => setError(String(reason)));
  }, [active, project]);
  useEffect(() => {
    const refresh = () => { void listProjects().then(setProjects).catch((reason) => setError(String(reason))); };
    window.addEventListener("octode-app-data-imported", refresh);
    return () => window.removeEventListener("octode-app-data-imported", refresh);
  }, []);
  const restoredSection = useRef(false);
  const [navigationReady, setNavigationReady] = useState(false);
  useEffect(() => {
    if (!session || restoredSection.current || !project) return;
    restoredSection.current = true;
    const next = initialRoot || codeFilesRequest.revision || session.tool === "home" ? "code" : session.tool;
    if (initialRoot) updateSession({ activeRoot: initialRoot, tool: "code" });
    else if (codeFilesRequest.revision) updateSession({ tool: "code" });
    setTool(next);
    setNavigationReady(true);
    if (next !== "code")
      setVisited((previous) => ({ ...previous, [next]: true }));
  }, [session, project, initialRoot, updateSession, codeFilesRequest.revision]);
  const activeError = error || (project ? toolErrors[tool] : "");
  const onDirtyChange = useCallback(
    (value: boolean) => {
      dirty.current = value;
      updateUnsaved("code", value);
    },
    [updateUnsaved],
  );
  useEffect(() => {
    setCodeVisited(false);
    setVisited({ api: false, servers: false, database: false });
    manualDirty.current = { api: false, servers: false, database: false };
    setUnsaved({ code: false, api: false, servers: false, database: false });
    dirty.current = false;
    setTool(project ? "code" : "home");
    setToolErrors({});
    setError("");
    if (project) setCodeVisited(true);
  }, [project]);
  useEffect(() => {
    if (!desktop || !active) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        const current = getCurrentWindow();
        const stop = await current.onCloseRequested(async (event) => {
          event.preventDefault();
          try {
            const saved = await runtime.saveAllCode();
            if (!(await waitForPendingToolSaves())) {
              setError(
                "A settings save failed. This window will stay open so you can retry.",
              );
              return;
            }
            if (!saved || runtime.hasUnsavedSettings()) {
              const { confirm } = await import("@tauri-apps/plugin-dialog");
              if (
                !(await confirm(
                  "Discard unsaved Stickies, Vault, notes, Server, Database, or API settings and pending database row edits in open projects, and close Octode? Code recovery drafts are kept when backup succeeds.",
                  { title: "Unsaved changes", kind: "warning" },
                ))
              )
                return;
            }
            await runtime.flushAllLayouts();
            await current.destroy();
          } catch (reason) {
            setError(`Could not close the workspace: ${String(reason)}`);
          }
        });
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((reason) => setError(String(reason)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [active, runtime]);

  useEffect(() => {
    listProjects()
      .then(async (items) => {
        setProjects(items);
        if (initialProject) return;
        const restartState = desktop
          ? await invoke<{ projectId: string | null } | null>(
              "take_restart_state",
            )
          : null;
        const previous = restartState
          ? restartState.projectId
          : localStorage.getItem("octode-active-project");
        const restore = desktop
          ? items.find((item) => item.id === previous)
          : undefined;
        if (restore) void openProject(restore);
      })
      .catch((reason) => setError(String(reason)));
  }, []);
  useEffect(
    () =>
      installTerminalShortcut(
        window,
        terminal.value.toggle,
        terminal.value.launch,
        () =>
          active && !!terminalProject,
      ),
    [terminalProject, active, terminal.value.toggle, terminal.value.launch],
  );
  const onWorkspaceKey = useEventCallback((event: KeyboardEvent) => {
      if (!active) return;
      if (!project && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        const target = event.target instanceof Element ? event.target : null;
        if (
          event.defaultPrevented || event.repeat || event.isComposing ||
          settings || notes.visible || stickies.visible || vault.visible || terminal.value.visible ||
          document.querySelector('[aria-modal="true"]') ||
          target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') ||
          !/^[1-9]$/.test(event.key)
        ) return;
        const destination = visibleProjects[Number(event.key) - 1];
        if (destination) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void openProject(destination);
        }
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === "p" && event.shiftKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPalette((value) => !value);
        setCommandQuery("");
        return;
      }
      if (event.key === ",") {
        event.preventDefault();
        openSettings();
        return;
      }
      if ((event.key === "6" || event.key === "7" || event.key === "8") && !event.altKey && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.dispatchEvent(new Event("octode-dismiss-popovers"));
        setSettings(false);
        terminal.value.hide();
        if (event.key === "6") stickies.setVisible(true);
        else if (event.key === "7") notes.setVisible(true);
        else vault.setVisible(true);
        return;
      }
      if (!project) {
        if (event.key === "0") { event.preventDefault(); setSettings(false); notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false); }
        return;
      }
      if (event.key === "1" || event.code === "Digit1") {
        if (event.repeat || event.altKey || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        showCodeSection(tool === "code" && !settings && !notes.visible && !stickies.visible && !vault.visible && !terminal.value.visible && !everywhere);
        return;
      }
      const destination = tools.find(
        (item) => item.number === Number(event.key),
      );
      if (destination) {
        setSettings(false);
        notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
        event.preventDefault();
        setTool(destination.id);
        updateSession({ tool: destination.id });
        terminal.value.hide();
      }
      if (event.key === "0") {
        event.preventDefault();
        void leaveProject().catch((reason) => setError(String(reason)));
      }

  });
  useEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", onWorkspaceKey, true);
    return () => window.removeEventListener("keydown", onWorkspaceKey, true);
  }, [active, onWorkspaceKey]);

  useEffect(() => {
    if (tool === "api" || tool === "servers" || tool === "database")
      setVisited((previous) => ({ ...previous, [tool]: true }));
  }, [tool]);
  const navigate = (next: Tool) => {
    setSettings(false);
    notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
    setTool(next);
    updateSession({ tool: next });
    if (next === "code") setCodeVisited(true);
  };
  const showCodeSection = (cycleFolder = false) => {
    window.dispatchEvent(new Event("octode-dismiss-popovers"));
    setEverywhere(false);
    terminal.value.hide();
    navigate("code");
    setCodeFilesRequest((value) => ({ revision: value.revision + 1, cycleFolder }));
  };
  const leaveProject = async () => {
    // Switching parks the live workspace. Nothing is discarded or disconnected.
    if (codeAutosave.current) await codeAutosave.current();
    await flushSession();
    setSettings(false);
    notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
    localStorage.removeItem("octode-active-project");
    setEverywhere(false);
    window.dispatchEvent(new Event("octode-dismiss-popovers"));
    onProjects();
  };
  const showProjects = () => {
    if (project) void leaveProject().catch((reason) => setError(String(reason)));
    else {
      setSettings(false);
      notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
      setEverywhere(false);
      window.dispatchEvent(new Event("octode-dismiss-popovers"));
      onProjects();
    }
  };
  const showCode = useEventCallback(() => navigate("code"));
  const openServerFile = useEventCallback((path: string, line: number) => {
    setSearchTarget({ path, line, relative: path, root: project?.roots.find(root => path.startsWith(`${root}/`)) ?? "", label: path.split("/").pop() ?? path, kind: "file" });
    navigate("code");
  });
  const page = settings ? "settings" : stickies.visible ? "stickies" : vault.visible ? "vault" : notes.visible ? "notes" : project ? tool : "projects";
  const workspaceKey = project?.id ?? "dashboard";
  const restorePage = useRef<(location: PageLocation) => void>(() => {});
  useLayoutEffect(() => {
    restorePage.current = (location) => {
      setEverywhere(false);
      setPalette(false);
      setShortcuts(false);
      setSettings(false);
      notes.setVisible(false); stickies.setVisible(false); vault.setVisible(false);
      if (location.page === "settings") openSettings();
      else if (location.page === "notes") notes.setVisible(true);
      else if (location.page === "stickies") stickies.setVisible(true);
      else if (location.page === "vault") vault.setVisible(true);
      else if (location.page !== "projects" && project) navigate(location.page);
      if (location.terminal) terminal.value.show();
      else terminal.value.hide();
      if (project) localStorage.setItem("octode-active-project", project.id);
      else localStorage.removeItem("octode-active-project");
    };
  });
  useLayoutEffect(() => pageHistory.register(workspaceKey, (location) => restorePage.current(location)), [pageHistory.register, workspaceKey]);
  useEffect(() => {
    // Wait for the saved workspace section to load; don't record its temporary Home screen.
    if (!active || (project && !navigationReady)) return;
    const label = terminal.value.visible ? "Terminal" : page === "home" ? "Workspace" : page.charAt(0).toUpperCase() + page.slice(1);
    pageHistory.record({ workspace: workspaceKey, page, terminal: terminal.value.visible,
      label: `${initialProject ? `${initialProject.name} / ` : ""}${label === "Api" ? "API" : label}` });
  }, [active, project, navigationReady, page, workspaceKey, terminal.value.visible, initialProject?.name, pageHistory.record]);
  const restartApp = async () => {
    if (!desktop || restartPending.current) return;
    restartPending.current = true;
    setRestarting(true);
    try {
      const ready = await prepareRestart({
        saveCode: () => runtime.saveAllCode(true),
        waitForSaves: waitForPendingToolSaves,
        hasUnsavedSettings: runtime.hasUnsavedSettings,
        confirmDiscard: async () =>
          (await import("./components/ToolLayout")).confirmAction(
            "Discard unsaved Stickies, Vault, notes, Server, Database, or API settings and pending database row edits in open projects, and restart Octode?",
          ),
        flushLayout: runtime.flushAllLayouts,
      });
      if (ready)
        await invoke("restart_app", { projectId: project?.id ?? null });
    } catch (reason) {
      setError(`Could not restart: ${String(reason)}`);
    } finally {
      restartPending.current = false;
      setRestarting(false);
    }
  };
  const openProject = async (next: Project, initialRoot?: string) => {
    try {
      if (project && next.id !== project.id) {
        if (codeAutosave.current) await codeAutosave.current();
        await flushSession();
      }
      if (desktop) await invoke("activate_project", { projectId: next.id });
      localStorage.setItem("octode-active-project", next.id);
      setSettings(false);
      notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
      setEverywhere(false);
      window.dispatchEvent(new Event("octode-dismiss-popovers"));
      onOpenProject(next, initialRoot);
    } catch (reason) {
      setError(String(reason));
    }
  };
  const chooseFolder = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        directory: true,
        multiple: true,
        title: "Add project folders",
      });
      if (selected) {
        const paths = Array.isArray(selected) ? selected : [selected];
        setRoots((previous) => [...new Set([...previous, ...paths])]);
        if (!name) setName(filename(paths[0]));
      }
    } catch (reason) {
      setError(String(reason));
    }
  };
  const saveProject = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const next = editingProject
        ? await invoke<Project>("update_project", {
            projectId: editingProject,
            name: name.trim(),
            roots,
            color,
          })
        : await createProject(name.trim(), roots, color);
      if (editingProject) onProjectChanged(next);
      setProjects(await listProjects());
      setCreating(false);
      setName("");
      setRoots([]);
      const cloneToOpen = clonedRoot && next.roots.includes(clonedRoot) ? clonedRoot : undefined;
      if (!editingProject || cloneToOpen) await openProject(next, cloneToOpen);
      setClonedRoot(undefined);
      setEditingProject(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspaceTerminalContext.Provider value={terminal.value}>
      <ToolSwitcher active={active} project={initialProject}
        current={terminal.value.visible ? "terminal" : settings ? null : stickies.visible ? "stickies" : vault.visible ? "vault" : notes.visible ? "notes" : project ? tool === "home" ? "code" : tool : "projects"}
        onSelect={(destination) => {
          if (destination === "projects") { showProjects(); return; }
          if (destination === "terminal") { terminal.value.show(); return; }
          terminal.value.hide();
          if (destination === "notes" || destination === "stickies" || destination === "vault") {
            setSettings(false);
            if (destination === "notes") notes.setVisible(true);
            else if (destination === "stickies") stickies.setVisible(true);
            else vault.setVisible(true);
          } else if (project) {
            if (destination === "code") showCodeSection();
            else navigate(destination);
          }
        }} />
      <div
        className={`app-shell ${desktop && navigator.platform.toLowerCase().includes("mac") ? "native-mac" : ""}`}
      >
        <header className="titlebar" data-tauri-drag-region>
          <div className="brand-navigation">
            <button type="button" className="brand" aria-label="Open projects" title={`Projects (${modifier}0)`} onClick={showProjects}>
              <span className="brand-mark">
                <img src="/octode.svg" width={32} height={32} alt="" />
              </span>
              <span>
                octode<span className="brand-dot">.</span>
              </span>
            </button>
            <nav className="project-breadcrumb" aria-label="Project breadcrumb">
              <button
                className="projects-navigation"
                aria-label="Back to projects"
                aria-current={!project && !settings && !notes.visible && !stickies.visible && !vault.visible ? "page" : undefined}
                onClick={showProjects}
              >
                <Grid2X2 size={14} />
                Projects
              </button>
              {project && (
                <>
                  <span className="project-nav-separator" aria-hidden="true">
                    /
                  </span>
                  <CustomSelect
                    className="project-nav-name"
                    title={initialProject?.name ?? project.name}
                    aria-label="Current project"
                    value={project.id}
                    triggerContent={<span className="project-switch-trigger"><span className="project-pill-name">{initialProject?.name ?? project.name}</span><ChevronDown size={12} aria-hidden="true" /></span>}
                    style={{ "--project-color": projectColor(initialProject?.color ?? project.color) } as React.CSSProperties}
                    renderLabel={(id, label) => {
                      const item = projects.find((entry) => entry.id === id);
                      return <span className="project-switch-option" style={{ "--project-color": projectColor(id === project.id ? initialProject?.color ?? project.color : item?.color) } as React.CSSProperties}>
                        <span className="project-switch-color" aria-hidden="true" /><span>{label}</span>
                      </span>;
                    }}
                    onChange={(event) => {
                      const next = projects.find((item) => item.id === event.target.value);
                      if (next && next.id !== project.id) void openProject(next);
                    }}
                  >
                    {(projects.some((item) => item.id === project.id) ? projects : [initialProject ?? project, ...projects]).map((item) =>
                      <option key={item.id} value={item.id}>{item.id === project.id ? initialProject?.name ?? item.name : item.name}</option>,
                    )}
                  </CustomSelect>
                  <span className="project-nav-controls" ref={setBreadcrumbHost} />
                  {(settings || notes.visible || stickies.visible || vault.visible || tool !== "home") && (
                    <>
                      <span
                        className="project-nav-separator"
                        aria-hidden="true"
                      >
                        /
                      </span>
                      <span className="project-nav-tool" aria-current="page">
                        {settings ? "Settings" : stickies.visible ? "Stickies" : vault.visible ? "Vault" : notes.visible ? "Notes" : tools.find((item) => item.id === tool)?.title}
                      </span>
                    </>
                  )}
                </>
              )}
              {!project && settings && <span className="project-nav-tool" aria-current="page">/ Settings</span>}
              {!project && stickies.visible && <span className="project-nav-tool" aria-current="page">/ Stickies</span>}
              {!project && vault.visible && <span className="project-nav-tool" aria-current="page">/ Vault</span>}
              {!project && notes.visible && <span className="project-nav-tool" aria-current="page">/ Notes</span>}
            </nav>
          </div>
          <div
            className="window-drag-space"
            data-tauri-drag-region
            onMouseDown={(event) => {
              if (desktop && event.button === 0 && event.detail !== 2) {
                void import("@tauri-apps/api/window")
                  .then(({ getCurrentWindow }) =>
                    getCurrentWindow().startDragging(),
                  )
                  .catch((reason) => setError(String(reason)));
              }
            }}
          />
          <nav className="page-history-navigation" aria-label="Page history">
            <button type="button" aria-label="Go back" title={pageHistory.back ? `Back to ${pageHistory.back.label}` : "Go back"}
              disabled={!pageHistory.back} onClick={() => pageHistory.travel(-1)}><ArrowLeft size={16} /></button>
            <button type="button" aria-label="Go forward" title={pageHistory.forward ? `Forward to ${pageHistory.forward.label}` : "Go forward"}
              disabled={!pageHistory.forward} onClick={() => pageHistory.travel(1)}><ArrowRight size={16} /></button>
          </nav>
          <button className="titlebar-search" aria-label="Search everywhere" disabled={!project} onClick={() => setEverywhere(true)}>
            <Search size={13} /><span>Search everywhere</span><kbd>⇧⇧</kbd>
          </button>
          <WindowLayoutControls onError={setError} />
        </header>
        <div className="app-body">
          <nav className="rail" aria-label="Main navigation">
            {tools.map((item) => (
              <Fragment key={item.id}>
                <button
                  disabled={!project}
                  aria-label={item.title}
                  aria-describedby={
                    project && unsaved[item.id]
                      ? `rail-unsaved-${item.id}`
                      : undefined
                  }
                  title={`${item.title} (${modifier}${item.number})`}
                  className={`rail-button ${tool === item.id && project && !notes.visible && !stickies.visible && !vault.visible && !settings ? "active" : ""}`}
                  onClick={() => navigate(item.id)}
                >
                  <span className="rail-icon-box">
                    <item.icon size={20} />
                    {project && unsaved[item.id] && (
                      <span
                        id={`rail-unsaved-${item.id}`}
                        className="rail-unsaved-dot"
                        role="img"
                        aria-label="Unsaved changes"
                        title="Unsaved changes"
                      />
                    )}
                  </span>
                </button>
                {item.id === "code" && (
                  <button
                    className={`rail-button ${terminal.value.visible ? "terminal-open" : ""}`}
                    disabled={!terminalProject}
                    aria-label="Local terminal"
                    title={`Local terminal (${modifier}2)`}
                    onClick={terminal.value.toggle}
                  >
                    <span className="rail-icon-box">
                      <TerminalSquare size={20} />
                      {terminal.value.hasOutput && <span className="rail-unsaved-dot" role="img" aria-label="New terminal output" title="New terminal output" />}
                    </span>
                  </button>
                )}
              </Fragment>
            ))}
            <div className="rail-bottom">
              <button className={`rail-button ${stickies.visible && !settings ? "active" : ""}`} aria-label="Stickies" title={`Stickies (${modifier}6)`} onClick={() => { setSettings(false); stickies.setVisible(true); }}><span className="rail-icon-box"><StickyNote size={20}/></span></button>
              <button className={`rail-button ${notes.visible && !settings ? "active" : ""}`} aria-label="Notes" title={`Notes (${modifier}7)`} onClick={() => { setSettings(false); notes.setVisible(true); }}>
                <span className="rail-icon-box"><FileText size={20} />{notes.dirty && <span className="rail-unsaved-dot" aria-label="Unsaved notes" />}</span>
              </button>
              <button className={`rail-button ${vault.visible && !settings ? "active" : ""}`} aria-label="Vault" title={`Vault (${modifier}8)`} onClick={() => { setSettings(false); vault.setVisible(true); }}><span className="rail-icon-box"><LockKeyhole size={20}/>{vault.dirty && <span className="rail-unsaved-dot" aria-label="Unsaved vault"/>}</span></button>
              <button
                className={`rail-button ${settings ? "active" : ""}`}
                title="Settings (Cmd/Ctrl+,)"
                aria-label="Settings"
                onClick={openSettings}
              >
                <Settings2 size={18} />
              </button>
              <button
                className="rail-button"
                title="Keyboard shortcuts"
                aria-label="Keyboard shortcuts"
                onClick={() => setShortcuts(true)}
              >
                <Keyboard size={19} />
              </button>
              <button
                className={
                  (!project || tool === "home") && !notes.visible && !stickies.visible && !vault.visible && !settings
                    ? "rail-button active"
                    : "rail-button"
                }
                title="Workspace home"
                aria-label="Workspace home"
                onClick={() => {
                  setSettings(false);
                  notes.setVisible(false); vault.setVisible(false); stickies.setVisible(false);
                  if (project)
                    void leaveProject().catch((reason) =>
                      setError(String(reason)),
                    );
                }}
              >
                <Grid2X2 size={20} />
              </button>
            </div>
          </nav>
          <main
            className={
              settings ? "main-workspace settings-open" : stickies.visible ? "main-workspace stickies-open" : vault.visible ? "main-workspace vault-open" : notes.visible ? "main-workspace notes-open" : project && tool !== "home" ? "main-workspace" : terminal.value.visible ? "main-workspace main-home terminal-home-open" : "main-home"
            }
          >
            {activeError && (
              <div role="alert" className="error-banner">
                <span>{activeError}</span>
                <button className="icon-button compact"
                  aria-label="Dismiss error" title="Dismiss error"
                  onClick={() => {
                    if (error) setError("");
                    else
                      setToolErrors((previous) => ({
                        ...previous,
                        [tool]: "",
                      }));
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            )}
            {!project ? (
              <div className="dashboard" style={settings ? { display: "none" } : undefined}>
                <div className="section-toolbar">
                  <div className="section-label">
                    Projects <span className="count">{projects.length}</span>
                  </div>
                  <div className="toolbar-actions">
                    <label className="search">
                      <Search size={15} />
                      <input
                        aria-label="Find a project"
                        placeholder="Find a project…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    <button
                      className="primary-button"
                      aria-label="New project"
                      onClick={() => {
                        if (desktop) {
                          setEditingProject(null);
                          setName("");
                          setColor(projectColors[0][1]);
                          setRoots([]);
                          setClonedRoot(undefined);
                          setCreating(true);
                        } else void openProject(previewProject);
                      }}
                    >
                      <Plus size={16} /> New project
                    </button>
                  </div>
                </div>
                <div className="projects-grid">
                  {visibleProjects.map((item, index) => (
                    <div className="project-card-wrapper" key={item.id}>
                      <button
                        className="project-card"
                        style={
                          {
                            "--project-color": projectColor(item.color),
                          } as React.CSSProperties
                        }
                        onClick={() => void openProject(item)}
                        aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
                      >
                        <span className="project-icon" aria-hidden="true">
                          <FolderOpen size={48} absoluteStrokeWidth />
                          <span className="project-shortcut">{index < 9 ? index + 1 : ""}</span>
                        </span>
                        <ArrowRight className="card-arrow" size={18} />
                        <div className="project-title-row"><h3>{item.name}</h3>{parkedProjectIds.includes(item.id) && <span className="project-parked">Open · workspace parked</span>}</div>
                        <ProjectFolders project={item} visible={active}/>
                        <div className="project-card-footer">
                          <span>
                            {item.roots.length}{" "}
                            {item.roots.length === 1 ? "folder" : "folders"}
                          </span>
                          <span>Open workspace →</span>
                        </div>
                      </button>
                      <button
                        className="icon-button edit-project-button"
                        aria-label={`Edit project ${item.name}`}
                        title="Edit project"
                        onClick={() => {
                          setEditingProject(item.id);
                          setName(item.name);
                          setColor(projectColor(item.color));
                          setRoots(item.roots);
                          setClonedRoot(undefined);
                          setCreating(true);
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                      <button className="secondary-button project-open-button" onClick={() => void openProject(item)}>Open workspace <ArrowRight size={13}/></button>
                    </div>
                  ))}
                </div>
                {query && !visibleProjects.length && (
                  <div className="empty-search">
                    No projects match “{query}”.
                  </div>
                )}
              </div>
            ) : !session ? (
              <div className="loading">Opening workspace…</div>
            ) : (
              <>
                {codeVisited && (
                  <div
                    className="code-container"
                    style={{ display: !settings && tool === "code" ? "flex" : "none" }}
                  >
                    <Suspense
                      fallback={
                        <div className="loading">Preparing your editor…</div>
                      }
                    >
                      <CodeWorkspace
                        project={project}
                        folderOrder={initialProject?.roots ?? project.roots}
                        breadcrumbHost={breadcrumbHost}
                        headerVisible={active && !settings}
                        onHeaderError={setError}
                        onShowCode={showCode}
                        filesRequest={codeFilesRequest}
                        searchTarget={searchTarget}
                        initialSession={initialRoot && !restoredSection.current
                          ? { ...session, activeRoot: initialRoot, tool: "code" }
                          : session}
                        onSessionChange={updateSession}
                        onDirtyChange={onDirtyChange}
                        onAutosaveReady={onAutosaveReady}
                        visible={active && tool === "code" && !notes.visible && !stickies.visible && !vault.visible && !settings}
                        onError={codeError}
                      />
                    </Suspense>
                  </div>
                )}
                {visited.api && (
                  <div
                    className="code-container"
                    style={{ display: !settings && tool === "api" ? "flex" : "none" }}
                  >
                    <Suspense
                      fallback={<div className="loading">Opening API…</div>}
                    >
                      <ApiWorkspace
                        searchTarget={searchTarget}
                        project={project}
                        visible={active && tool === "api" && !notes.visible && !stickies.visible && !vault.visible && !settings}
                        onError={apiError}
                        onDirty={apiDirty}
                      />
                    </Suspense>
                  </div>
                )}
                {visited.servers && (
                  <div
                    className="code-container"
                    style={{ display: !settings && tool === "servers" ? "flex" : "none" }}
                  >
                    <Suspense
                      fallback={<div className="loading">Opening Servers…</div>}
                    >
                      <ServersWorkspace
                        onOpenFile={openServerFile}
                        searchTarget={searchTarget}
                        project={project}
                        folderOrder={initialProject?.roots ?? project.roots}
                        visible={active && tool === "servers" && !notes.visible && !stickies.visible && !vault.visible && !settings}
                        onError={serverError}
                        onDirty={serversDirty}
                      />
                    </Suspense>
                  </div>
                )}
                {visited.database && (
                  <div
                    className="code-container"
                    style={{ display: !settings && tool === "database" ? "flex" : "none" }}
                  >
                    <Suspense
                      fallback={
                        <div className="loading">Opening Database…</div>
                      }
                    >
                      <DatabaseWorkspace
                        searchTarget={searchTarget}
                        project={project}
                        visible={active && tool === "database" && !notes.visible && !stickies.visible && !vault.visible && !settings}
                        onError={databaseError}
                        onDirty={databaseDirty}
                      />
                    </Suspense>
                  </div>
                )}
              </>
            )}
            {active && stickies.visible && <Suspense fallback={<div className="loading">Opening Stickies…</div>}><StickiesWorkspace /></Suspense>}
            {active && vault.visible && <Suspense fallback={<div className="loading">Opening Vault…</div>}><VaultWorkspace /></Suspense>}
            {active && notes.visible && <Suspense fallback={<div className="loading">Opening Notes…</div>}><NotesWorkspace /></Suspense>}
            {settingsVisited && (
              <Suspense fallback={null}>
                <SettingsModal visible={settings && active} beforeReplace={async () => {
                  if (!(await runtime.saveAllCode(true)) || !(await waitForPendingToolSaves())) throw new Error("A save failed. Resolve it before replacing app data.");
                  if (runtime.hasUnsavedSettings()) throw new Error("Save or discard unsaved Stickies, Notes, Vault, Server, Database, and API settings and pending database row edits in every open project before replacing app data.");
                  await runtime.flushAllLayouts();
                }} />
              </Suspense>
            )}
            {terminalProject && <TerminalDock />}
          </main>
        </div>
        {project && everywhere && (
          <Suspense fallback={null}>
            <SearchEverywhere
              project={project}
              onClose={() => setEverywhere(false)}
              onOpen={(entry) => {
                setSearchTarget({ ...entry });
                navigate(entry.target?.tool ?? "code");
              }}
            />
          </Suspense>
        )}
        <footer className="statusbar">
          <span>
            <button
              className="footer-restart"
              aria-label="Restart app"
              disabled={!desktop || restarting}
              title={
                desktop
                  ? "Restart Octode to load the latest build"
                  : "Available in the desktop app"
              }
              onClick={() => void restartApp()}
            >
              <RotateCcw size={12} />
              {restarting ? "Restarting…" : "Restart"}
            </button>
            {!desktop && "Browser preview"}<span className="section-status">{settings ? "Settings" : stickies.visible ? "Stickies" : vault.visible ? `Vault · ${vault.saving ? "saving…" : vault.dirty ? "unsaved changes" : "saved"}` : notes.visible ? `Notes · ${notes.saving ? "saving…" : notes.dirty ? "unsaved changes" : "saved"}` : project ? `${tools.find((item) => item.id === tool)?.title ?? "Code"} · ${tool !== "home" && unsaved[tool] ? "unsaved changes" : "saved"}` : "Projects"}</span>
          </span>
          <span>
            Octode <span className="muted">/</span> a calmer place to build
          </span>
          <span>v0.1.0</span>
        </footer>
        {palette && (
          <Modal className="modal-backdrop" onClick={() => setPalette(false)}>
            <section
              className="modal command-palette"
              role="dialog"
              aria-modal="true"
              aria-label="Command palette"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Escape") setPalette(false);
              }}
            >
              <input
                aria-label="Find a command"
                placeholder="Find a command…"
                autoFocus
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
              />
              {[
                { label: "Open Stickies", disabled: false, run: () => { setSettings(false); stickies.setVisible(true); } },
                { label: "Open Vault", disabled: false, run: () => { setSettings(false); vault.setVisible(true); } },
                ...tools.map((item) => ({
                  label: `Open ${item.title}`,
                  disabled: !project,
                  run: () => navigate(item.id),
                })),
                {
                  label: "Code",
                  disabled: !project,
                  run: () => navigate("code"),
                },
                {
                  label: "Projects",
                  disabled: false,
                  run: () => {
                    void leaveProject().catch((reason) =>
                      setError(String(reason)),
                    );
                  },
                },
                {
                  label: "Settings",
                  disabled: false,
                  run: openSettings,
                },
                {
                  label: "Keyboard shortcuts",
                  disabled: false,
                  run: () => setShortcuts(true),
                },
              ]
                .filter((command) =>
                  command.label
                    .toLowerCase()
                    .includes(commandQuery.toLowerCase()),
                )
                .map((command) => (
                  <button
                    key={command.label}
                    disabled={command.disabled}
                    onClick={() => {
                      setPalette(false);
                      command.run();
                    }}
                  >
                    {command.label}
                  </button>
                ))}
            </section>
          </Modal>
        )}
        {creating && cloning && (
          <CloneRepositoryDialog
            onClose={() => setCloning(false)}
            onClone={(path) => {
              setRoots((previous) => [...new Set([...previous, path])]);
              setClonedRoot(path);
              setName((previous) => previous || filename(path));
              setCloning(false);
            }}
          />
        )}
        {creating && !cloning && (
          <Modal className="modal-backdrop" onClick={() => setCreating(false)}>
            <form
              className="modal project-modal"
              role="dialog"
              aria-modal="true"
              aria-label={editingProject ? "Edit project" : "Create project"}
              onSubmit={(event) => void saveProject(event)}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-heading">
                <span className="project-icon">
                  <FolderOpen size={24} />
                </span><div><h2>{editingProject ? "Edit project" : "A new place to build."}</h2><p>Group your code folders into one workspace.</p></div>
                <button className="icon-button"
                  type="button"
                  aria-label="Close" title="Close"
                  onClick={() => setCreating(false)}
                >
                  <X size={20} />
                </button>
              </div>
              <div className="project-dialog-body"><label className="field-label">
                Project name
                <input
                  autoFocus
                  required
                  maxLength={100}
                  placeholder="My next idea"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className="project-color-field"><span className="field-label">Project color</span>
              <div
                className="project-colors"
                role="group"
                aria-label="Project color"
              >
                {projectColors.map(([label, value]) => (
                  <button
                    key={value}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={color === value}
                    style={{ "--project-color": value } as React.CSSProperties}
                    onClick={() => setColor(value)}
                  />
                ))}
                <label className="project-custom-color" title="Custom project color" data-selected={!projectColors.some(([, value]) => value === color)} style={!projectColors.some(([, value]) => value === color) ? { background: color, "--project-color": color } as React.CSSProperties : undefined}>
                  <input type="color" aria-label="Custom project color" value={color} onChange={event => setColor(event.target.value)} />
                  <Plus size={13}/>
                </label>
              </div>
              </div><div className="project-folder-field"><span className="field-label">Folders {roots.length > 0 && <span className="muted">{roots.length}</span>}</span>
              <ProjectRootList roots={roots} setRoots={setRoots} disabled={busy} />
              <div className="project-folder-actions">
                <button type="button" className="secondary-button folder-picker" disabled={busy}
                  onClick={() => void chooseFolder()}>
                  <Plus size={16} /> Add folders
                </button>
                <button type="button" className="secondary-button folder-picker" disabled={busy}
                  onClick={() => setCloning(true)}>
                  <GitBranch size={16} /> Clone Git repository…
                </button>
              </div>
              </div>
              {editingProject && (
                <>
                  {savedRoots && !sameProjectRoots(savedRoots, roots) && <p className="service-hint project-folder-warning"><AlertTriangle size={13} aria-hidden="true"/><span>
                    Adding or removing folders resets the saved file layout and closes this
                    project's parked workspace. Source folders stay on disk.
                  </span></p>}
                  <div className="project-remove-row"><span><strong>Remove project from Octode</strong><small>Folders on disk are not touched.</small></span><button
                    className="secondary-button danger-outline"
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const { confirmAction } = await import(
                        "./components/ToolLayout"
                      );
                      if (
                        !(await confirmAction(
                          "Remove this project and its saved connections, requests, and Code recovery drafts from Octode? Its open terminals and connections will close. Source files and folders will stay on disk.",
                        ))
                      )
                        return;
                      try {
                        setBusy(true);
                        await invoke("remove_project", {
                          projectId: editingProject,
                        });
                        onProjectRemoved(editingProject);
                        setProjects(await listProjects());
                        setCreating(false);
                        setEditingProject(null);
                      } catch (reason) {
                        setError(String(reason));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Remove…
                  </button></div>
                </>
              )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </button>
                <button
                  data-save-shortcut
                  disabled={busy || !name.trim() || !roots.length}
                  className="primary-button"
                >
                  {busy
                    ? "Saving…"
                    : editingProject
                      ? "Save project"
                      : "Create project"}{" "}
                  <ArrowRight size={15} />
                </button>
              </div>
            </form>
          </Modal>
        )}
        {shortcuts && (
          <Modal className="modal-backdrop" onClick={() => setShortcuts(false)}>
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Keyboard shortcuts"
              className="modal shortcut-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-heading">
                <h2>Keep your hands on the keys</h2>
                <button className="icon-button" aria-label="Close" title="Close" onClick={() => setShortcuts(false)}>
                  <X size={20} />
                </button>
              </div>

              <div className="shortcut-columns">
                {[
                  {title: "Sections", items: [["Section switcher", "Ctrl Tab"], ["Projects", "0"], ["Code / next folder", "1"], ["Local terminal", "2"], ["Servers", "3"], ["Database", "4"], ["API", "5"], ["Stickies", "6"], ["Notes", "7"], ["Vault", "8"]]},
                  {title: "Git", items: [["Update project", "T"], ["Commit", "K"], ["Commit and push", "Alt K"], ["Push", "Shift K"]]},
                  {title: "Edit & search", items: [["Save current section", "S"], ["New note in Notes", "N"], ["Cycle selected text case", "Option Shift U"], ["Find in file", "F"], ["Quick open file", "P"], ["Search project", "Shift F"], ["Search all sections", "Shift Shift"], ["Close active tab", "W"], ["New tab in focused terminal", "T"], ["Run terminal launch command", "2 2"]]},
                ].map((group) => <section className="shortcut-group" key={group.title}><h3>{group.title}</h3>{group.items.map(([title, key]) => (
                  <div className="shortcut-row" key={title}><span>{title}</span><kbd>{key === "Ctrl Tab" ? "Ctrl ⇥" : key === "Shift Shift" ? "⇧ ⇧" : key === "Option Shift U" ? navigator.platform.toLowerCase().includes("mac") ? "⌥ ⇧ U" : "Alt Shift U" : `${modifier} ${key.replace("Shift", "⇧").replace("Alt", navigator.platform.toLowerCase().includes("mac") ? "⌥" : "Alt")}`}</kbd></div>
                ))}</section>)}
              </div>
            </section>
          </Modal>
        )}
      </div>
      {terminal.portal}
    </WorkspaceTerminalContext.Provider>
  );
}
