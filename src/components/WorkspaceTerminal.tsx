import { loadSettings } from "../lib/settings";
import { registerMcpTerminalLauncher } from "../lib/mcpState";
import type { TerminalLaunch } from "./TerminalPanel";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Project, Tool } from "../types";
const TerminalPanel = lazy(() => import("./TerminalPanel"));
export const WorkspaceTerminalContext = createContext({
  visible: false,
  hasOutput: false,
  active: "code" as Tool,
  toggle: () => {},
  show: () => {},
  hide: () => {},
  launch: () => {},
  host: null as HTMLDivElement | null,
});
export function useProjectTerminal(
  project: Project | null,
  active: Tool,
  root: string,
  workspaceActive = true,
) {
  const [visible, setVisible] = useState(false);
  const [hasOutput, setHasOutput] = useState(false);
  const [visited, visit] = useState(false);
  const [error, setError] = useState("");
  const [launches, setLaunches] = useState<TerminalLaunch[]>([]);
  const launchId = useRef(0);
  const host = useMemo(() => {
    const element = document.createElement("div");
    element.className = "workspace-terminal-host";
    return element;
  }, [project?.id]);
  useEffect(() => {
    setVisible(false);
    setHasOutput(false);
    visit(false);
    setError("");
    setLaunches([]);
    return () => {
      host.remove();
    };
  }, [host]);
  const toggle = useCallback(() => {
    visit(true);
    setVisible((previous) => !previous);
  }, []);
  const hide = useCallback(() => setVisible(false), []);
  useEffect(() => {
    if (visible && workspaceActive) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && host.contains(focused)) focused.blur();
  }, [visible, workspaceActive, host]);
  const show = useCallback(() => {
    visit(true);
    setVisible(true);
  }, []);
  const launch = useCallback(() => {
    if (!project) return;
    visit(true);
    setVisible(true);
    setLaunches((previous) => [
      ...previous,
      { id: ++launchId.current, root, command: loadSettings().terminalCommand },
    ]);
  }, [project?.id, root]);
  const launchHandled = useCallback(
    (id: number) =>
      setLaunches((previous) => previous.filter((item) => item.id !== id)),
    [],
  );
  useEffect(() => {
    if (!project) return;
    return registerMcpTerminalLauncher(project.id, (folder, command) => {
      if (!project.roots.includes(folder)) throw new Error("Choose a project folder for the terminal.");
      visit(true); setVisible(true);
      setLaunches((previous) => [...previous, { id: ++launchId.current, root: folder, command }]);
    });
  }, [project]);
  const value = useMemo(() => ({ visible, hasOutput, active, toggle, show, hide, launch, host }),
    [visible, hasOutput, active, toggle, show, hide, launch, host]);
  return {
    value,
    portal:
      project && visited
        ? createPortal(
            <Suspense fallback={null}>
              {error && (
                <div className="error-banner" role="alert">
                  <span>{error}</span>
                  <button className="icon-button compact"
                    aria-label="Dismiss terminal error" title="Dismiss terminal error"
                    onClick={() => setError("")}
                  >
                    ×
                  </button>
                </div>
              )}
              <TerminalPanel
                key={project.id}
                project={project}
                initialRoot={root}
                launchRequest={launches[0]}
                onLaunchHandled={launchHandled}
                visible={visible && workspaceActive}
                onActivityChange={setHasOutput}
                onError={setError}
                onHide={hide}
              />
            </Suspense>,
            host,
          )
        : null,
  };
}
export function TerminalDock() {
  const { host, visible } = useContext(WorkspaceTerminalContext);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host && dock.current) dock.current.append(host);
  }, [host]);
  return (
    <div
      ref={dock}
      className="workspace-terminal-dock"
      style={{ display: visible ? "flex" : "none" }}
    />
  );
}
