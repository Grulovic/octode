import { callNative } from "./nativeCommands";
import { desktop } from "./bridge";
import type { Project } from "../types";
// A terminal context only; never stored as a project or granted file-editor access.
export const HOME_TERMINAL_ID = "octode:home-terminal";
export async function homeTerminalProject(): Promise<Project> {
  const home = desktop ? await callNative("terminal_home", {}) : "/home";
  return { id: HOME_TERMINAL_ID, name: "Home", roots: [home], updatedAt: 0 };
}
