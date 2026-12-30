import { ideTheme } from "../theme/ideThemes";
import { monaco } from "./runtime";
import { daylight, deepOcean, ideEditorTheme } from "./deepOcean";
import { loadSettings } from "../lib/settings";

function applyEditorAppearance() {
  const theme = loadSettings().theme;
  const preset = ideTheme(theme);
  monaco.editor.defineTheme("octode", preset ? ideEditorTheme(preset) : theme === "light" ? daylight : deepOcean);
}
applyEditorAppearance();
window.addEventListener("octode-editor-settings", applyEditorAppearance);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener("octode-editor-settings", applyEditorAppearance));
