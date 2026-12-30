import { ideTheme } from "./ideThemes";
import { loadSettings } from "../lib/settings";
import { refreshProjectAccent } from "./projectAccent";

let appliedTokens: string[] = [];

export function applyAppearance() {
  const theme = loadSettings().theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
  const style = document.documentElement.style;
  for (const token of appliedTokens) style.removeProperty(token);
  appliedTokens = [];
  const preset = ideTheme(theme);
  if (preset) {
    for (const [prefix, entries] of [["--oc-", preset.ui], ["--oc-syn-", preset.syntax]] as const) {
      for (const [key, value] of Object.entries(entries)) {
        const token = prefix + key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
        style.setProperty(token, value);
        appliedTokens.push(token);
      }
    }
  }
  refreshProjectAccent();
}

// Apply before React mounts; saved settings/imports update all portaled UI too.
applyAppearance();
window.addEventListener("octode-editor-settings", applyAppearance);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener("octode-editor-settings", applyAppearance));
