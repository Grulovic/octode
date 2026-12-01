// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { loadSettings, saveSettings } from "../lib/settings";
import { applyAppearance } from "./appearance";
import { applyProjectAccent, projectAccentTokens } from "./projectAccent";
import { currentTerminalTheme, watchTerminalTheme } from "./terminalAppearance";
import type { Terminal } from "@xterm/xterm";

afterEach(() => {
  localStorage.clear();
  applyAppearance();
  applyProjectAccent();
});

it("applies saved appearance and keeps the project accent when switching back", () => {
  localStorage.clear();
  applyAppearance();
  applyProjectAccent("#bd9df2");
  expect(document.documentElement.dataset.theme).toBe("dark");
  const darkAccent = document.documentElement.style.getPropertyValue("--oc-accent");
  saveSettings({ ...loadSettings(), theme: "light" });
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(document.documentElement.style.colorScheme).toBe("light");
  expect(document.documentElement.style.getPropertyValue("--oc-border")).toBe("#d4d9e0");
  expect(document.documentElement.style.getPropertyValue("--oc-accent")).toBe(projectAccentTokens("#bd9df2", "light")["--oc-accent"]);
  saveSettings({ ...loadSettings(), theme: "dark" });
  expect(document.documentElement.style.getPropertyValue("--oc-accent")).toBe(darkAccent);
  expect(document.documentElement.style.getPropertyValue("--oc-border")).toBe("#303239");
});

it("updates a running terminal's options and removes its listener on disposal", () => {
  const terminal = { options: { theme: currentTerminalTheme(true) } } as Terminal;
  const stop = watchTerminalTheme(terminal, true);
  saveSettings({ ...loadSettings(), theme: "light" });
  expect(terminal.options.theme).toMatchObject({ background: "#ffffff", foreground: "#354052" });
  stop();
  saveSettings({ ...loadSettings(), theme: "dark" });
  expect(terminal.options.theme?.background).toBe("#ffffff");
  expect(currentTerminalTheme(true).foreground).toBe("#d4dae0");
});
