import { monaco } from "./runtime";
import { daylight, deepOcean } from "./deepOcean";
import { loadSettings } from "../lib/settings";

function applyEditorAppearance() {
  monaco.editor.defineTheme("octode", loadSettings().theme === "light" ? daylight : deepOcean);
}
applyEditorAppearance();
window.addEventListener("octode-editor-settings", applyEditorAppearance);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener("octode-editor-settings", applyEditorAppearance));
