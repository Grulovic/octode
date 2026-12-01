import { loadSettings } from "../lib/settings";
import { refreshProjectAccent } from "./projectAccent";

export function applyAppearance() {
  const theme = loadSettings().theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  refreshProjectAccent();
}

// Apply before React mounts; saved settings/imports update all portaled UI too.
applyAppearance();
window.addEventListener("octode-editor-settings", applyAppearance);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener("octode-editor-settings", applyAppearance));
