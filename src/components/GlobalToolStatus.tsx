import { createContext, useContext, useMemo, type ReactNode } from "react";

interface ToolVisibility { visible: boolean; setVisible: (visible: boolean) => void }
interface ToolStatus extends ToolVisibility { dirty: boolean; saving: boolean }

/** Shells and sibling tools subscribe to status, never the editable document. */
export function createGlobalToolStatus(name: string) {
  const Status = createContext<ToolStatus | null>(null);
  const Visibility = createContext<ToolVisibility | null>(null);
  function Provider({ visible, setVisible, dirty, saving, children }: ToolStatus & { children: ReactNode }) {
    const visibility = useMemo(() => ({ visible, setVisible }), [visible, setVisible]);
    const status = useMemo(() => ({ ...visibility, dirty, saving }), [visibility, dirty, saving]);
    return <Visibility.Provider value={visibility}><Status.Provider value={status}>{children}</Status.Provider></Visibility.Provider>;
  }
  function useStatus() {
    const value = useContext(Status);
    if (!value) throw new Error(`${name} status provider missing`);
    return value;
  }
  function useVisibility() {
    const value = useContext(Visibility);
    if (!value) throw new Error(`${name} visibility provider missing`);
    return value;
  }
  return { Provider, useStatus, useVisibility };
}
