import { callNative } from "./nativeCommands";
import { desktop } from "./bridge";
import type { Project } from "../types";

export interface FileChanges {
  paths: string[];
  rescan: boolean;
  gitChanged: boolean;
  branchChanged: boolean;
}
interface NativeChanges extends FileChanges { subscriptionId: string; failed?: boolean }
type Listener = (changes: FileChanges) => void;
const subscriptions = new Map<string, { listeners: Set<Listener>; stop: () => void }>();
const rescan: FileChanges = { paths: [], rescan: true, gitChanged: true, branchChanged: true };

/** One native stream per project, shared by editors, expanded directories and Git UI. */
export function watchProjectFiles(project: Project, listener: Listener): () => void {
  const key = JSON.stringify([project.id, project.roots]);
  let subscription = subscriptions.get(key);
  if (!subscription) {
    const listeners = new Set<Listener>();
    let stopped = false;
    let unlisten: (() => void) | undefined;
    let fallback: ReturnType<typeof setInterval> | undefined;
    const subscriptionId = crypto.randomUUID();
    const emit = (changes: FileChanges) => {
      if (!stopped) for (const callback of [...listeners]) callback(changes);
    };
    const poll = () => {
      if (!stopped && !fallback) fallback = setInterval(() => {
        if (document.visibilityState !== "hidden") emit(rescan);
      }, desktop ? 10_000 : 2_000);
    };
    // The browser sandbox has no OS filesystem. Keep its sample-data refresh behavior.
    const ready = desktop ? (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen<NativeChanges>("octode-files-changed", ({ payload }) => {
          if (payload.subscriptionId !== subscriptionId || stopped) return;
          if (payload.failed) poll();
          emit(payload);
        });
        if (stopped) return;
        await callNative("watch_project_files", { projectId: project.id, subscriptionId });
        // Reconcile changes made while the watcher was being registered.
        emit(rescan);
      } catch {
        if (!stopped) { poll(); emit(rescan); }
      }
    })() : (poll(), Promise.resolve());
    subscription = { listeners, stop: () => {
      stopped = true;
      if (fallback) clearInterval(fallback);
      unlisten?.();
      void ready.finally(() => {
        unlisten?.();
        if (desktop) void callNative("unwatch_project_files", { subscriptionId }).catch(() => {});
      });
    } };
    subscriptions.set(key, subscription);
  }
  subscription.listeners.add(listener);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    subscription.listeners.delete(listener);
    if (!subscription.listeners.size) {
      subscription.stop();
      if (subscriptions.get(key) === subscription) subscriptions.delete(key);
    }
  };
}

const normalized = (path: string) => path.replaceAll("\\", "/").replace(/\/$/, "");

/** Direct child changes refresh one expanded directory; ancestor replacement refreshes descendants. */
export function directoryChanged(changes: FileChanges, directory: string): boolean {
  if (changes.rescan) return true;
  const folder = normalized(directory);
  return changes.paths.some((path) => {
    const value = normalized(path);
    return value === folder || folder.startsWith(value + "/") || value.slice(0, value.lastIndexOf("/")) === folder;
  });
}

export function openFilesChanged(changes: FileChanges, paths: string[]): boolean {
  return changes.rescan || changes.paths.some((path) => paths.some((file) => {
    const changed = normalized(path), open = normalized(file);
    return open === changed || open.startsWith(changed + "/");
  }));
}
